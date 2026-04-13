import sys
from db import get_db_connection

def test_missing_values():
    conn = get_db_connection()
    cur = conn.cursor()
    
    cur.execute("""
        SELECT f.id, f.filename, COUNT(r.row_number) as cnt 
        FROM uploaded_files f
        JOIN file_rows r ON f.id = r.file_id
        GROUP BY f.id, f.filename
        ORDER BY f.uploaded_at DESC LIMIT 20
    """)
    files = cur.fetchall()
    
    f1_id, f2_id = None, None
    for f in files:
        if f[2] == 219:
            f1_id = f[0]
        elif f[2] == 210:
            f2_id = f[0]
            
    if not f1_id or not f2_id:
        print("Could not find the exact 219/210 row files recently uploaded:", files)
        # fallback to the most recent ones if we can't find exact matches
        f1_id, f2_id = files[0][0], files[1][0]
        
    print(f"Testing files: {f1_id} and {f2_id}")

    from routes.compare import fetch_file_rows_and_name, detect_columns, build_index, find_missing
    
    name1, rows1 = fetch_file_rows_and_name(f1_id, conn)
    name2, rows2 = fetch_file_rows_and_name(f2_id, conn)
    
    p1, e1 = detect_columns(rows1)
    p2, e2 = detect_columns(rows2)
    
    print(f"F1 cols: phone={p1}, email={e1}")
    print(f"F2 cols: phone={p2}, email={e2}")
    
    pi1, ei1 = build_index(rows1, p1, e1)
    pi2, ei2 = build_index(rows2, p2, e2)
    
    print(f"F1 indexed: phones={len(pi1)}, emails={len(ei1)}")
    print(f"F2 indexed: phones={len(pi2)}, emails={len(ei2)}")
    
    m_p2 = find_missing(pi1, pi2, True)
    m_p1 = find_missing(pi2, pi1, False)
    m_e2 = find_missing(ei1, ei2, True)
    m_e1 = find_missing(ei2, ei1, False)
    
    print(f"Phones missing in 2 (file1_only): {len(m_p2)}")
    print(f"Phones missing in 1 (file2_only): {len(m_p1)}")
    print(f"Emails missing in 2 (file1_only): {len(m_e2)}")
    print(f"Emails missing in 1 (file2_only): {len(m_e1)}")
    
if __name__ == "__main__":
    test_missing_values()
