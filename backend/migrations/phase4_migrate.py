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
        print("--- PHASE 4 MIGRATION ---")
        
        # 1. Create client_errors
        print("Creating client_errors table...")
        cur.execute("""
            CREATE TABLE IF NOT EXISTS client_errors (
                id SERIAL PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                error_msg TEXT,
                stack_trace TEXT,
                url TEXT,
                ip_address TEXT,
                user_agent TEXT,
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
