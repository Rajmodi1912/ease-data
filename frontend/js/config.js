// ═══════════════════════════════════════════════════════════════
// config.js — App configuration
// Must be the FIRST script loaded on every page.
// ═══════════════════════════════════════════════════════════════

window.APP_CONFIG = {
    BACKEND_URL: "http://127.0.0.1:5000"
};

// ─── Development Helper ────────────────────────────────────
if (window.location.protocol === "file:") {
    document.addEventListener("DOMContentLoaded", () => {
        const warn = document.createElement("div");
        warn.style.cssText = "position:fixed;top:0;left:0;right:0;background:#fef3c7;color:#92400e;padding:12px;text-align:center;font-size:13px;font-weight:600;z-index:99999;border-bottom:1px solid #f59e0b;";
        warn.innerHTML = `⚠️ <b>Local File Detected:</b> Backend requests will fail due to CORS. Please use <b>VS Code Live Server</b> to run this project.`;
        document.body.prepend(warn);
        document.body.style.paddingTop = "45px";
    });
}