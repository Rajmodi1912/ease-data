from collections import defaultdict
from flask import Blueprint, jsonify, request
from db import get_db_connection, active_tokens

from routes.utils_normalization import detect_columns, normalize_phone, normalize_email

relations_bp = Blueprint("relations", __name__)


# ─────────────────────────────────────────────
# AUTH HELPERS
# FIX: consolidated into db.get_current_user — local copy kept for
#      backward-compat with existing call sites in this module.
# ─────────────────────────────────────────────
def get_current_user():
    from db import get_current_user
    return get_current_user()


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
# RELATIONS ENDPOINT
# ─────────────────────────────────────────────
@relations_bp.route("/relations/<int:file_id>")
def relations(file_id):

    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        user = get_current_user()
        if not user:
            return jsonify({"error": "Not logged in"}), 401

        access, error = _check_file_access(cur, file_id, user)
        if not access:
            msg, code = error
            return jsonify({"error": msg}), code

        # FIX: use up to 20 sample rows for more accurate column detection
        cur.execute(
            "SELECT row_data FROM file_rows WHERE file_id=%s LIMIT 20",
            (file_id,)
        )
        samples = cur.fetchall()

        if not samples:
            return jsonify({"error": "No data"}), 404

        phone_col, email_col = detect_columns([s[0] for s in samples])

        OCCURRENCE_CAP = 100

        phone_dupes  = {}
        email_dupes  = {}
        merged_dupes = {}

        # ───────── PHONE DUPLICATES — batch fetch (fixes N+1) ─────────
        if phone_col:
            cur.execute("""
                SELECT row_data->>%s as val, COUNT(*)
                FROM file_rows
                WHERE file_id=%s
                GROUP BY val
                HAVING COUNT(*) > 1
            """, (phone_col, file_id))

            dup_phone_vals = [r[0] for r in cur.fetchall() if r[0]]

            if dup_phone_vals:
                # FIX: single IN query instead of one query per value
                placeholders = ",".join(["%s"] * len(dup_phone_vals))
                cur.execute(f"""
                    SELECT row_number, row_data, row_data->>%s as val
                    FROM file_rows
                    WHERE file_id=%s AND row_data->>%s IN ({placeholders})
                    ORDER BY row_number
                """, [phone_col, file_id, phone_col] + dup_phone_vals)

                phone_rows_by_val = defaultdict(list)
                for rnum, rdata, val in cur.fetchall():
                    if len(phone_rows_by_val[val]) < OCCURRENCE_CAP:
                        phone_rows_by_val[val].append({"row": rnum, "data": rdata})

                phone_dupes = dict(phone_rows_by_val)

        # ───────── EMAIL DUPLICATES — batch fetch (fixes N+1) ─────────
        if email_col:
            cur.execute("""
                SELECT row_data->>%s as val, COUNT(*)
                FROM file_rows
                WHERE file_id=%s
                GROUP BY val
                HAVING COUNT(*) > 1
            """, (email_col, file_id))

            dup_email_vals = [r[0] for r in cur.fetchall() if r[0]]

            if dup_email_vals:
                placeholders = ",".join(["%s"] * len(dup_email_vals))
                cur.execute(f"""
                    SELECT row_number, row_data, row_data->>%s as val
                    FROM file_rows
                    WHERE file_id=%s AND row_data->>%s IN ({placeholders})
                    ORDER BY row_number
                """, [email_col, file_id, email_col] + dup_email_vals)

                email_rows_by_val = defaultdict(list)
                for rnum, rdata, val in cur.fetchall():
                    if len(email_rows_by_val[val]) < OCCURRENCE_CAP:
                        email_rows_by_val[val].append({"row": rnum, "data": rdata})

                email_dupes = dict(email_rows_by_val)

        # ───────── MERGED (PHONE + EMAIL) — batch fetch (fixes N+1) ─────
        if phone_col and email_col:
            cur.execute("""
                SELECT
                    RIGHT(REGEXP_REPLACE(COALESCE(row_data->>%s,''), '[^0-9]', '', 'g'), 10) as phone_norm,
                    LOWER(TRIM(COALESCE(row_data->>%s,''))) as email_norm,
                    COUNT(*)
                FROM file_rows
                WHERE file_id=%s
                GROUP BY phone_norm, email_norm
                HAVING COUNT(*) > 1
            """, (phone_col, email_col, file_id))

            duplicate_combos = cur.fetchall()

            if duplicate_combos:
                # Build composite keys for batch lookup
                combo_keys = [(p, e) for p, e, _ in duplicate_combos if p and e]

                if combo_keys:
                    # Fetch all matching rows in one query using OR conditions
                    or_clauses = " OR ".join([
                        "(RIGHT(REGEXP_REPLACE(COALESCE(row_data->>%s,''), '[^0-9]', '', 'g'), 10) = %s"
                        " AND LOWER(TRIM(COALESCE(row_data->>%s,''))) = %s)"
                        for _ in combo_keys
                    ])
                    params = []
                    for p, e in combo_keys:
                        params.extend([phone_col, p, email_col, e])

                    cur.execute(f"""
                        SELECT row_number, row_data,
                            RIGHT(REGEXP_REPLACE(COALESCE(row_data->>%s,''), '[^0-9]', '', 'g'), 10) AS pn,
                            LOWER(TRIM(COALESCE(row_data->>%s,''))) AS en
                        FROM file_rows
                        WHERE file_id=%s AND ({or_clauses})
                        ORDER BY row_number
                    """, [phone_col, email_col, file_id] + params)

                    merged_rows_by_key = defaultdict(list)
                    for rnum, rdata, pn, en in cur.fetchall():
                        key = f"{pn} + {en}"
                        if len(merged_rows_by_key[key]) < OCCURRENCE_CAP:
                            merged_rows_by_key[key].append({
                                "row": rnum, "data": rdata,
                                "phone": pn, "email": en
                            })

                    merged_dupes = dict(merged_rows_by_key)

        # ───────── SUMMARY ─────────
        cur.execute("SELECT COUNT(*) FROM file_rows WHERE file_id=%s", (file_id,))
        total_rows = cur.fetchone()[0]

        merged_rows_count = sum(len(v) for v in merged_dupes.values())

        return jsonify({
            "detected_columns": {
                "phone_column": phone_col,
                "email_column": email_col
            },
            "summary": {
                "total_rows":       total_rows,
                "duplicate_phones": len(phone_dupes),
                "duplicate_emails": len(email_dupes),
                "merged_duplicates":  len(merged_dupes),
                "merged_rows_count":  merged_rows_count
            },
            "phone_duplicates":       phone_dupes,
            "email_duplicates":       email_dupes,
            "merged_duplicates_data": merged_dupes,
            "occurrence_cap":         OCCURRENCE_CAP
        })

    except Exception as e:
        return jsonify({"error": str(e)}), 500

    finally:
        cur.close()
        conn.close()


def rebuild_relations_for_file(file_id):
    from db import get_db_connection

    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        cur.execute("SELECT uploaded_by FROM uploaded_files WHERE id=%s", (file_id,))
        uploader   = cur.fetchone()
        uploaded_by = uploader[0] if uploader else None

        cur.execute("DELETE FROM extracted_relations WHERE file_id=%s", (file_id,))

        cur.execute("SELECT id, row_number, row_data FROM file_rows WHERE file_id=%s", (file_id,))
        rows = cur.fetchall()

        if not rows:
            conn.commit()
            return

        # FIX: use detect_columns from utils_normalization (canonical version)
        sample_rows = [r[2] for r in rows[:20]]
        phone_col, email_col = detect_columns(sample_rows)

        for row in rows:
            row_id  = row[0]
            row_num = row[1]
            data    = row[2]

            if phone_col and data.get(phone_col):
                phone_norm = normalize_phone(str(data.get(phone_col)))
                if phone_norm:
                    cur.execute("""
                        INSERT INTO extracted_relations
                        (file_id, row_num, relation_type, normalized_value,
                         uploaded_by, row_id, phone_normalized)
                        VALUES (%s, %s, 'phone', %s, %s, %s, %s)
                    """, (file_id, row_num, phone_norm, uploaded_by, row_id, phone_norm))

            if email_col and data.get(email_col):
                email_norm = normalize_email(str(data.get(email_col)))
                if email_norm:
                    cur.execute("""
                        INSERT INTO extracted_relations
                        (file_id, row_num, relation_type, normalized_value,
                         uploaded_by, row_id, email_normalized)
                        VALUES (%s, %s, 'email', %s, %s, %s, %s)
                    """, (file_id, row_num, email_norm, uploaded_by, row_id, email_norm))

        conn.commit()

    finally:
        cur.close()
        conn.close()