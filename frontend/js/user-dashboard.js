// ═══════════════════════════════════════════════════════════════
// user-dashboard.js — Dashboard stats loader
// Used by: dashboard.html
// Requires: config.js, auth.js
// ═══════════════════════════════════════════════════════════════

window.addEventListener("DOMContentLoaded", () => {
    requireAuth("user");
});

function onAuthReady() {
    loadDashboardStats();
}

// Exposed so dashboard.html inline script can call it for rich row rendering.
window.renderHistory = function (files) {
    const body = document.getElementById("historyBody");
    if (!body) return;

    if (!files || files.length === 0) {
        body.innerHTML = `<tr><td colspan="3" style="text-align:center; padding:32px; color:var(--text-faint);">No uploads yet</td></tr>`;
        return;
    }

    body.innerHTML = files.map(r => {
        const filename = escapeHtml(r.filename || "—");
        const category = escapeHtml(r.category || "-");
        const date = escapeHtml(r.date ? new Date(r.date).toLocaleString() : "—");
        return `<tr><td>${filename}</td><td>${category}</td><td>${date}</td></tr>`;
    }).join("");
};

async function loadDashboardStats() {
    try {
        const res = await fetch(`${backend}/user/dashboard-stats`, { headers: authHeaders() });
        if (!res.ok) throw new Error("Failed to load dashboard");

        const data = await res.json();

        const set = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.innerText = (val !== null && val !== undefined) ? val : "—";
        };

        set("u-total-files", data.total_files);
        set("u-total-rows", data.total_rows);
        set("u-total-cats", data.total_categories);

        // Fetch global relations count separately, passing total rows
        fetchGlobalRelationsCount(data.total_rows || 0);

        // Render recent uploads — dashboard.html may override renderHistory
        // for a richer UI; fall back to the default impl above.
        if (typeof window.renderHistory === "function") {
            window.renderHistory(data.recent_history || []);
        }

    } catch (e) {
        console.error("[user-dashboard] Load failed:", e);
    }
}

async function fetchGlobalRelationsCount(totalRows = 0) {
    try {
        const res = await fetch(`${backend}/user-global-relations`, { headers: authHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        const el = document.getElementById("u-total-relations");
        if (el) {
            const matches = data.matches_count ?? 0;
            el.innerText = matches;

            const sub = el.parentElement.querySelector('.kpi-sub');
            if (sub) {
                if (totalRows > 0) {
                    const pct = ((matches / totalRows) * 100).toFixed(2);
                    sub.innerText = `Cross-file matches (${pct}% accuracy)`;
                } else {
                    sub.innerText = "Cross-file matches";
                }
            }
        }
    } catch (e) {
        console.error("[user-dashboard] Relations count failed:", e);
    }
}

function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = String(text ?? "");
    return div.innerHTML;
}