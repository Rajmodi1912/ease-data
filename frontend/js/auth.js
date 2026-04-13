// ═══════════════════════════════════════════════════════════════
// auth.js — Authentication helpers
// Load order: config.js → auth.js → page script
// ═══════════════════════════════════════════════════════════════

if (!window.APP_CONFIG || !window.APP_CONFIG.BACKEND_URL) {
    console.error("[auth.js] APP_CONFIG is missing. Ensure config.js loads before auth.js.");
}

const backend = window.APP_CONFIG ? window.APP_CONFIG.BACKEND_URL : "";


// ─── Core Sanitization ───────────────────────────────────────

/** Escape text for safe insertion as HTML element content. */
function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = String(text ?? "");
    return div.innerHTML;
}

/** Escape text for safe use inside HTML attribute values. */
function escapeAttr(text) {
    return String(text ?? "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}


// ─── Token storage ───────────────────────────────────────────

function authSave(token, role, username) {
    localStorage.setItem("token", token);
    localStorage.setItem("role", role);
    localStorage.setItem("username", username);
}

function authClear() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    localStorage.removeItem("username");
}

function authToken() { return localStorage.getItem("token"); }
function authRole() { return localStorage.getItem("role"); }
function authUsername() { return localStorage.getItem("username"); }

/**
 * Returns headers with Bearer token.
 * If no token exists, Authorization header is omitted entirely
 * so the backend returns a clean 401 instead of "Bearer null".
 */
function authHeaders(extra = {}) {
    const token = authToken();
    const base = token ? { "Authorization": `Bearer ${token}` } : {};
    return Object.assign(base, extra);
}


// ─── Token verification ──────────────────────────────────────

/**
 * Verify token against the backend.
 * Clears stale tokens on 401. Returns Promise<boolean>.
 */
function verifyAuth() {
    const token = authToken();
    if (!token) return Promise.resolve(false);

    return fetch(`${backend}/me`, { headers: authHeaders() })
        .then(res => {
            if (res.status === 401) { authClear(); return false; }
            if (!res.ok) return false;
            return res.json().then(data => !!data.role);
        })
        .catch(() => false);
}


// ─── Page protection ─────────────────────────────────────────

/**
 * Guard a page. Redirects to login.html if token is invalid
 * or role is insufficient.
 *
 * @param {"user"|"admin"} requiredRole
 */
function requireAuth(requiredRole) {
    verifyAuth().then(valid => {
        if (!valid) {
            window.location.href = "login.html";
            return;
        }

        const role = authRole();
        const username = authUsername();

        if (requiredRole === "admin" && role !== "admin") {
            alert("You do not have permission to access this page.");
            window.location.href = "login.html";
            return;
        }

        // Update any legacy username display elements
        const userEl = document.getElementById("currentUser");
        const adminNameEl = document.getElementById("adminName");
        const label = `<span class="user-dot">👤</span> ${escapeHtml(username)}`;
        if (userEl) userEl.innerHTML = label;
        if (adminNameEl) adminNameEl.innerHTML = label;

        // Run page-specific init if defined
        if (typeof onAuthReady === "function") {
            try { onAuthReady(); }
            catch (e) { console.error("[auth] onAuthReady error:", e); }
        }
    });
}


// ─── Logout ──────────────────────────────────────────────────

function doLogout() {
    fetch(`${backend}/logout`, { method: "POST", headers: authHeaders() })
        .catch(err => console.warn("[auth] Logout request failed:", err))
        .finally(() => {
            authClear();
            window.location.href = "login.html";
        });
}


// ─── Convenience helpers ─────────────────────────────────────

function isAuthenticated() { return !!authToken(); }
function isAdmin() { return authRole() === "admin"; }

function getCurrentUser() {
    return {
        token: authToken(),
        role: authRole(),
        username: authUsername(),
        isAuthenticated: isAuthenticated(),
        isAdmin: isAdmin()
    };
}