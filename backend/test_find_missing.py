import os
import sys

from collections import defaultdict

def normalize_phone(val):
    return "".join(c for c in str(val) if c.isdigit())

def normalize_email(val):
    return str(val).strip().lower()

def build_index(rows, phone_col, email_col):
    phone_index = defaultdict(list)
    email_index = defaultdict(list)
    for i, row in enumerate(rows):
        ph = normalize_phone(row.get(phone_col, "")) if phone_col else ""
        em = normalize_email(row.get(email_col, "")) if email_col else ""
        if ph:
            phone_index[ph].append({"row_num": i + 1, "data": row})
        if em:
            email_index[em].append({"row_num": i + 1, "data": row})
    return phone_index, email_index

def find_missing(idx_source, idx_compare, is_file1_source=True):
    missing_keys = set(idx_source.keys()) - set(idx_compare.keys())
    matches = []
    for key in missing_keys:
        f1_rows = idx_source[key] if is_file1_source else []
        f2_rows = [] if is_file1_source else idx_source[key]
        matches.append({
            "value":       key,
            "file1_rows":  f1_rows,
            "file2_rows":  f2_rows,
            "file1_count": len(f1_rows),
            "file2_count": len(f2_rows),
            "total_count": len(f1_rows) + len(f2_rows)
        })
    matches.sort(key=lambda x: x["total_count"], reverse=True)
    return matches

rows1 = [
    {"phone": "123", "email": "a@x.com", "name": "Alice"},
    {"phone": "456", "email": "b@x.com", "name": "Bob"}
]

rows2 = [
    {"phone": "123", "email": "a@x.com", "name": "Alice"}
]

phone_idx1, email_idx1 = build_index(rows1, "phone", "email")
phone_idx2, email_idx2 = build_index(rows2, "phone", "email")

phone_missing_in_2 = find_missing(phone_idx1, phone_idx2, is_file1_source=True)
phone_missing_in_1 = find_missing(phone_idx2, phone_idx1, is_file1_source=False)
email_missing_in_2 = find_missing(email_idx1, email_idx2, is_file1_source=True)
email_missing_in_1 = find_missing(email_idx2, email_idx1, is_file1_source=False)

groups = []
seen_values = set()

for m in phone_missing_in_2 + email_missing_in_2:
    if m["value"] not in seen_values:
        groups.append({
            "type":        "file1_only",
            "value":       m["value"],
            "file1_rows":  [r["data"] for r in m["file1_rows"]],
            "file2_rows":  [],
            "file1_count": m["file1_count"],
            "file2_count": 0
        })
        seen_values.add(m["value"])

for m in phone_missing_in_1 + email_missing_in_1:
    if m["value"] not in seen_values:
        groups.append({
            "type":        "file2_only",
            "value":       m["value"],
            "file1_rows":  [],
            "file2_rows":  [r["data"] for r in m["file2_rows"]],
            "file1_count": 0,
            "file2_count": m["file2_count"]
        })
        seen_values.add(m["value"])

import json
print(json.dumps(groups, indent=2))
