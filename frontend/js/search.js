// ═══════════════════════════════════════════════════════════════
// search.js — Table search
//
// index.html  → client-side filter on visible rows
// viewer.html → server-side search (uses viewerSearchText in state.js
//               + handleViewerSearch in viewer-core.js)
//
// NOTE: The viewer search input uses handleViewerSearch() defined in
// viewer-core.js (onkeydown Enter). This file handles the index.html
// client-side search only; the viewer branch below is a fallback
// in case the input ID matches on that page.
// ═══════════════════════════════════════════════════════════════


// ─── Client-side search (index.html) ────────────────────────

function searchTable() {
    const input = document.getElementById("searchInput");
    if (!input) return;

    const query = input.value.toLowerCase().trim();
    const tbody = document.querySelector("#filesTable tbody");
    if (!tbody) return;

    let visibleCount = 0;

    for (const row of tbody.getElementsByTagName("tr")) {
        if (row.querySelector(".empty-cell")) continue;

        const cells = row.getElementsByTagName("td");
        let rowMatch = false;

        for (const cell of cells) {
            const text = cell.textContent || cell.innerText || "";
            if (query && text.toLowerCase().includes(query)) {
                rowMatch = true;
                highlightCell(cell, query);
            } else {
                removeHighlights(cell);
            }
        }

        row.style.display = (!query || rowMatch) ? "" : "none";
        if (!query || rowMatch) visibleCount++;
    }

    updateFileCount(visibleCount);
}


// ─── Highlight helpers ────────────────────────────────────────

function highlightCell(cell, query) {
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT, null, false);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) textNodes.push(node);

    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(${escaped})`, "gi");

    textNodes.forEach(tn => {
        const text = tn.textContent;
        if (!text.toLowerCase().includes(query)) return;

        const span = document.createElement("span");
        // We escape the entire text first, then inject the <mark> tags into the escaped string.
        const escapedText = escapeHtml(text);
        const escapedQuery = escapeHtml(query);
        const highlightRegex = new RegExp(`(${escapedQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi");

        span.innerHTML = escapedText.replace(
            highlightRegex,
            '<mark style="background:#fef08a;color:#854d0e;padding:2px 4px;border-radius:3px;font-weight:600;">$1</mark>'
        );
        tn.parentNode.replaceChild(span, tn);
    });
}

function removeHighlights(cell) {
    cell.querySelectorAll("mark").forEach(m => m.replaceWith(document.createTextNode(m.textContent)));
    cell.querySelectorAll("span:not([class])").forEach(s => {
        if (s.innerHTML === s.textContent) s.replaceWith(document.createTextNode(s.textContent));
    });
}

function updateFileCount(count) {
    const chip = document.getElementById("fileCountChip");
    if (chip) chip.textContent = count;
}


// ─── Debounce ────────────────────────────────────────────────

function debounce(fn, wait) {
    let timer;
    return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), wait); };
}


// ─── Init ────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
    const input = document.getElementById("searchInput");
    if (!input) return;

    // Viewer page: search is handled by handleViewerSearch() in viewer-core.js.
    // Only attach this listener on non-viewer pages (index.html).
    if (typeof fileId !== "undefined") return;

    const debouncedSearch = debounce(searchTable, 200);

    input.addEventListener("input", debouncedSearch);
    input.addEventListener("keyup", e => { if (e.key === "Enter") debouncedSearch(); });
    input.addEventListener("keydown", e => {
        if (e.key === "Escape") { input.value = ""; debouncedSearch(); input.blur(); }
    });
});