import json
from flask import Blueprint, request, jsonify
from db import get_db_connection, get_current_user, active_tokens, log_activity, update_platform_stats

files_bp = Blueprint("files", __name__)

ROWS_PER_PAGE = 30


# ─── Auth Helper ─────────────────────────────
def get_current_user():
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return None
    token = auth.split(" ")[1]
    return active_tokens.get(token)


# ─────────────────────────────────────────────
# FILE DATA (Pagination + Search)
# ─────────────────────────────────────────────
@files_bp.route("/file-data/<int:file_id>")
def file_data(file_id):
    """
    Returns one page of rows for a given file.
    Data is stored in file_rows table.
    """

    page = max(1, int(request.args.get("page", 1)))
    per_page = int(request.args.get("per_page", ROWS_PER_PAGE))
    offset = (page - 1) * per_page
    search_query = request.args.get("search", "").strip()

    conn = get_db_connection()
    cur = conn.cursor()

    try:
        # ───── Auth Check ─────
        user = get_current_user()
        if not user:
            return jsonify({"error": "Not logged in"}), 401

        # ───── Ownership Check ─────
        cur.execute(
            "SELECT filename, category, uploaded_by FROM uploaded_files WHERE id=%s",
            (file_id,)
        )
        info = cur.fetchone()

        if not info:
            return jsonify({"error": "File not found"}), 404

        filename, category, owner_id = info

        if user["role"] != "admin" and owner_id != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        category = category or "General"

        columns = []
        paginated = []
        total = 0
        total_pages = 1

        # ───── Total Row Count ─────
        cur.execute("SELECT COUNT(*) FROM file_rows WHERE file_id=%s", (file_id,))
        row_count = cur.fetchone()[0]

        if row_count > 0:

            # ───── SEARCH MODE ─────
            if search_query:
                pattern = f"%{search_query}%"

                cur.execute("""
                    SELECT COUNT(*)
                    FROM file_rows
                    WHERE file_id=%s
                    AND row_data::text ILIKE %s
                """, (file_id, pattern))

                total = cur.fetchone()[0]

                cur.execute("""
                    SELECT row_data
                    FROM file_rows
                    WHERE file_id=%s
                    AND row_data::text ILIKE %s
                    ORDER BY row_number
                    LIMIT %s OFFSET %s
                """, (file_id, pattern, per_page, offset))

            else:
                # ───── NORMAL MODE ─────
                total = row_count

                cur.execute("""
                    SELECT row_data
                    FROM file_rows
                    WHERE file_id=%s
                    ORDER BY row_number
                    LIMIT %s OFFSET %s
                """, (file_id, per_page, offset))

            fetched = cur.fetchall()
            paginated = [r[0] for r in fetched]

            if paginated:
                # TODO: store column order in DB during upload for stable UI column order
                columns = list(paginated[0].keys())

            total_pages = max(1, -(-total // per_page))

        return jsonify({
            "columns": columns,
            "rows": paginated,
            "total": total,
            "page": page,
            "total_pages": total_pages,
            "filename": filename,
            "category": category
        })

    finally:
        cur.close()
        conn.close()


# ─────────────────────────────────────────────
# SAVE ROWS (Full Replace)
# ─────────────────────────────────────────────
@files_bp.route("/save-rows", methods=["POST"])
def save_rows():

    user = get_current_user()
    if not user:
        return jsonify({"error": "Not logged in"}), 401

    data_payload = request.get_json()
    file_id = data_payload.get("file_id")
    columns = data_payload.get("columns")
    rows = data_payload.get("rows")

    if not file_id or columns is None or rows is None:
        return jsonify({"error": "Missing file_id, columns, or rows"}), 400

    conn = get_db_connection()
    cur = conn.cursor()

    try:
        # ───── Ownership Check ─────
        cur.execute("SELECT uploaded_by, filename FROM uploaded_files WHERE id=%s", (file_id,))
        info = cur.fetchone()

        if not info:
            return jsonify({"error": "File not found"}), 404

        owner_id, filename = info

        if user["role"] != "admin" and owner_id != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        # 🔥 Replace all rows
        cur.execute("DELETE FROM file_rows WHERE file_id=%s", (file_id,))

        rows_to_insert = []
        for i, row in enumerate(rows):
            rows_to_insert.append((file_id, i+1, json.dumps(row)))

        if rows_to_insert:
            CHUNK_SIZE = 1000
            for k in range(0, len(rows_to_insert), CHUNK_SIZE):
                chunk = rows_to_insert[k: k + CHUNK_SIZE]
                args_str = ",".join(
                    cur.mogrify("(%s,%s,%s)", r).decode("utf-8")
                    for r in chunk
                )
                cur.execute(
                    f"INSERT INTO file_rows (file_id, row_number, row_data) VALUES {args_str}"
                )

        conn.commit()

        log_activity(user["id"], "Data Update",
                     f"Saved {len(rows)} rows to '{filename}' (ID: {file_id})")

        update_platform_stats()

        return jsonify({
            "success": True,
            "msg": f"Saved {len(rows)} rows successfully"
        })

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500

    finally:
        cur.close()
        conn.close()


@files_bp.route("/file-quality/<int:file_id>")
def get_file_quality(file_id):
    err = require_login()
    if err: return err

    user = get_current_user()
    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        # ───── Ownership Check ─────
        cur.execute("SELECT uploaded_by FROM uploaded_files WHERE id=%s", (file_id,))
        info = cur.fetchone()
        if not info:
            return jsonify({"error": "File not found"}), 404

        if user["role"] != "admin" and info[0] != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        # ───── Fetch Latest Quality Report ─────
        cur.execute("""
            SELECT report_json FROM file_quality_reports 
            WHERE file_id=%s 
            ORDER BY created_at DESC LIMIT 1
        """, (file_id,))
        row = cur.fetchone()
        
        if not row:
            return jsonify({"error": "No quality report found"}), 404

        return jsonify(row[0])

    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        cur.close()
        conn.close()