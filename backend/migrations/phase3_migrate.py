import psycopg2
import os
from dotenv import load_dotenv

load_dotenv()

def migrate():
    conn = psycopg2.connect(
        host=os.getenv("DB_HOST", "localhost"),
        database=os.getenv("DB_NAME", "ease_data_db"),
        user=os.getenv("DB_USER", "postgres"),
        password=os.getenv("DB_PASS"),
        port=os.getenv("DB_PORT", "5432")
    )
    cur = conn.cursor()
    
    try:
        print("--- PHASE 3 MIGRATION ---")
        
        # 1. Update activity_logs
        print("Updating activity_logs...")
        cur.execute("ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS ip_address TEXT;")
        cur.execute("ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS user_agent TEXT;")
        
        # 2. Update users
        print("Updating users...")
        cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login TIMESTAMP;")
        
        # 3. Create file_quality_reports
        print("Creating file_quality_reports table...")
        cur.execute("""
            CREATE TABLE IF NOT EXISTS file_quality_reports (
                id SERIAL PRIMARY KEY,
                file_id INTEGER REFERENCES uploaded_files(id) ON DELETE CASCADE,
                report_json JSONB,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        """)
        
        conn.commit()
        print("--- MIGRATION COMPLETE ---")
    except Exception as e:
        conn.rollback()
        print(f"Migration Error: {e}")
    finally:
        cur.close()
        conn.close()

if __name__ == "__main__":
    migrate()
