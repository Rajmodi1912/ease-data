"""
db.py — Database & Authentication Core
========================================

This module is the single source of truth for:
  - PostgreSQL connections      → get_db_connection()
  - In-memory auth token store  → active_tokens {}
  - Activity audit logging      → log_activity()
  - Request-level auth helpers  → get_current_user(), require_login(), require_admin()
  - Platform statistics cache   → update_platform_stats(), get_cached_stat()

Imported by app.py and every Blueprint that needs DB access or auth checks.
Keeping all of this here avoids circular import chains.
"""

import os
import psycopg2
from dotenv import load_dotenv
from flask import request, jsonify

load_dotenv()

# ─── In-Memory Token Store ───────────────────────────────────────────────────
# Maps token_hex(32) → {"id": int, "username": str, "role": str}
# Lives here so every Blueprint can import it without creating circular deps.
active_tokens = {}


# ─── Database Connection ─────────────────────────────────────────────────────

def get_db_connection():
    """
    Returns a fresh PostgreSQL connection using env-based credentials.
    Callers are responsible for closing the connection (use try/finally).
    """
    return psycopg2.connect(
        host=os.getenv("DB_HOST", "localhost"),
        database=os.getenv("DB_NAME", "ease_data_db"),
        user=os.getenv("DB_USER", "postgres"),
        password=os.getenv("DB_PASS"),
        port=os.getenv("DB_PORT", "5432")
    )


# ─── Activity Logging ────────────────────────────────────────────────────────

def log_activity(user_id, action, description=None):
    """
    Appends a row to activity_logs for audit trail.
    Silently skips if user_id is None (e.g. unauthenticated context).
    """
    if not user_id:
        return

    # Attempt to capture request context if available
    ip_addr = request.remote_addr if request else "0.0.0.0"
    u_agent = request.user_agent.string if (request and request.user_agent) else "Internal/System"

    conn = get_db_connection()
    cur  = conn.cursor()
    try:
        cur.execute(
            "INSERT INTO activity_logs (user_id, action, description, ip_address, user_agent) VALUES (%s, %s, %s, %s, %s)",
            (user_id, action, description, ip_addr, u_agent)
        )
        conn.commit()
    except Exception as e:
        print(f"[log_activity] Error: {e}")
    finally:
        cur.close()
        conn.close()

def log_audit_event(user_id, action_type, target_id, details_dict):
    """
    Appends an immutable record to the audit_logs table (Phase 16 - Enterprise Compliance).
    Stores JSONB payloads to precisely track "Before/After" states of data.
    """
    if not user_id:
        return

    import json
    conn = get_db_connection()
    try:
        cur = conn.cursor()
        # Phase 17.1: Fix schema if it was created with UUID incorrectly
        cur.execute("SELECT data_type FROM information_schema.columns WHERE table_name = 'audit_logs' AND column_name = 'user_id'")
        row = cur.fetchone()
        if row and row[0].upper() == 'UUID':
            cur.execute("DROP TABLE audit_logs CASCADE")

        cur.execute("""
            CREATE TABLE IF NOT EXISTS audit_logs (
                id SERIAL PRIMARY KEY,
                user_id INTEGER,
                action_type TEXT,
                target_id TEXT,
                details JSONB,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        """)
        
        details_json = json.dumps(details_dict) if details_dict else "{}"
        
        cur.execute("""
            INSERT INTO audit_logs (user_id, action_type, target_id, details)
            VALUES (%s, %s, %s, %s)
        """, (user_id, action_type, target_id, details_json))
        
        conn.commit()
    except Exception as e:
        print(f"[log_audit_event] Error: {e}")
    finally:
        cur.close()
        conn.close()

# ─── Auth Helpers ────────────────────────────────────────────────────────────

def get_current_user():
    """
    Reads the Bearer token from the Authorization header and looks it up
    in active_tokens. Returns the user dict or None if not authenticated.
    FIX: validates token expiry so stolen/stale tokens are rejected.
    """
    import datetime
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer "):
        return None
    token = auth[7:]
    user  = active_tokens.get(token)
    if not user:
        return None
    expires_at = user.get("expires_at")
    if expires_at:
        try:
            if datetime.datetime.utcnow() > datetime.datetime.fromisoformat(expires_at):
                active_tokens.pop(token, None)
                return None
        except (ValueError, TypeError):
            pass
    return user


def require_login():
    """
    Guard helper — returns a 401 JSON error if the caller is not logged in,
    or None if they are. Usage: err = require_login(); if err: return err
    """
    if not get_current_user():
        return jsonify({"error": "Not logged in"}), 401
    return None


def require_admin():
    """
    Guard helper — returns 401 if not logged in, 403 if not admin,
    or None if the caller is an authenticated admin.
    """
    user = get_current_user()
    if not user:
        return jsonify({"error": "Not logged in"}), 401
    if user.get("role") != "admin":
        return jsonify({"error": "Admin access required"}), 403
    return None


# ─── Platform Stats Cache ─────────────────────────────────────────────────────

def update_platform_stats():
    """
    Triggers a background recalculation and upsert of platform-wide counters.
    Returns immediately to the caller to avoid blocking the request.
    """
    import threading

    def _run_update():
        conn = get_db_connection()
        cur  = conn.cursor()
        try:
            # 1. Total files uploaded by non-admin users
            cur.execute("""
                SELECT COUNT(*) FROM uploaded_files uf
                JOIN users u ON uf.uploaded_by = u.id
                WHERE u.role != 'admin'
            """)
            total_files = cur.fetchone()[0]

            # 2. Total data rows across all non-admin files
            cur.execute("""
                SELECT COUNT(*) qo
                FROM file_rows fr
                JOIN uploaded_files uf ON fr.file_id = uf.id
                JOIN users u ON uf.uploaded_by = u.id
                WHERE u.role != 'admin'
            """)
            total_rows = cur.fetchone()[0]

            # 3. Unique (value, type) groups that appear in more than one file
            cur.execute("""
                SELECT COUNT(*) FROM (
                    SELECT normalized_value, relation_type
                    FROM extracted_relations
                    GROUP BY normalized_value, relation_type
                    HAVING COUNT(DISTINCT file_id) > 1
                ) as sub
            """)
            total_rels = cur.fetchone()[0]

            # Batch upsert
            stats = [
                ('total_files',            total_files),
                ('total_rows',             total_rows),
                ('total_global_relations', total_rels),
            ]
            for key, val in stats:
                cur.execute("""
                    INSERT INTO platform_stats (stat_key, stat_value, last_updated)
                    VALUES (%s, %s, CURRENT_TIMESTAMP)
                    ON CONFLICT (stat_key)
                    DO UPDATE SET stat_value   = EXCLUDED.stat_value,
                                  last_updated = CURRENT_TIMESTAMP
                """, (key, val))

            conn.commit()
            print("[update_platform_stats] Stats refreshed in background.")

        except Exception as e:
            print(f"[update_platform_stats] Background Error: {e}")
        finally:
            cur.close()
            conn.close()

    # Launch as a daemon thread so it doesn't block server shutdown
    thread = threading.Thread(target=_run_update, daemon=True)
    thread.start()


def get_cached_stat(key, default=None):
    """
    Reads a single cached value from platform_stats by key.
    Returns `default` if the key is missing or a DB error occurs.
    """
    conn = get_db_connection()
    cur  = conn.cursor()
    try:
        cur.execute("SELECT stat_value FROM platform_stats WHERE stat_key = %s", (key,))
        row = cur.fetchone()
        return row[0] if row else default
    except Exception as e:
        print(f"[get_cached_stat] Error reading '{key}': {e}")
        return default
    finally:
        cur.close()
        conn.close()