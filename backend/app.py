import os
import json
import secrets
import sys
import datetime
from flask import Flask, request, jsonify, send_file
from flask_cors import CORS
from werkzeug.security import generate_password_hash, check_password_hash
import io
import pandas as pd

# ── Force psycopg2 to decode jsonb columns as Python dicts ───
import psycopg2
import psycopg2.extras
import psycopg2.extensions

_json_oid  = 114
_jsonb_oid = 3802

def _json_loads(val, cur):
    if val is None:
        return None
    return json.loads(val)

_JSON_TYPE  = psycopg2.extensions.new_type((_json_oid,),  "JSON",  _json_loads)
_JSONB_TYPE = psycopg2.extensions.new_type((_jsonb_oid,), "JSONB", _json_loads)
psycopg2.extensions.register_type(_JSON_TYPE)
psycopg2.extensions.register_type(_JSONB_TYPE)
# ─────────────────────────────────────────────────────────────

# ── make routes/ importable first ────────────────────────────
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "routes"))

# FIX: moved all blueprint imports together after sys.path insert
# (previously relations_bp and compare_bp were imported before sys.path was set)
from routes.relations  import relations_bp
from routes.compare    import compare_bp
from routes.files      import files_bp
from routes.duplicates import duplicates_bp
from routes.search     import search_bp
from routes.upload     import upload_bp

from db import (
    get_db_connection, active_tokens, log_activity,
    require_login, require_admin, update_platform_stats, get_cached_stat,
    get_current_user
)

# ─────────────────────────────────────────────────────────────
# ─────────────────────────────────────────────
app = Flask(__name__)

# FIX: CORS initialization moved to top level, immediately after app creation
# so it applies to all Blueprints and routes reliably.
# Fix: trim origins to avoid space-related mismatches
_cors_origins = [
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "http://127.0.0.1:5000",
    "http://localhost:5000",
    "http://localhost:3000"
]

CORS(
    app,
    supports_credentials=True,
    resources={r"/*": {
        "origins": _cors_origins,
        "allow_headers": ["Content-Type", "Authorization", "X-Requested-With", "Accept"],
        "methods": ["GET", "POST", "PUT", "DELETE", "OPTIONS"]
    }}
)


app.register_blueprint(files_bp)
app.register_blueprint(duplicates_bp)
app.register_blueprint(relations_bp)
app.register_blueprint(compare_bp)
app.register_blueprint(search_bp)
app.register_blueprint(upload_bp)


# ═════════════════════════════════════════════════════════════
# HELPERS
# ═════════════════════════════════════════════════════════════

def make_json_safe(obj):
    """Recursively convert non-serialisable objects (e.g. dates)."""
    if isinstance(obj, dict):
        return {k: make_json_safe(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [make_json_safe(v) for v in obj]
    if hasattr(obj, "isoformat"):
        return obj.isoformat()
    return obj


# ═════════════════════════════════════════════════════════════
# HEALTH CHECK
# ═════════════════════════════════════════════════════════════

@app.route("/")
def home():
    return "Backend running"


# ═════════════════════════════════════════════════════════════
# AUTH
# ═════════════════════════════════════════════════════════════

@app.route("/login", methods=["POST"])
def login():
    data     = request.get_json()
    username = data.get("username", "").strip()
    password = data.get("password", "")

    if not username or not password:
        return jsonify({"error": "Username and password required"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()
    try:
        cur.execute(
            "SELECT id, username, password, role, suspended FROM users WHERE username=%s",
            (username,)
        )
        user = cur.fetchone()

        if not user or not check_password_hash(user[2], password):
            return jsonify({"error": "Invalid username or password"}), 401

        if user[4]:  # suspended
            return jsonify({"error": "Your account has been suspended. Please contact admin."}), 403

        token = secrets.token_hex(32)
        # FIX: store expiry so stale tokens are invalidated after 24h
        active_tokens[token] = {
            "id":         user[0],
            "username":   user[1],
            "role":       user[3],
            "expires_at": (datetime.datetime.utcnow() + datetime.timedelta(hours=24)).isoformat()
        }

        # FIX: record last_login
        cur.execute("UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = %s", (user[0],))
        conn.commit()

        log_activity(user[0], "Login", f"User {user[1]} logged in successfully.")
        return jsonify({"token": token, "role": user[3], "username": user[1]})

    except Exception as e:
        print(f"[login] Error: {e}")
        return jsonify({"error": "Database error or server issue"}), 500
    finally:
        cur.close()
        conn.close()




@app.route("/register", methods=["POST"])
def register():
    data     = request.get_json()
    username = data.get("username", "").strip()
    password = data.get("password", "")
    email    = data.get("email", "").strip().lower()

    if not username or len(username) < 3:
        return jsonify({"error": "Username must be at least 3 characters"}), 400
    # FIX: raised minimum from 4 to 8 and require at least one digit
    if not password or len(password) < 8:
        return jsonify({"error": "Password must be at least 8 characters"}), 400
    if not any(c.isdigit() for c in password):
        return jsonify({"error": "Password must contain at least one number"}), 400
    if not email or "@" not in email:
        return jsonify({"error": "Valid email address required"}), 400

    hashed_pw = generate_password_hash(password)

    conn = get_db_connection()
    cur  = conn.cursor()
    try:
        cur.execute(
            "INSERT INTO users(username, password, email, role) VALUES(%s, %s, %s, %s)",
            (username, hashed_pw, email, "user")
        )
        conn.commit()
    except Exception:
        conn.rollback()
        cur.close()
        conn.close()
        return jsonify({"error": "Username or email already taken."}), 400

    cur.close()
    conn.close()
    return jsonify({"msg": "Account created"})


@app.route("/forgot-password", methods=["POST"])
def forgot_password():
    data  = request.get_json()
    email = data.get("email", "").strip().lower()

    conn = get_db_connection()
    cur  = conn.cursor()
    cur.execute("SELECT id FROM users WHERE email=%s", (email,))
    user = cur.fetchone()

    if user:
        token   = secrets.token_urlsafe(32)
        expires = datetime.datetime.now() + datetime.timedelta(hours=1)
        cur.execute(
            "INSERT INTO reset_tokens (user_id, token, expires_at) VALUES (%s, %s, %s)",
            (user[0], token, expires)
        )
        conn.commit()
        # TODO: Replace with Flask-Mail when email service is configured
        reset_link = f"http://localhost:5500/reset-password.html?token={token}"
        print(f"[PASSWORD RESET] Link for {email}: {reset_link}")

    cur.close()
    conn.close()
    return jsonify({"msg": "If an account exists, a link will be sent."})


@app.route("/reset-password", methods=["POST"])
def reset_password():
    data     = request.get_json()
    token    = data.get("token")
    password = data.get("password")

    if not token or not password or len(password) < 6:
        return jsonify({"error": "Invalid token or password too short"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()
    cur.execute("""
        SELECT user_id FROM reset_tokens
        WHERE token=%s AND expires_at > %s
    """, (token, datetime.datetime.now()))
    row = cur.fetchone()

    if not row:
        cur.close()
        conn.close()
        return jsonify({"error": "Invalid or expired token"}), 400

    hashed_pw = generate_password_hash(password)
    cur.execute("UPDATE users SET password=%s WHERE id=%s", (hashed_pw, row[0]))
    cur.execute("DELETE FROM reset_tokens WHERE token=%s", (token,))
    conn.commit()
    cur.close()
    conn.close()
    return jsonify({"msg": "Password updated successfully"})


@app.route("/logout", methods=["POST"])
def logout():
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        active_tokens.pop(auth[7:], None)
    return jsonify({"msg": "logged out"})


@app.route("/log-error", methods=["POST"])
def log_error():
    """
    Client-side telemetry endpoint.
    Captures JS errors and stores them for administrative review.
    """
    user = get_current_user()
    user_id = user["id"] if user else None
    
    data = request.get_json()
    msg  = data.get("msg")
    stack = data.get("stack")
    url  = data.get("url")
    ip   = request.remote_addr
    ua   = request.user_agent.string

    if not msg:
        return jsonify({"error": "Missing error message"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()
    try:
        cur.execute("""
            INSERT INTO client_errors (user_id, error_msg, stack_trace, url, ip_address, user_agent)
            VALUES (%s, %s, %s, %s, %s, %s)
        """, (user_id, msg, stack, url, ip, ua))
        conn.commit()
        return jsonify({"success": True})
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        cur.close()
        conn.close()


@app.route("/admin/errors")
def admin_errors():
    """
    Returns the last 50 client-side errors for administrative review.
    """
    err = require_admin()
    if err: return err

    conn = get_db_connection()
    cur  = conn.cursor()
    try:
        cur.execute("""
            SELECT e.error_msg, e.stack_trace, e.url, e.ip_address, e.created_at, u.username
            FROM client_errors e
            LEFT JOIN users u ON e.user_id = u.id
            ORDER BY e.created_at DESC LIMIT 50
        """)
        errors = [
            {
                "error_msg": r[0],
                "stack_trace": r[1],
                "url": r[2],
                "ip_address": r[3],
                "created_at": r[4].strftime("%Y-%m-%d %H:%M:%S"),
                "username": r[5]
            }
            for r in cur.fetchall()
        ]
        return jsonify(errors)
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        cur.close()
        conn.close()


@app.route("/me")
def me():
    user = get_current_user()
    if not user:
        return jsonify({"error": "Not logged in"}), 401
    return jsonify(user)


# ═════════════════════════════════════════════════════════════
# CATEGORIES
# ═════════════════════════════════════════════════════════════

@app.route("/add-category", methods=["POST"])
def add_category():
    err = require_login()
    if err: return err

    name    = request.json.get("name", "").strip()
    user    = get_current_user()

    if not name:
        return jsonify({"error": "Category name required"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()
    try:
        cur.execute(
            "SELECT id FROM categories WHERE LOWER(name)=LOWER(%s) AND user_id=%s",
            (name, user["id"])
        )
        if cur.fetchone():
            return jsonify({"error": "Category already exists"}), 400

        cur.execute(
            "INSERT INTO categories(name, user_id) VALUES(%s, %s) RETURNING id",
            (name, user["id"])
        )
        cid = cur.fetchone()[0]
        conn.commit()
        return jsonify({"success": True, "id": cid, "name": name})

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cur.close()
        conn.close()


@app.route("/categories")
def get_categories():
    err = require_login()
    if err: return err

    user = get_current_user()
    conn = get_db_connection()
    cur  = conn.cursor()
    cur.execute("SELECT name FROM categories WHERE user_id=%s ORDER BY name", (user["id"],))
    rows = cur.fetchall()
    cur.close()
    conn.close()
    return jsonify([r[0] for r in rows])


@app.route("/admin/delete-category", methods=["DELETE"])
def delete_category():
    err = require_admin()
    if err: return err

    name = request.json.get("name")
    conn = get_db_connection()
    cur  = conn.cursor()
    cur.execute("DELETE FROM categories WHERE name=%s", (name,))
    conn.commit()
    cur.close()
    conn.close()
    return jsonify({"msg": "deleted"})


# ═════════════════════════════════════════════════════════════
# FILES — list
# ═════════════════════════════════════════════════════════════

@app.route("/files")
def files():
    err = require_login()
    if err: return err

    user      = get_current_user()
    category  = request.args.get("category", "").strip()
    from_date = request.args.get("from", "").strip()
    to_date   = request.args.get("to", "").strip()

    conn = get_db_connection()
    cur  = conn.cursor()

    conditions, params = [], []

    if user["role"] != "admin":
        conditions.append("uf.uploaded_by = %s")
        params.append(user["id"])

    if category and category != "All":
        conditions.append("uf.category = %s")
        params.append(category)

    if from_date and to_date:
        conditions.append("uf.uploaded_at BETWEEN %s AND %s")
        params.extend([from_date, to_date + " 23:59:59"])

    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""

    cur.execute(f"""
        SELECT uf.id, uf.filename, uf.category, uf.uploaded_at, u.username
        FROM uploaded_files uf
        LEFT JOIN users u ON uf.uploaded_by = u.id
        {where}
        ORDER BY uf.uploaded_at DESC
    """, params)

    rows = cur.fetchall()
    cur.close()
    conn.close()

    return jsonify([{
        "id":          r[0],
        "filename":    r[1] or "Unknown file",
        "category":    r[2] or "Uncategorized",
        "uploaded":    r[3].strftime("%d/%m/%Y %H:%M") if r[3] else "",
        "uploaded_by": r[4] or "System"
    } for r in rows])


# ═════════════════════════════════════════════════════════════
# FILES — delete
# ═════════════════════════════════════════════════════════════

@app.route("/delete-file/<int:file_id>", methods=["DELETE"])
def delete_file(file_id):
    err = require_login()
    if err: return err

    user = get_current_user()
    conn = get_db_connection()
    cur  = conn.cursor()

    if user["role"] == "admin":
        cur.execute("SELECT filename FROM uploaded_files WHERE id=%s", (file_id,))
    else:
        cur.execute("SELECT filename FROM uploaded_files WHERE id=%s AND uploaded_by=%s",
                    (file_id, user["id"]))

    file_info = cur.fetchone()
    if not file_info:
        cur.close()
        conn.close()
        return jsonify({"error": "File not found or not allowed"}), 404

    filename = file_info[0]

    try:
        cur.execute("DELETE FROM file_rows WHERE file_id=%s", (file_id,))
        cur.execute("DELETE FROM extracted_relations WHERE file_id=%s", (file_id,))
        if user["role"] == "admin":
            cur.execute("DELETE FROM uploaded_files WHERE id=%s", (file_id,))
        else:
            cur.execute("DELETE FROM uploaded_files WHERE id=%s AND uploaded_by=%s",
                        (file_id, user["id"]))
        conn.commit()
    except Exception as e:
        conn.rollback()
        cur.close()
        conn.close()
        return jsonify({"error": str(e)}), 500

    cur.close()
    conn.close()

    update_platform_stats()
    log_activity(user["id"], "File Deletion", f"Permanently deleted file '{filename}' (ID: {file_id})")
    return jsonify({"msg": "deleted"})


# ═════════════════════════════════════════════════════════════
# ADMIN — USER MANAGEMENT
# ═════════════════════════════════════════════════════════════

@app.route("/admin/users")
def admin_users():
    err = require_admin()
    if err: return err

    from_date = request.args.get("from")
    to_date   = request.args.get("to")

    conn = get_db_connection()
    cur  = conn.cursor()

    base = """
        SELECT u.id, u.username, u.role, u.created_at, COUNT(uf.id) AS file_count
        FROM users u
        LEFT JOIN uploaded_files uf ON uf.uploaded_by = u.id
    """
    if from_date and to_date:
        cur.execute(base + "WHERE u.created_at BETWEEN %s AND %s GROUP BY u.id ORDER BY u.id DESC",
                    (from_date, to_date + " 23:59:59"))
    else:
        cur.execute(base + "GROUP BY u.id ORDER BY u.id DESC")

    users = cur.fetchall()
    cur.close()
    conn.close()

    return jsonify([{
        "id":          r[0],
        "username":    r[1],
        "role":        r[2],
        "created_at":  r[3].strftime("%d/%m/%Y %H:%M") if r[3] else "",
        "created_raw": r[3].strftime("%Y-%m-%d") if r[3] else "",
        "file_count":  r[4]
    } for r in users])


@app.route("/admin/create-user", methods=["POST"])
def admin_create_user():
    err = require_admin()
    if err: return err

    data      = request.get_json()
    username  = data.get("username", "").strip()
    password  = data.get("password", "").strip()
    user_role = data.get("role", "user")

    if not username or not password:
        return jsonify({"error": "Username and password required"}), 400
    if user_role not in ("admin", "user"):
        return jsonify({"error": "Invalid role"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()
    try:
        cur.execute(
            "INSERT INTO users(username, password, role) VALUES(%s, %s, %s)",
            (username, generate_password_hash(password), user_role)
        )
        conn.commit()
        log_activity(get_current_user()["id"], "Create User",
                     f"Created user {username} with role {user_role}")
        update_platform_stats()
    except Exception:
        conn.rollback()
        cur.close()
        conn.close()
        return jsonify({"error": "Username already exists"}), 400

    cur.close()
    conn.close()
    return jsonify({"msg": "User created"})


@app.route("/admin/delete-user/<int:user_id>", methods=["DELETE"])
def admin_delete_user(user_id):
    err = require_admin()
    if err: return err

    current = get_current_user()
    if current["id"] == user_id:
        return jsonify({"error": "Cannot delete your own account"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()
    cur.execute("UPDATE uploaded_files SET uploaded_by=NULL WHERE uploaded_by=%s", (user_id,))
    cur.execute("DELETE FROM users WHERE id=%s", (user_id,))
    conn.commit()
    cur.close()
    conn.close()

    update_platform_stats()
    log_activity(current["id"], "Delete User", f"Deleted user ID {user_id}")
    return jsonify({"msg": "deleted"})


@app.route("/admin/suspend-user/<int:user_id>", methods=["POST"])
def admin_suspend_user(user_id):
    err = require_admin()
    if err: return err

    conn = get_db_connection()
    cur  = conn.cursor()
    cur.execute("UPDATE users SET suspended=TRUE WHERE id=%s", (user_id,))
    conn.commit()
    cur.close()
    conn.close()

    log_activity(get_current_user()["id"], "Suspend User", f"Suspended user ID {user_id}")
    return jsonify({"msg": "User suspended"})


@app.route("/admin/restore-user/<int:user_id>", methods=["POST"])
def admin_restore_user(user_id):
    err = require_admin()
    if err: return err

    conn = get_db_connection()
    cur  = conn.cursor()
    cur.execute("UPDATE users SET suspended=FALSE WHERE id=%s", (user_id,))
    conn.commit()
    cur.close()
    conn.close()

    log_activity(get_current_user()["id"], "Restore User", f"Restored user ID {user_id}")
    return jsonify({"msg": "User restored"})


@app.route("/admin/activity-log/<int:user_id>")
def admin_user_log(user_id):
    err = require_admin()
    if err: return err

    conn = get_db_connection()
    cur  = conn.cursor()
    cur.execute("""
        SELECT action, description, timestamp
        FROM activity_logs
        WHERE user_id=%s
        ORDER BY timestamp DESC LIMIT 50
    """, (user_id,))
    logs = [{"action": r[0], "description": r[1], "timestamp": r[2]} for r in cur.fetchall()]
    cur.close()
    conn.close()
    return jsonify(make_json_safe(logs))


# ═════════════════════════════════════════════════════════════
# ADMIN — STATS
# ═════════════════════════════════════════════════════════════

@app.route("/admin/stats")
def admin_stats():
    err = require_admin()
    if err: return err

    from_date = request.args.get("from")
    to_date   = request.args.get("to")

    conn = get_db_connection()
    cur  = conn.cursor()

    date_filter, params = "", []
    if from_date and to_date:
        date_filter = "AND uf.uploaded_at BETWEEN %s AND %s"
        params      = [from_date, to_date + " 23:59:59"]

    cur.execute(f"""
        SELECT u.id, u.username, COUNT(uf.id) AS total, MAX(uf.uploaded_at)
        FROM users u
        LEFT JOIN uploaded_files uf ON uf.uploaded_by = u.id {date_filter}
        WHERE u.role != 'admin'
        GROUP BY u.id, u.username
        ORDER BY total DESC
    """, params)

    per_user = [{"username": r[1], "total": r[2],
                 "last_upload": r[3].strftime("%d/%m/%Y %H:%M") if r[3] else "Never"}
                for r in cur.fetchall()]

    if from_date and to_date:
        cur.execute("""
            SELECT category, COUNT(*) FROM uploaded_files
            WHERE uploaded_at BETWEEN %s AND %s
            GROUP BY category ORDER BY COUNT(*) DESC
        """, [from_date, to_date + " 23:59:59"])
    else:
        cur.execute("""
            SELECT uf.category, COUNT(*) FROM uploaded_files uf
            JOIN users u ON uf.uploaded_by = u.id
            WHERE u.role != 'admin'
            GROUP BY uf.category ORDER BY COUNT(*) DESC
        """)

    per_cat = [{"category": r[0], "total": r[1]} for r in cur.fetchall()]

    if from_date and to_date:
        cur.execute("""
            SELECT COUNT(*) FROM uploaded_files uf
            JOIN users u ON uf.uploaded_by = u.id
            WHERE u.role != 'admin' AND uf.uploaded_at BETWEEN %s AND %s
        """, [from_date, to_date + " 23:59:59"])
        total_files = cur.fetchone()[0]
    else:
        cached_files = get_cached_stat('total_files')
        if cached_files is None:
            update_platform_stats()
            cached_files = get_cached_stat('total_files', 0)
        total_files = cached_files

    if from_date and to_date:
        cur.execute("""
            SELECT COUNT(*) FROM (
                SELECT r.normalized_value, r.relation_type
                FROM extracted_relations r
                JOIN uploaded_files uf ON r.file_id = uf.id
                WHERE uf.uploaded_at BETWEEN %s AND %s
                GROUP BY r.normalized_value, r.relation_type
                HAVING COUNT(DISTINCT r.file_id) > 1
            ) as sub
        """, [from_date, to_date + " 23:59:59"])
        total_rels = cur.fetchone()[0]
    else:
        total_rels = get_cached_stat('total_global_relations', 0)

    if from_date and to_date:
        cur.execute("""
            SELECT AVG((report_json->>'health_score')::numeric)
            FROM file_quality_reports fqr
            JOIN uploaded_files uf ON fqr.file_id = uf.id
            WHERE uf.uploaded_at BETWEEN %s AND %s
        """, [from_date, to_date + " 23:59:59"])
    else:
        # For non-admin files globally
        cur.execute("""
            SELECT AVG((report_json->>'health_score')::numeric)
            FROM file_quality_reports fqr
            JOIN uploaded_files uf ON fqr.file_id = uf.id
            JOIN users u ON uf.uploaded_by = u.id
            WHERE u.role != 'admin'
        """)
    avg_health = cur.fetchone()[0] or 100

    cur.close()
    conn.close()

    return jsonify({
        "total_files":            total_files,
        "total_users":            len(per_user),
        "total_global_relations": total_rels,
        "total_rows":             get_cached_stat('total_rows', 0),
        "avg_platform_health":    round(float(avg_health), 1),
        "per_user":               per_user,
        "per_category":           per_cat
    })



@app.route("/update-file-category", methods=["POST"])
def update_file_category():
    err = require_login()
    if err: return err

    user     = get_current_user()
    data     = request.get_json()
    file_id  = data.get("file_id")
    category = data.get("category")

    if not file_id or not category:
        return jsonify({"error": "File ID and category required"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()

    if user["role"] == "admin":
        cur.execute("SELECT filename, category FROM uploaded_files WHERE id=%s", (file_id,))
    else:
        cur.execute("SELECT filename, category FROM uploaded_files WHERE id=%s AND uploaded_by=%s",
                    (file_id, user["id"]))

    file_info = cur.fetchone()
    if not file_info:
        cur.close()
        conn.close()
        return jsonify({"error": "File not found or access denied"}), 404

    filename, old_cat = file_info
    cur.execute("UPDATE uploaded_files SET category=%s WHERE id=%s", (category, file_id))
    conn.commit()
    cur.close()
    conn.close()

    log_activity(user["id"], "Update Category",
                 f"Moved file '{filename}' from '{old_cat}' to '{category}'")
    return jsonify({"msg": "Category updated"})


@app.route("/rename-column", methods=["POST"])
def rename_column():
    err = require_login()
    if err: return err

    user     = get_current_user()
    data     = request.get_json()
    file_id  = data.get("file_id")
    old_name = data.get("old_name")
    new_name = data.get("new_name")

    if not all([file_id, old_name, new_name]):
        return jsonify({"error": "Missing required fields"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        cur.execute("SELECT uploaded_by FROM uploaded_files WHERE id=%s", (file_id,))
        row = cur.fetchone()
        if not row:
            return jsonify({"error": "File not found"}), 404

        if user["role"] != "admin" and row[0] != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        cur.execute("SELECT row_data FROM file_rows WHERE file_id=%s LIMIT 1", (file_id,))
        sample = cur.fetchone()
        if not sample:
            return jsonify({"error": "File empty"}), 400

        if old_name not in sample[0]:
            return jsonify({"error": f"Column '{old_name}' not found"}), 404

        # FIX: prevent silently overwriting an existing column
        if new_name in sample[0]:
            return jsonify({"error": f"Column '{new_name}' already exists"}), 400

        cur.execute("""
            UPDATE file_rows
            SET row_data =
                row_data - %s ||
                jsonb_build_object(%s, row_data->%s)
            WHERE file_id=%s
        """, (old_name, new_name, old_name, file_id))

        conn.commit()
        log_activity(user["id"], "Rename Column",
                     f"Renamed '{old_name}' to '{new_name}' in file {file_id}")
        return jsonify({"success": True})

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cur.close()
        conn.close()


@app.route("/normalize-column", methods=["POST"])
def normalize_column():
    err = require_login()
    if err: return err

    user    = get_current_user()
    data    = request.get_json()
    file_id = data.get("file_id")
    column  = data.get("column")
    mode    = data.get("mode")

    if not all([file_id, column, mode]):
        return jsonify({"error": "Missing required fields"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        cur.execute("SELECT uploaded_by FROM uploaded_files WHERE id=%s", (file_id,))
        row = cur.fetchone()
        if not row:
            return jsonify({"error": "File not found"}), 404
        if user["role"] != "admin" and row[0] != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        cur.execute("SELECT row_data FROM file_rows WHERE file_id=%s LIMIT 1", (file_id,))
        sample = cur.fetchone()
        if not sample:
            return jsonify({"error": "File empty"}), 400
        if column not in sample[0]:
            return jsonify({"error": "Column not found"}), 404

        if mode == "phone":
            cur.execute("""
                UPDATE file_rows
                SET row_data = jsonb_set(
                    row_data, ARRAY[%s],
                    to_jsonb(regexp_replace(row_data->>%s, '[^0-9+]', '', 'g'))
                )
                WHERE file_id=%s
            """, (column, column, file_id))
        elif mode == "email":
            cur.execute("""
                UPDATE file_rows
                SET row_data = jsonb_set(
                    row_data, ARRAY[%s],
                    to_jsonb(lower(trim(row_data->>%s)))
                )
                WHERE file_id=%s
            """, (column, column, file_id))
        else:
            return jsonify({"error": "Invalid mode"}), 400

        conn.commit()
        log_activity(user["id"], "Normalize Column",
                     f"Normalized {mode} column '{column}' in file {file_id}")
        return jsonify({"success": True})

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cur.close()
        conn.close()


# ═════════════════════════════════════════════════════════════
# ROW OPERATIONS
# ═════════════════════════════════════════════════════════════

@app.route("/delete-selected-rows/<int:file_id>", methods=["POST"])
def delete_selected_rows(file_id):
    err = require_login()
    if err: return err

    user    = get_current_user()
    data    = request.get_json()
    row_ids = data.get("row_ids", [])

    if not row_ids:
        return jsonify({"error": "No rows selected"}), 400

    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        cur.execute("SELECT uploaded_by FROM uploaded_files WHERE id=%s", (file_id,))
        row = cur.fetchone()
        if not row:
            return jsonify({"error": "File not found"}), 404
        if user["role"] != "admin" and row[0] != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        cur.execute(
            "DELETE FROM file_rows WHERE file_id=%s AND id = ANY(%s)",
            (file_id, row_ids)
        )
        deleted = cur.rowcount
        conn.commit()
        return jsonify({"success": True, "deleted": deleted})

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cur.close()
        conn.close()


@app.route("/export-file/<int:file_id>")
def export_file(file_id):
    err = require_login()
    if err: return err

    user        = get_current_user()
    format_type = request.args.get("format", "csv").lower()

    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        cur.execute("SELECT filename, uploaded_by FROM uploaded_files WHERE id=%s", (file_id,))
        row = cur.fetchone()
        if not row:
            return jsonify({"error": "File not found"}), 404

        filename, owner_id = row
        if user["role"] != "admin" and owner_id != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        cur.execute("""
            SELECT row_data FROM file_rows WHERE file_id=%s ORDER BY row_number
        """, (file_id,))
        rows = [r[0] for r in cur.fetchall()]

        if not rows:
            return jsonify({"error": "No data found"}), 404

        df        = pd.DataFrame(rows)
        output    = io.BytesIO()
        base_name = filename.rsplit('.', 1)[0]

        if format_type == "excel":
            df.to_excel(output, index=False, engine="openpyxl")
            output.seek(0)
            return send_file(output,
                mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                as_attachment=True, download_name=f"{base_name}_cleaned.xlsx")
        else:
            df.to_csv(output, index=False)
            output.seek(0)
            return send_file(output, mimetype='text/csv',
                as_attachment=True, download_name=f"{base_name}_cleaned.csv")

    finally:
        cur.close()
        conn.close()


@app.route("/admin/duplicate-stats")
def duplicate_stats():
    err = require_admin()
    if err: return err

    conn = get_db_connection()
    cur  = conn.cursor()

    cur.execute("""
        SELECT COUNT(*) FROM uploaded_files
        WHERE filename IN (
            SELECT filename FROM uploaded_files GROUP BY filename HAVING COUNT(*) > 1
        )
    """)
    total_duplicates = cur.fetchone()[0]

    cur.execute("""
        SELECT filename, COUNT(*) as total
        FROM uploaded_files
        GROUP BY filename HAVING COUNT(*) > 1
        ORDER BY total DESC
    """)
    dup_list = [{"filename": r[0], "count": r[1]} for r in cur.fetchall()]
    cur.close()
    conn.close()

    return jsonify({"total_duplicates": total_duplicates, "duplicates": dup_list})


# ═════════════════════════════════════════════════════════════
# USER DASHBOARD
# ═════════════════════════════════════════════════════════════

@app.route("/user/dashboard-stats")
def user_dashboard_stats():
    err = require_login()
    if err: return err

    user_id = get_current_user()["id"]
    conn    = get_db_connection()
    cur     = conn.cursor()

    cur.execute("SELECT COUNT(*) FROM uploaded_files WHERE uploaded_by=%s", (user_id,))
    total_files = cur.fetchone()[0]

    cur.execute("""
        SELECT COUNT(*) FROM file_rows fr
        JOIN uploaded_files uf ON fr.file_id = uf.id
        WHERE uf.uploaded_by = %s
    """, (user_id,))
    total_rows = cur.fetchone()[0] or 0

    cur.execute("SELECT COUNT(DISTINCT category) FROM uploaded_files WHERE uploaded_by=%s", (user_id,))
    total_categories = cur.fetchone()[0]

    cur.execute("""
        SELECT filename, category, uploaded_at
        FROM uploaded_files
        WHERE uploaded_by=%s
        ORDER BY uploaded_at DESC LIMIT 5
    """, (user_id,))
    recent = [{"filename": r[0], "category": r[1], "date": r[2]} for r in cur.fetchall()]

    cur.close()
    conn.close()

    return jsonify(make_json_safe({
        "total_files":      total_files,
        "total_rows":       total_rows,
        "total_categories": total_categories,
        "recent_history":   recent
    }))


@app.route("/null-values/<int:file_id>", methods=["GET"])
def get_null_values(file_id):
    err = require_login()
    if err: return err

    user = get_current_user()
    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        cur.execute("SELECT uploaded_by FROM uploaded_files WHERE id=%s", (file_id,))
        row = cur.fetchone()
        if not row:
            return jsonify({"error": "File not found"}), 404
        if user["role"] != "admin" and row[0] != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        cur.execute("SELECT COUNT(*) FROM file_rows WHERE file_id=%s", (file_id,))
        total_rows = cur.fetchone()[0]

        cur.execute("""
            SELECT COUNT(*) FROM file_rows
            WHERE file_id = %s
            AND NOT EXISTS (
                SELECT 1 FROM jsonb_each_text(row_data) AS kv
                WHERE trim(kv.value) NOT IN ('', 'NULL', 'null', '-', 'None', 'nan', 'NaN')
            )
        """, (file_id,))
        null_row_count = cur.fetchone()[0]

        return jsonify({
            "null_row_count":  null_row_count,
            "full_null_count": null_row_count,   # alias used by viewer-core.js
            "total_rows":      total_rows
        })

    finally:
        cur.close()
        conn.close()


@app.route("/remove-null/<int:file_id>", methods=["DELETE"])
def remove_null_rows(file_id):
    err = require_login()
    if err: return err

    user = get_current_user()
    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        cur.execute("SELECT uploaded_by FROM uploaded_files WHERE id=%s", (file_id,))
        row = cur.fetchone()
        if not row:
            return jsonify({"error": "File not found"}), 404
        if user["role"] != "admin" and row[0] != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        cur.execute("""
            DELETE FROM file_rows
            WHERE file_id = %s
            AND NOT EXISTS (
                SELECT 1 FROM jsonb_each_text(row_data) AS kv
                WHERE trim(kv.value) NOT IN ('', 'NULL', 'null', '-', 'None', 'nan', 'NaN')
            )
        """, (file_id,))

        removed = cur.rowcount
        conn.commit()
        return jsonify({"message": f"{removed} empty rows removed", "removed": removed})

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cur.close()
        conn.close()


@app.route("/admin/total_rows", methods=["GET"])
def get_total_rows():
    err = require_admin()
    if err: return err
    return jsonify({"total_rows": get_cached_stat('total_rows')})


@app.route("/file-columns/<int:file_id>")
def get_file_columns(file_id):
    err = require_login()
    if err: return err

    user = get_current_user()
    conn = get_db_connection()
    cur  = conn.cursor()

    try:
        cur.execute("SELECT uploaded_by FROM uploaded_files WHERE id=%s", (file_id,))
        row = cur.fetchone()
        if not row:
            return jsonify({"error": "File not found"}), 404
        if user["role"] != "admin" and row[0] != user["id"]:
            return jsonify({"error": "Access denied"}), 403

        cur.execute("SELECT row_data FROM file_rows WHERE file_id=%s LIMIT 1", (file_id,))
        sample = cur.fetchone()
        if not sample:
            return jsonify([])

        return jsonify(list(sample[0].keys()))

    finally:
        cur.close()
        conn.close()

# FIX: /debug-row endpoint removed — exposed raw DB row data in production code.

@app.route("/api/audit-logs", methods=["GET"])
def get_audit_logs():
    """
    Phase 16 - Enterprise Compliance: Returns the Immutable Action Ledger.
    RBAC Enforced: Admins see global events; standard users only see their own.
    """
    err = require_login()
    if err: return err

    user = get_current_user()
    role = user.get("role")
    u_id = user.get("id")
    
    conn = get_db_connection()
    cur = conn.cursor()
    try:
        cur.execute("CREATE TABLE IF NOT EXISTS audit_logs (id SERIAL PRIMARY KEY, user_id UUID, action_type TEXT, target_id TEXT, details JSONB, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);")
        
        limit = min(int(request.args.get('limit', 200)), 1000)
        
        if role == "admin":
            cur.execute("""
                SELECT a.id, u.username, u.email, a.action_type, a.target_id, a.details, a.created_at
                FROM audit_logs a
                LEFT JOIN users u ON a.user_id = u.id
                ORDER BY a.created_at DESC
                LIMIT %s
            """, (limit,))
        else:
            cur.execute("""
                SELECT a.id, u.username, u.email, a.action_type, a.target_id, a.details, a.created_at
                FROM audit_logs a
                LEFT JOIN users u ON a.user_id = u.id
                WHERE a.user_id = %s
                ORDER BY a.created_at DESC
                LIMIT %s
            """, (u_id, limit))
            
        logs = []
        for row in cur.fetchall():
            logs.append({
                "id": row[0],
                "username": row[1] or "Unknown User",
                "email": row[2] or "Unknown Email",
                "action": row[3],
                "target": row[4],
                "details": row[5],
                "timestamp": row[6].isoformat() if row[6] else None
            })
            
        return jsonify(logs)
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        cur.close()
        conn.close()


if __name__ == "__main__":
    app.run(debug=True)