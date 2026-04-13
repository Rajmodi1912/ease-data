"""
Search — server-side, searches ALL rows across ALL pages.

Endpoints:
  GET /search/<file_id>?q=<query>

Optional params:
  page        default 1
  page_size   default 30
  columns     comma-separated — limit search to these columns
  mode        "basic" (default) | "highlight"
"""

import json

from flask import Blueprint, request, jsonify
from db import get_db_connection

search_bp = Blueprint("search", __name__)

MIN_QUERY_LENGTH = 2


# ═════════════════════════════════════════════════════════════
# HELPERS
# ═════════════════════════════════════════════════════════════

def escape_like(text):
    return text.replace("%", "\\%").replace("_", "\\_")


def paginate(rows, page, page_size):
    total       = len(rows)
    total_pages = max(1, -(-total // page_size))
    start       = (page - 1) * page_size
    return rows[start:start + page_size], total, total_pages


# ═════════════════════════════════════════════════════════════
# SEARCH STRATEGIES
# ═════════════════════════════════════════════════════════════

def search_columns(file_id, query, columns, page, page_size):
    """
    Search only within specific columns (JSONB keys).
    """
    offset = (page - 1) * page_size
    query_pattern = f"%{query}%"

    conn = get_db_connection()
    cur  = conn.cursor()

    # Build the WHERE clause for specific columns
    # Example: (row_data->>'Col1' ILIKE %s OR row_data->>'Col2' ILIKE %s)
    col_conditions = " OR ".join([f"row_data->>%s ILIKE %s" for _ in columns])
    params = []
    for col in columns:
        params.extend([col, query_pattern])

    cur.execute(f"""
        SELECT COUNT(*)
        FROM file_rows
        WHERE file_id=%s AND ({col_conditions})
    """, [file_id] + params)
    total = cur.fetchone()[0]

    cur.execute(f"""
        SELECT row_data
        FROM file_rows
        WHERE file_id=%s AND ({col_conditions})
        ORDER BY row_number
        LIMIT %s OFFSET %s
    """, [file_id] + params + [page_size, offset])

    rows = [r[0] for r in cur.fetchall()]

    cur.close()
    conn.close()

    total_pages = max(1, -(-total // page_size))
    return {
        "query":         query,
        "columns":       columns,
        "rows":          rows,
        "total_matches": total,
        "page":          page,
        "page_size":     page_size,
        "total_pages":   total_pages,
        "has_next":      page < total_pages,
        "has_prev":      page > 1
    }


def load_all_rows(file_id):
    """
    Load rows for search.
    Uses fast row-level storage (file_rows table).
    Includes safety limit to prevent OOM.
    """
    conn = get_db_connection()
    cur  = conn.cursor()

    MAX_LOAD_ROWS = 100000
    cur.execute("""
        SELECT row_data 
        FROM file_rows
        WHERE file_id=%s
        ORDER BY row_number
        LIMIT %s
    """, (file_id, MAX_LOAD_ROWS))
    rows = [r[0] for r in cur.fetchall()]

    cur.close()
    conn.close()
    return rows


def search_basic(file_id, query, page, page_size):
    """
    SQL-level case-insensitive search using file_rows.
    Falls back to JSON blob if needed (with safety limit).
    """
    offset = (page - 1) * page_size
    query_pattern = f"%{query}%"

    conn = get_db_connection()
    cur  = conn.cursor()

    # Check if row-level storage exists
    cur.execute("SELECT COUNT(*) FROM file_rows WHERE file_id=%s", (file_id,))
    count = cur.fetchone()[0]

    if count > 0:
        # SQL-level search: Using EXISTS + jsonb_each_text is more efficient than ::text cast
        # as it stops once a match is found in any field.
        search_condition = """
            EXISTS (
                SELECT 1 FROM jsonb_each_text(row_data) kv 
                WHERE kv.value ILIKE %s
            )
        """
        
        cur.execute(f"SELECT COUNT(*) FROM file_rows WHERE file_id=%s AND {search_condition}", 
                    (file_id, query_pattern))
        total = cur.fetchone()[0]

        cur.execute(f"""
            SELECT row_data
            FROM file_rows
            WHERE file_id=%s AND {search_condition}
            ORDER BY row_number
            LIMIT %s OFFSET %s
        """, (file_id, query_pattern, page_size, offset))

        rows = [r[0] for r in cur.fetchall()]

    else:
        # Fallback to JSON search with OOM protection (only search first 50k rows if in fallback)
        # In a healthy project, row-level storage should always exist.
        rows_all = load_all_rows(file_id)[:50000] 
        query_lower = query.lower()
        matched = [
            r for r in rows_all
            if any(query_lower in str(v).lower() for v in r.values())
        ]
        total = len(matched)
        rows  = matched[offset : offset + page_size]

    cur.close()
    conn.close()

    total_pages = max(1, -(-total // page_size))

    return {
        "query":         query,
        "rows":          rows,
        "total_matches": total,
        "page":          page,
        "page_size":     page_size,
        "total_pages":   total_pages,
        "has_next":      page < total_pages,
        "has_prev":      page > 1
    }

def search_highlight(file_id, query, page, page_size):
    """Basic search + annotates each row with which fields matched."""
    result = search_basic(file_id, query, page, page_size)
    query_lower = query.lower()

    highlighted = []
    for row in result["rows"]:
        matched = {k: str(v) for k, v in row.items()
                   if k != "_row_id" and query_lower in str(v).lower()}
        highlighted.append({"_row_id": row["_row_id"], "data": row, "matched_fields": matched})

    result["rows"] = highlighted
    return result


def search_fts(file_id, query, page, page_size):
    """
    Full-text search — falls back to basic in-memory search.
    (FTS with GIN index requires separate DB migration; not required.)
    """
    return search_basic(file_id, query, page, page_size)


# ═════════════════════════════════════════════════════════════
# ENDPOINT
# ═════════════════════════════════════════════════════════════

@search_bp.route("/search/<int:file_id>")
def search_file(file_id):
    """
    Search all rows for a file across all pages.

    Query params:
      q          search query (required, min 2 chars)
      page       default 1
      page_size  default 30
      columns    comma-separated column names (limits search scope)
      mode       basic | highlight | fts   (default: basic)
    """
    try:
        query     = request.args.get("q", "").strip()
        page      = max(1, int(request.args.get("page", 1)))
        page_size = max(1, int(request.args.get("page_size", 30)))
        mode      = request.args.get("mode", "basic")
        cols_str  = request.args.get("columns", "")

        if not query:
            return jsonify({"error": "No search query provided"}), 400
        if len(query) < MIN_QUERY_LENGTH:
            return jsonify({"error": f"Query must be at least {MIN_QUERY_LENGTH} characters"}), 400

        if cols_str:
            columns = [c.strip() for c in cols_str.split(",") if c.strip()]
            result  = search_columns(file_id, query, columns, page, page_size)
        elif mode == "fts":
            result = search_fts(file_id, query, page, page_size)
        elif mode == "highlight":
            result = search_highlight(file_id, query, page, page_size)
        else:
            result = search_basic(file_id, query, page, page_size)

        return jsonify(result)

    except ValueError:
        return jsonify({"error": "Invalid page number"}), 400
    except Exception as e:
        print(f"SEARCH ERROR: {e}")
        return jsonify({"error": str(e)}), 500
