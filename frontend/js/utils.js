// ═══════════════════════════════════════════════════════════════
// utils.js — Shared frontend utilities
//
// Load order: config.js → auth.js → utils.js → page script
//
// Consolidates helpers that were previously duplicated across
// main.js, user-dashboard.js, user-relations.js, compare.js,
// admin.js, viewer-core.js — fixing Section 3.1 and 3.2
// from the codebase analysis report.
// ═══════════════════════════════════════════════════════════════


// ─── HTML escaping ───────────────────────────────────────────
// DEPRECATED: moved to auth.js to ensure early availability
// ─────────────────────────────────────────────────────────────


// ─── Toast notifications ─────────────────────────────────────

/**
 * Show a slide-up toast notification at the bottom of the page.
 *
 * @param {string} msg
 * @param {"success"|"error"|"info"} type
 * @param {string} [toastId="globalToast"]  element ID — allows multiple
 *        toast anchors (e.g. mainToast, compareToast) to coexist.
 */
function showToast(msg, type = "info", toastId = "globalToast") {
    console.log(`[${type.toUpperCase()}] ${msg}`);

    let toast = document.getElementById(toastId);
    if (!toast) {
        toast = document.createElement("div");
        toast.id = toastId;
        toast.style.cssText = [
            "position:fixed",
            "bottom:22px",
            "left:50%",
            "transform:translateX(-50%) translateY(100px)",
            "background:#1e293b",
            "border:1px solid #3b82f6",
            "color:white",
            "padding:11px 22px",
            "border-radius:12px",
            "font-size:13.5px",
            "font-weight:600",
            "z-index:10001",
            "box-shadow:0 20px 40px rgba(0,0,0,.4)",
            "transition:transform .4s cubic-bezier(.175,.885,.32,1.275)",
            "pointer-events:none",
            "white-space:nowrap"
        ].join(";");
        document.body.appendChild(toast);
    }

    const colors = { success: "#10b981", error: "#ef4444", info: "#3b82f6" };
    toast.style.borderColor = colors[type] || colors.info;
    toast.innerText = msg;
    toast.style.transform = "translateX(-50%) translateY(0)";

    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
        toast.style.transform = "translateX(-50%) translateY(100px)";
    }, 3200);
}

// Legacy aliases used by specific pages:
// main.js calls showNotification(), compare.js calls showToast() with id compareToast
function showNotification(message, type = "info") {
    showToast(message, type, "mainToast");
}


// ─── Telemetry ───────────────────────────────────────────────
/**
 * Global error listener to capture unhandled client-side exceptions
 * and report them to the administrative dashboard.
 */
window.onerror = function(msg, url, line, col, error) {
    // Avoid reporting local development console noise
    if (url.includes("extension") || url.includes("chrome-extension")) return;

    const data = {
        msg: msg,
        url: url + ":" + line + ":" + col,
        stack: error ? error.stack : "No stack trace available",
        time: new Date().toISOString()
    };

    // Use sendBeacon for more reliable delivery during page unload, 
    // or fallback to fetch if not available.
    if (typeof backend !== "undefined") {
        fetch(`${backend}/log-error`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
            keepalive: true
        }).catch(() => { /* Silent fail to avoid infinite loops */ });
    }
};