import os
import uuid
import pandas as pd
from flask import Blueprint, request, jsonify
from werkzeug.utils import secure_filename
from db import get_db_connection, log_activity, update_platform_stats, get_current_user, log_audit_event
from psycopg2.extras import execute_values
from .utils_normalization import detect_columns, normalize_phone, normalize_email

upload_bp = Blueprint("upload", __name__)

UPLOAD_FOLDER = "uploads"
ALLOWED_EXTENSIONS = {".csv", ".xlsx", ".xls", ".xlsb"}

os.makedirs(UPLOAD_FOLDER, exist_ok=True)


# FIX: auth now handled by db.get_current_user() — no private duplicate needed


# ─────────────────────────────────────────────
# FILE READER
# ─────────────────────────────────────────────

def read_file_to_dataframe(path, ext):
    """
    Robust reader that scans the first 5 rows to find the first row 
    containing meaningful text strings (headers) rather than noisy numeric rows.
    """
    # ─── 1. Header Auto-Detection (Heuristic Scan) ───
    try:
        if ext == ".csv":
            df_preview = pd.read_csv(path, header=None, nrows=10, dtype=str)
        else:
            df_preview = pd.read_excel(path, header=None, nrows=10, dtype=str)
    except:
        df_preview = pd.DataFrame()

    header_idx = 0
    if not df_preview.empty:
        for i in range(min(len(df_preview), 5)):
            row = df_preview.iloc[i]
            # Rule: Row where the majority of cells contain meaningful text strings (not digits, not nan)
            def is_meaningful_text(c):
                s = str(c).strip()
                if not s or s.lower() == "nan": return False
                # Remove common numeric patterns to see if it's text
                clean = s.replace(".", "", 1).replace("-", "", 1)
                return not clean.isdigit()

            text_count = sum(1 for cell in row if is_meaningful_text(cell))
            filled_count = sum(1 for cell in row if str(cell).strip() and str(cell).lower() != "nan")
            
            if filled_count > 0 and (text_count / filled_count) > 0.5:
                header_idx = i
                break

    # ─── 2. Full Read with Correct Header ───
    if ext == ".csv":
        return pd.read_csv(path, header=header_idx, dtype=str), header_idx

    engine = "openpyxl"
    if ext == ".xls":
        try:
            return pd.read_excel(path, header=header_idx, engine="openpyxl", dtype=str), header_idx
        except:
            return pd.read_excel(path, header=header_idx, engine="xlrd", dtype=str), header_idx
    elif ext == ".xlsb":
        return pd.read_excel(path, header=header_idx, engine="pyxlsb", dtype=str), header_idx

    return pd.read_excel(path, header=header_idx, engine="openpyxl", dtype=str), header_idx



# ─────────────────────────────────────────────
# UPLOAD ROUTE (SCALABLE VERSION)
# ─────────────────────────────────────────────

@upload_bp.route("/upload", methods=["POST"])
def upload():

    user = get_current_user()
    if not user:
        return jsonify({"error": "Not logged in"}), 401

    file = request.files.get("file")   # single file only
    category = request.form.get("category") or "Uncategorized"

    if not file:
        return jsonify({"error": "No file provided"}), 400

    filename = secure_filename(file.filename)
    ext = os.path.splitext(filename)[1].lower()

    if ext not in ALLOWED_EXTENSIONS:
        return jsonify({"error": f"Unsupported file type: {ext}"}), 400

    conn = get_db_connection()
    cur = conn.cursor()

    path = None
    try:
        # ───── Check if filename exists for this user ─────
        cur.execute(
            "SELECT id FROM uploaded_files WHERE filename=%s AND uploaded_by=%s",
            (filename, user["id"])
        )
        existing = cur.fetchone()
        overwrite = request.form.get("overwrite") == "true"

        if existing and not overwrite:
            return jsonify({
                "exists": True,
                "message": "File with same name already exists. Confirm overwrite."
            }), 409

        # FIX: if overwrite=true, delete the old file data before re-inserting
        if existing and overwrite:
            old_id = existing[0]
            cur.execute("DELETE FROM file_rows WHERE file_id=%s", (old_id,))
            cur.execute("DELETE FROM extracted_relations WHERE file_id=%s", (old_id,))
            cur.execute("DELETE FROM uploaded_files WHERE id=%s", (old_id,))

        # ───── Save temporary unique file ─────
        unique_name = f"{uuid.uuid4().hex}_{filename}"
        path = os.path.join(UPLOAD_FOLDER, unique_name)
        file.save(path)

        # ───── Read file ─────
        df, discovered_header_idx = read_file_to_dataframe(path, ext)

        df = df.fillna("")
        df = df.astype(str)

        # ───── Detect Columns (for relation extraction) ─────
        # We convert to dict once for detection logic
        phone_col, email_col = detect_columns(df.to_dict('records'))

        # ───── Insert file record ─────
        cur.execute(
            "INSERT INTO uploaded_files(filename, category, uploaded_by, header_index) VALUES(%s,%s,%s,%s) RETURNING id",
            (filename, category, user["id"], discovered_header_idx)
        )
        file_id = cur.fetchone()[0]


        # ───── Stream Insert Rows (Huge File Safe) ─────
        CHUNK_SIZE: int = 5000
        row_number: int = 1
        unique_relations = set() # Set of (normalized_value, type) to avoid redundant entries for same file

        for start in range(0, len(df), CHUNK_SIZE):
            chunk = df.iloc[start:start + CHUNK_SIZE]

            # ───── Batch Insert Rows (High Performance) ─────
            rows_batch = [
                (file_id, row_number + i, row.to_json())
                for i, (_, row) in enumerate(chunk.iterrows())
            ]
            
            execute_values(cur, 
                "INSERT INTO file_rows (file_id, row_number, row_data) VALUES %s",
                rows_batch
            )
            row_number += len(chunk)

            # ───── Extract Relations ─────
            for _, row in chunk.iterrows():
                if phone_col:
                    p_val = normalize_phone(row.get(phone_col))
                    if p_val: unique_relations.add((p_val, 'phone'))
                if email_col:
                    e_val = normalize_email(row.get(email_col))
                    if e_val: unique_relations.add((e_val, 'email'))

        # ───── Batch Insert Extracted Relations ─────
        if unique_relations:
            rels_batch = [(file_id, v, t) for v, t in unique_relations]
            execute_values(cur,
                "INSERT INTO extracted_relations (file_id, normalized_value, relation_type) VALUES %s",
                rels_batch
            )

        # ───── Data Quality Analysis (Intelligence) ─────
        quality_report = {
            "total_rows": len(df),
            "column_stats": {},
            "health_score": 100
        }
        
        null_weight = 0
        for col in df.columns:
            series = df[col]
            nulls = series.isna().sum() + (series == "").sum()
            null_pct = round((nulls / len(df)) * 100, 1) if len(df) > 0 else 0
            
            # Simple health score reduction for nulls
            null_weight += null_pct

            unique_cnt = series.nunique()
            
            quality_report["column_stats"][col] = {
                "null_pct": null_pct,
                "distinct": unique_cnt,
                "type": "string" # pandas read everything as string here due to dtype=str
            }
        
        # Deduct health based on average null density
        avg_null = null_weight / len(df.columns) if len(df.columns) > 0 else 0
        quality_report["health_score"] = max(0, int(100 - avg_null))

        # Save Quality Report
        cur.execute(
            "INSERT INTO file_quality_reports (file_id, report_json) VALUES (%s, %s)",
            (file_id, json.dumps(quality_report))
        )

        conn.commit()

        log_activity(user["id"], "Upload", f"Uploaded file: {filename}")
        log_activity(user["id"], "Intelligence", f"Generated Quality Profile for {filename} (Score: {quality_report['health_score']})")
        
        # ─── Phase 16: Immutable Audit Logging ───
        log_audit_event(user["id"], "FILE_UPLOAD", str(file_id), {
            "filename": filename,
            "total_rows": len(df),
            "health_score": quality_report["health_score"]
        })
        
        update_platform_stats()


        return jsonify({
            "success": True,
            "rows_inserted": row_number - 1
        })

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500

    finally:
        cur.close()
        conn.close()
        if path and os.path.exists(path):
            os.remove(path)