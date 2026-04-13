/**
 * theme-manager.js
 * Handles light/dark mode switching and persistence.
 */

const ThemeManager = {
    storageKey: "ease-data-theme",

    init() {
        // 1. Check localStorage first
        let theme = localStorage.getItem(this.storageKey);

        // 2. Fallback to system preference
        if (!theme) {
            theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
        }

        this.apply(theme);
    },

    toggle() {
        const current = document.documentElement.getAttribute("data-theme") || "light";
        const next = current === "dark" ? "light" : "dark";
        this.apply(next);
    },

    apply(theme) {
        document.documentElement.setAttribute("data-theme", theme);
        localStorage.setItem(this.storageKey, theme);
        this.updateUI(theme);
    },

    updateUI(theme) {
        const btn = document.getElementById("themeToggle");
        if (btn) {
            btn.innerHTML = theme === "dark" ? "☀️" : "🌙";
            btn.title = `Switch to ${theme === "dark" ? "light" : "dark"} mode`;
        }
    }
};

// Auto-init on load
ThemeManager.init();
window.ThemeManager = ThemeManager;
