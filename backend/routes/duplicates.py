from collections import defaultdict
from flask import Blueprint, jsonify, request
from db import get_db_connection, active_tokens

duplicates_bp = Blueprint("duplicates", __name__)

# ─────────────────────────────────────────────
# AUTH HELPERS
# ─────────────────────────────────────────────
def get_current_user():
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return None
    return active_tokens.get(auth.split(" ")[1])


def _check_file_access(cur, file_id, user):
    cur.execute(
        "SELECT uploaded_by FROM uploaded_files WHERE id=%s",
        (file_id,)
    )
    row = cur.fetchone()
    if not row:
        return False, ("File not found", 404)

    owner_id = row[0]
    if user["role"] != "admin" and owner_id != user["id"]:
        return False, ("Access denied", 403)

    return True, None


# ─────────────────────────────────────────────
# DUPLICATE VALUES
# ─────────────────────────────────────────────
@duplicates_bp.route("/duplicate-values/<int:file_id>")
def duplicate_values(file_id):
    conn = get_db_connection()
    cur = conn.cursor()

    try:
        user = get_current_user()
        if not user:
            return jsonify({"error": "Not logged in"}), 401

        access, error = _check_file_access(cur, file_id, user)
        if not access:
            msg, code = error
            return jsonify({"error": msg}), code

        columns = request.args.get("columns", "")
        combined = request.args.get("combined", "false") == "true"

        if not columns:
            return jsonify({"mode": "individual", "dupe_values": {}})

        cols = [c.strip() for c in columns.split(",") if c.strip()]

        # Validate column names (prevent SQL injection)
        cur.execute("SELECT row_data FROM file_rows WHERE file_id=%s LIMIT 1", (file_id,))
        sample = cur.fetchone()

        if sample:
            valid_columns = set(sample[0].keys())
            cols = [c for c in cols if c in valid_columns]
        else:
            cols = []

        # ───── INDIVIDUAL MODE ─────
        if not combined or len(cols) == 1:
            result = {}

            for col in cols:
                cur.execute("""
                    SELECT LOWER(TRIM(row_data->>%s)) as val, COUNT(*)
                    FROM file_rows
                    WHERE file_id=%s
                    GROUP BY val
                    HAVING COUNT(*) > 1
                """, (col, file_id))

                result[col] = [r[0] for r in cur.fetchall() if r[0]]

            return jsonify({
                "mode": "individual",
                "dupe_values": result
            })

        # ───── COMBINED MODE ─────
        else:
            col_sql = ", ".join([f"LOWER(TRIM(row_data->>'{c}'))" for c in cols])

            cur.execute(f"""
                SELECT {col_sql}, COUNT(*)
                FROM file_rows
                WHERE file_id=%s
                GROUP BY {col_sql}
                HAVING COUNT(*) > 1
            """, (file_id,))

            rows = cur.fetchall()
            combos = []

            for r in rows:
                combo = {}
                for i, c in enumerate(cols):
                    combo[c] = r[i]
                combo["__count__"] = r[-1]
                combos.append(combo)

            return jsonify({
                "mode": "combined",
                "dupe_values": {"__combined__": combos}
            })

    except Exception as e:
        return jsonify({"error": str(e)}), 500

    finally:
        cur.close()
        conn.close()


# ─────────────────────────────────────────────
# DUPLICATE GROUPS (ROW LEVEL)
# ─────────────────────────────────────────────
@duplicates_bp.route("/duplicate-groups/<int:file_id>")
def duplicate_groups(file_id):
    column = request.args.get("column")
    if not column:
        return jsonify({"error": "Column required"}), 400

    conn = get_db_connection()
    cur = conn.cursor()

    try:
        user = get_current_user()
        if not user:
            return jsonify({"error": "Not logged in"}), 401

        access, error = _check_file_access(cur, file_id, user)
        if not access:
            msg, code = error
            return jsonify({"error": msg}), code

        # find duplicate values
        cur.execute("""
            SELECT row_data->>%s AS value, COUNT(*)
            FROM file_rows
            WHERE file_id=%s
            GROUP BY value
            HAVING COUNT(*) > 1
            ORDER BY COUNT(*) DESC
        """, (column, file_id))

        duplicates = cur.fetchall()
        groups = []

        # FIX: batch fetch all duplicate rows in one IN query instead of N+1
        if duplicates:
            dup_vals = [d[0] for d in duplicates if d[0] is not None]
            if dup_vals:
                placeholders = ",".join(["%s"] * len(dup_vals))
                cur.execute(f"""
                    SELECT id, row_data, row_data->>%s AS val
                    FROM file_rows
                    WHERE file_id=%s AND row_data->>%s IN ({placeholders})
                    ORDER BY row_data->>%s, id
                """, [column, file_id, column] + dup_vals + [column])

                rows_by_val = {}
                for rid, rdata, val in cur.fetchall():
                    rows_by_val.setdefault(val, []).append({"row_id": rid, "data": rdata})

                for value, count in duplicates:
                    groups.append({
                        "value": value,
                        "count": count,
                        "rows":  rows_by_val.get(value, [])
                    })

        return jsonify({
            "column": column,
            "groups": groups
        })

    except Exception as e:
        return jsonify({"error": str(e)}), 500

    finally:
        cur.close()
        conn.close()


# ─────────────────────────────────────────────
# DELETE SELECTED ROWS
# ─────────────────────────────────────────────
@duplicates_bp.route("/delete-rows/<int:file_id>", methods=["POST"])
def delete_rows(file_id):
    data = request.json
    row_ids = data.get("row_ids", [])

    if not row_ids:
        return jsonify({"error": "No rows selected"}), 400

    conn = get_db_connection()
    cur = conn.cursor()

    try:
        user = get_current_user()
        if not user:
            return jsonify({"error": "Not logged in"}), 401

        access, error = _check_file_access(cur, file_id, user)
        if not access:
            msg, code = error
            return jsonify({"error": msg}), code

        cur.execute("""
            DELETE FROM file_rows
            WHERE file_id=%s AND id = ANY(%s::int[])
        """, (file_id, row_ids))

        conn.commit()
        deleted_count = cur.rowcount

        return jsonify({
            "success": True,
            "deleted": deleted_count
        })

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500

    finally:
        cur.close()
        conn.close()


# ─────────────────────────────────────────────
# DUPLICATE STATS PER FILE
# ─────────────────────────────────────────────
@duplicates_bp.route("/duplicate-stats/<int:file_id>")
def duplicate_stats_per_file(file_id):
    conn = get_db_connection()
    cur = conn.cursor()

    try:
        user = get_current_user()
        if not user:
            return jsonify({"error": "Not logged in"}), 401

        access, error = _check_file_access(cur, file_id, user)
        if not access:
            msg, code = error
            return jsonify({"error": msg}), code

        cur.execute("SELECT row_data FROM file_rows WHERE file_id=%s LIMIT 1", (file_id,))
        sample = cur.fetchone()
        if not sample:
            return jsonify({"col_counts": {}})

        columns = list(sample[0].keys())
        col_counts = {}

        for col in columns:
            cur.execute("""
                SELECT COUNT(*) FROM (
                    SELECT row_data->>%s as val
                    FROM file_rows
                    WHERE file_id=%s
                    GROUP BY val
                    HAVING COUNT(*) > 1
                ) as sub
            """, (col, file_id))
            col_counts[col] = cur.fetchone()[0]

        return jsonify({"col_counts": col_counts})

    except Exception as e:
        return jsonify({"error": str(e)}), 500

    finally:
        cur.close()
        conn.close()
@duplicates_bp.route("/remove-duplicates/<int:file_id>", methods=["POST", "OPTIONS"])
def remove_duplicates(file_id):

    if request.method == "OPTIONS":
        return "", 200

    conn = get_db_connection()
    cur = conn.cursor()

    try:
        user = get_current_user()
        if not user:
            return jsonify({"error": "Not logged in"}), 401

        access, error = _check_file_access(cur, file_id, user)
        if not access:
            msg, code = error
            return jsonify({"error": msg}), code

        # 1️⃣ Count ORIGINAL rows
        cur.execute("SELECT COUNT(*) FROM file_rows WHERE file_id=%s", (file_id,))
        original_rows = cur.fetchone()[0]

        # 2️⃣ Detect columns
        cur.execute("SELECT row_data FROM file_rows WHERE file_id=%s LIMIT 1", (file_id,))
        sample = cur.fetchone()
        if not sample:
            return jsonify({"error": "File empty"}), 400

        columns = list(sample[0].keys())

        phone_col = None
        email_col = None

        for c in columns:
            cl = c.lower()
            if not phone_col and any(x in cl for x in ["phone", "mobile", "contact", "tel"]):
                phone_col = c
            if not email_col and any(x in cl for x in ["email", "mail"]):
                email_col = c

        if not phone_col and not email_col:
            return jsonify({"error": "Strict mode requires at least one of: phone or email columns"}), 400

        # 3️⃣ Create CLEANED file
        cur.execute("""
            SELECT filename, category, uploaded_by
            FROM uploaded_files
            WHERE id=%s
        """, (file_id,))
        orig = cur.fetchone()
        if not orig:
            return jsonify({"error": "Original file not found"}), 404

        filename, category, uploaded_by = orig

        from datetime import datetime
        new_filename = f"{filename.rsplit('.',1)[0]}_cleaned_{datetime.now().strftime('%Y%m%d_%H%M%S')}.csv"

        cur.execute("""
            INSERT INTO uploaded_files (filename, category, uploaded_by)
            VALUES (%s, %s, %s)
            RETURNING id
        """, (new_filename, category, uploaded_by))

        new_file_id = cur.fetchone()[0]

        cur.execute("""
            INSERT INTO file_rows (file_id, row_number, row_data)
            SELECT %s, row_number, row_data
            FROM file_rows
            WHERE file_id=%s
        """, (new_file_id, file_id))

        # 4️⃣ STRICT DEDUPE (SAFE VERSION)
        
        # Build normalization expressions dynamically based on what's available
        phone_expr = f"RIGHT(REGEXP_REPLACE(COALESCE(row_data->>'{phone_col}',''), '[^0-9]', '', 'g'), 10)" if phone_col else "''"
        email_expr = f"LOWER(TRIM(COALESCE(row_data->>'{email_col}','')))" if email_col else "''"
        
        # Partitioning logic: if both exist, partition by both. If only one, partition by that one.
        partition_cols = []
        if phone_col: partition_cols.append("phone_norm")
        if email_col: partition_cols.append("email_norm")
        partition_by = ", ".join(partition_cols)

        # Filters: don't deduplicate on empty strings if they are the only partition key
        filter_exprs = []
        if phone_col: filter_exprs.append("(phone_norm <> '' AND LENGTH(phone_norm) >= 7)")
        if email_col: filter_exprs.append("(email_norm <> '' AND POSITION('@' IN email_norm) > 0)")
        where_filter = " OR ".join(filter_exprs)

        delete_query = f"""
        WITH normalized AS (
            SELECT
                id,
                file_id,
                {phone_expr} AS phone_norm,
                {email_expr} AS email_norm,
                (
                    SELECT COUNT(*)
                    FROM jsonb_each_text(row_data) kv
                    WHERE trim(kv.value) IN ('','NULL','null','-','None','nan','NaN')
                ) AS null_score
            FROM file_rows
            WHERE file_id=%s
        ),
        ranked AS (
            SELECT
                id,
                ROW_NUMBER() OVER (
                    PARTITION BY {partition_by}
                    ORDER BY null_score ASC
                ) as rn
            FROM normalized
            WHERE {where_filter}
        )
        DELETE FROM file_rows
        WHERE id IN (
            SELECT id FROM ranked WHERE rn > 1
        )
        """

        cur.execute(delete_query, (new_file_id,))

        # 5️⃣ Count CLEANED rows
        cur.execute("SELECT COUNT(*) FROM file_rows WHERE file_id=%s", (new_file_id,))
        cleaned_rows = cur.fetchone()[0]
        deleted_rows = original_rows - cleaned_rows

        # 6️⃣ Rebuild relations SAFELY
        cur.execute("DELETE FROM extracted_relations WHERE file_id=%s", (new_file_id,))
        from routes.relations import rebuild_relations_for_file
        rebuild_relations_for_file(new_file_id)

        # 7️⃣ Remaining duplicate stats

        # Phone groups
        cur.execute("""
            SELECT COUNT(*) FROM (
                SELECT normalized_value
                FROM extracted_relations
                WHERE file_id=%s AND relation_type='phone'
                GROUP BY normalized_value
                HAVING COUNT(*) > 1
            ) t
        """, (new_file_id,))
        remaining_phone_duplicate_groups = cur.fetchone()[0]

        # Email groups
        cur.execute("""
            SELECT COUNT(*) FROM (
                SELECT normalized_value
                FROM extracted_relations
                WHERE file_id=%s AND relation_type='email'
                GROUP BY normalized_value
                HAVING COUNT(*) > 1
            ) t
        """, (new_file_id,))
        remaining_email_duplicate_groups = cur.fetchone()[0]

        # Strict groups (explicit math clarity)
        cur.execute("""
            SELECT COUNT(*) FROM (
                SELECT phone_normalized, email_normalized
                FROM extracted_relations
                WHERE file_id=%s
                GROUP BY phone_normalized, email_normalized
                HAVING COUNT(*) > 1
            ) t
        """, (new_file_id,))
        remaining_strict_duplicate_groups = cur.fetchone()[0]

        conn.commit()

        return jsonify({
            "success": True,
            "deleted_rows": deleted_rows,
            "original_rows": original_rows,
            "cleaned_rows": cleaned_rows,
            "remaining_phone_duplicate_groups": remaining_phone_duplicate_groups,
            "remaining_email_duplicate_groups": remaining_email_duplicate_groups,
            "remaining_strict_duplicate_groups": remaining_strict_duplicate_groups,
            "cleaned_file_id": new_file_id
        })

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500

    finally:
        cur.close()
        conn.close()