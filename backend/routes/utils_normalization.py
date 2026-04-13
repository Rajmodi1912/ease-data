import re
import phonenumbers

# ─────────────────────────────────────────────
# KEYWORDS
# ─────────────────────────────────────────────
PHONE_KEYWORDS = [
    "phone","mobile","mob","contact","tel","telephone",
    "whatsapp","wa","cell","cellphone","ph",
    "contactnumber","phonenumber","mobile_number","mobileno",
    "phoneno","landline","cell_no","cellno","mobilephone",
    "user_phone","client_phone","customer_phone","contactno",
    "phone_number","tele","phno","phnumber","mob_no",
    "mobilenumber","mobnumber","mobn","cno","cnum",
    "dial","calling","caller","handset","m_number","p_number"
]

EMAIL_KEYWORDS = [
    "email","mail","e-mail","gmail","outlook","yahoo",
    "emailid","email_id","mailid","mail_id",
    "user_email","client_email","customer_email",
    "primary_email","secondary_email","emailaddress",
    "email_address","e_mail","eml","inbox","workmail",
    "corpmail","officeemail","personalemail","email1","email2",
    "address_email","e_address"
]

_clean = re.compile(r"[\s_\-]")
_digits = re.compile(r"[^\d]")
_email_regex = re.compile(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")


# ─────────────────────────────────────────────
# COLUMN NAME DETECTION
# ─────────────────────────────────────────────
def is_phone_col_name(name):
    if not name: return False
    c = _clean.sub("", str(name).lower())
    for kw in PHONE_KEYWORDS:
        kw_norm = _clean.sub("", kw)
        if kw_norm in c:
            if len(kw_norm) > 1 or c == kw_norm: return True
    return False


def is_email_col_name(name):
    if not name: return False
    c = _clean.sub("", str(name).lower())
    for kw in EMAIL_KEYWORDS:
        kw_norm = _clean.sub("", kw)
        if kw_norm in c:
            if len(kw_norm) > 1 or c == kw_norm: return True
    return False


def detect_columns(rows):
    if not rows: return None, None
    sample_rows = rows[:20]
    all_cols = list(sample_rows[0].keys())
    phone_col = None
    email_col = None
    for col in all_cols:
        if not phone_col and is_phone_col_name(col): phone_col = col
        if not email_col and is_email_col_name(col): email_col = col
    return phone_col, email_col


# ─────────────────────────────────────────────
# NORMALIZE PHONE (GLOBAL)
# ─────────────────────────────────────────────
def normalize_phone(val):
    if not val: return ""
    v = str(val).strip()
    if not v: return ""

    # Attempt international parsing with phonenumbers
    try:
        # Default to India if no leading + is found
        region = "IN"
        if v.startswith("+"): region = None
        
        parsed = phonenumbers.parse(v, region)
        if phonenumbers.is_valid_number(parsed):
            return str(parsed.national_number)
    except:
        pass

    # Fallback to manual cleaning for non-standard formats
    v = _digits.sub("", v)
    if not v: return ""
    
    # Still keep the 10-digit logic for typical Indian numbers
    if (v.startswith("91") or v.startswith("0")) and len(v) > 10:
        v = v[-10:]
    elif len(v) > 10:
        v = v[-10:]

    if len(v) < 7 or v == "0" * len(v): return ""
    return v


# ─────────────────────────────────────────────
# NORMALIZE EMAIL (ROBUST)
# ─────────────────────────────────────────────
def normalize_email(val):
    if not val: return ""
    v = str(val).strip().lower()
    if not v or "@" not in v: return ""

    if _email_regex.match(v):
        return v
    
    return ""


# ─────────────────────────────────────────────
# STRICT ID NORMALIZATION (USER RULE)
# ─────────────────────────────────────────────
def normalize_id_strict(val):
    """
    Professional identifier cleansing:
    a. Convert to string & strip whitespace
    b. Remove trailing ".0" (common Excel artifact)
    c. Remove all non-digit characters
    d. Exclude empty or NaN
    """
    if val is None: return None
    s = str(val).strip()
    
    # Exclude empty or literal 'nan'
    if not s or s.lower() == "nan":
        return None
    
    # Remove common Excel decimal artifact
    if s.endswith(".0"):
        s = s[:-2]
        
    # Strip everything except digits
    digits = "".join(filter(str.isdigit, s))
    
    # Return None if no numeric content remains
    return digits if digits else None


# ─────────────────────────────────────────────
# FUZZY IDENTITY ENGINE (PHASE 9)
# ─────────────────────────────────────────────
import difflib

def fuzzy_match_ratio(s1, s2):
    """
    Returns a similarity ratio between 0 and 1 using difflib.
    Used as a fallback for human-entered strings with typos.
    """
    if not s1 or not s2: return 0.0
    s1, s2 = str(s1).lower().strip(), str(s2).lower().strip()
    if s1 == s2: return 1.0
    
    # difflib SequenceMatcher is a standard library tool for fuzzy comparison
    return difflib.SequenceMatcher(None, s1, s2).ratio()


# ─────────────────────────────────────────────
# PRIVACY-FIRST RESEARCH MODE (PHASE 10)
# ─────────────────────────────────────────────
def mask_pii_value(val, col_name=""):
    """
    Intelligent PII masking for research data.
    E.g. "John Doe" -> "J*** D**", "john.doe@email.com" -> "j***@e***.com"
    """
    if not val: return ""
    s = str(val).strip()
    if not s or s.lower() == "nan": return ""
    
    # 1. Email Masking
    if "@" in s and "." in s:
        parts = s.split("@")
        if len(parts) == 2:
            local = parts[0]
            domain = parts[1]
            mask_local = local[0] + "***" if len(local) > 1 else "*"
            mask_domain = (domain[0] + "***." + domain.split(".")[-1]) if "." in domain else "***"
            return f"{mask_local}@{mask_domain}"
        
    # 2. Phone Masking (Keep last 4 digits)
    digits = "".join([c for c in s if c.isdigit()])
    if len(digits) >= 7:
        return f"***-***-{digits[-4:]}"
        
# 3. Default Name/String Masking (Keep first char of each word)
    words = s.split()
    masked_words = []
    for w in words:
        if len(w) > 1:
            masked_words.append(w[0] + "*" * (len(w)-1))
        else:
            masked_words.append("*")
    return " ".join(masked_words)


# ─────────────────────────────────────────────
# SMART DATA STANDARDIZATION (PHASE 15)
# ─────────────────────────────────────────────
from datetime import datetime, timedelta

def normalize_date(val):
    """
    Attempts to normalize a messy Excel date string or Serial Number into YYYY-MM-DD.
    Returns the original string if parsing fails (to maintain data integrity).
    """
    if val is None: return ""
    s = str(val).strip()
    if not s or s.lower() == "nan": return ""

    # 1. Check for Excel Serial Date (e.g., "44197" or "44197.0")
    if s.replace(".", "").isdigit():
        try:
            serial = float(s)
            # Excel epochs: Windows (1900), Mac (1904). Assuming default Windows.
            # 1900-01-01 is day 1, but there's a leap year bug for 1900.
            if serial > 0 and serial < 300000:
                epoch = datetime(1899, 12, 30)
                dt = epoch + timedelta(days=serial)
                return dt.strftime("%Y-%m-%d")
        except: pass

    # 2. Try common string formats
    formats = [
        "%Y-%m-%d", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S", 
        "%m/%d/%Y", "%m/%d/%y", "%d/%m/%Y", "%d-%m-%Y", 
        "%b %d, %Y", "%d %b %Y", "%B %d, %Y"
    ]
    for fmt in formats:
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
            
    return s


def normalize_currency(val):
    """
    Strips $, €, commas, and empty spaces to return a clean numeric string.
    E.g. "$1,200.50 " -> "1200.50"
    """
    if val is None: return ""
    s = str(val).strip()
    if not s or s.lower() == "nan": return ""
    
    # Strip symbols
    clean_val = re.sub(r'[^\d.\-]', '', s)
    
    # Return 2 decimal precision string if it's a valid float
    try:
        f_val = float(clean_val)
        return f"{f_val:.2f}"
    except ValueError:
        return s


def normalize_text_casing(val, col_name=""):
    """
    Intelligently capitalizes text based on inferred column type to prevent false drifts.
    Names -> Title Case
    States/Codes -> UPPERCASE
    Emails/URLs -> lowercase
    """
    if val is None: return ""
    s = str(val).strip()
    if not s or s.lower() == "nan": return ""
    
    col_name_lower = str(col_name).lower()
    
    # State / Code / Zip
    if any(k in col_name_lower for k in ["state", "code", "zip", "id", "guid"]):
        return s.upper()
        
    # Name / Title / City
    if any(k in col_name_lower for k in ["name", "title", "city", "county", "street"]):
        return s.title()
        
    # Default to original, just stripped
    return s

