// ═══════════════════════════════════════════════════════════════
// viewer-relations.js — Fully isolated viewer drawer logic
// Load order: state.js → viewer-core.js → viewer-relations.js
// ═══════════════════════════════════════════════════════════════

(function () {

    // ─────────────────────────────────────────────────────────────
    // FIX Bug 7: Declare all state variables explicitly
    // ─────────────────────────────────────────────────────────────
    let relBaseData = {};
    let relViewData = {};
    let relActiveTab = "phones";
    let relationData = null;


    // ─────────────────────────────────────────────────────────────
    // Drawer Controls
    // ─────────────────────────────────────────────────────────────

    function openDrawer() {
        document.getElementById("relDrawerBackdrop").classList.add("open");
        document.getElementById("relDrawer").classList.add("open");

        relBaseData = {};
        relViewData = {};
        relActiveTab = "phones";

        loadRelations();
    }

    function closeDrawer() {
        document.getElementById("relDrawerBackdrop").classList.remove("open");
        document.getElementById("relDrawer").classList.remove("open");
    }


    // ─────────────────────────────────────────────────────────────
    // Load Data
    // ─────────────────────────────────────────────────────────────

    async function loadRelations() {
        showRelSpinner(true);

        try {
            const res = await fetch(`${backend}/relations/${fileId}`, {
                headers: authHeaders()
            });

            if (!res.ok) throw new Error("Server error");

            relationData = await res.json();

            const s = relationData.summary || {};
            const dc = relationData.detected_columns || {};

            setText("relTotalRows", s.total_rows);
            setText("relDupePhonesVal", s.duplicate_phones);
            setText("relDupeEmailsVal", s.duplicate_emails);
            setText("relMergedVal", s.merged_duplicates);
            setText("relPhoneCol", dc.phone_column);
            setText("relEmailCol", dc.email_column);

            showRelSpinner(false);

            setTab("phones");

        } catch (err) {
            showRelSpinner(false);
            console.error(err);
        }
    }


    // ─────────────────────────────────────────────────────────────
    // Tab Switching
    // ─────────────────────────────────────────────────────────────

    function setTab(tab) {
        relActiveTab = tab;

        ["phones", "emails", "merged", "health"].forEach(t => {
            const btn = document.getElementById(`relTab-${t}`);
            if (btn) btn.classList.toggle("active", t === tab);
        });

        const filterBar = document.querySelector(".rel-filter-bar");
        const resultsCount = document.getElementById("relResultsCount");
        const groupsBody = document.getElementById("relGroupsBody");
        const healthBody = document.getElementById("relHealthBody");

        if (tab === "health") {
            if (filterBar) filterBar.style.display = "none";
            if (resultsCount) resultsCount.style.display = "none";
            if (groupsBody) groupsBody.style.display = "none";
            if (healthBody) {
                healthBody.style.display = "block";
                if (window.viewerLoadHealthReport) window.viewerLoadHealthReport();
            }
            return;
        }

        if (filterBar) filterBar.style.display = "flex";
        if (resultsCount) resultsCount.style.display = "block";
        if (groupsBody) groupsBody.style.display = "block";
        if (healthBody) healthBody.style.display = "none";

        if (tab === "phones") {
            relBaseData = relationData?.phone_duplicates || {};
        } else if (tab === "emails") {
            relBaseData = relationData?.email_duplicates || {};
        } else {
            relBaseData = relationData?.merged_duplicates_data || {};
        }

        document.getElementById("relSearchInput").value = "";
        relViewData = { ...relBaseData };

        applySort();
    }


    // ─────────────────────────────────────────────────────────────
    // Search
    // ─────────────────────────────────────────────────────────────

    function handleSearch() {
        const term = document
            .getElementById("relSearchInput")
            .value
            .toLowerCase()
            .trim();

        if (!term) {
            relViewData = { ...relBaseData };
        } else {
            relViewData = {};
            Object.entries(relBaseData).forEach(([k, v]) => {
                if (String(k).toLowerCase().includes(term)) {
                    relViewData[k] = v;
                }
            });
        }

        applySort();
    }


    // ─────────────────────────────────────────────────────────────
    // Sorting
    // ─────────────────────────────────────────────────────────────

    function applySort() {
        const mode = document.getElementById("relSortSelect").value;

        let entries = Object.entries(relViewData || {});

        switch (mode) {
            case "most":
                entries.sort((a, b) => b[1].length - a[1].length);
                break;
            case "least":
                entries.sort((a, b) => a[1].length - b[1].length);
                break;
            case "az":
                entries.sort((a, b) =>
                    String(a[0]).localeCompare(String(b[0]))
                );
                break;
            case "za":
                entries.sort((a, b) =>
                    String(b[0]).localeCompare(String(a[0]))
                );
                break;
        }

        render(entries);
    }


    // ─────────────────────────────────────────────────────────────
    // Render
    // FIX Bug 1: was using undefined `group.value` / `group.count`
    //            instead of destructured `value` / `rows.length`
    // FIX Bug 2: onclick was `toggleDupeGroup(this)` — wrong name
    //            and wrong argument. Now calls `toggleRelGroup(idx)`
    // ─────────────────────────────────────────────────────────────

    function render(entries) {
        const body = document.getElementById("relGroupsBody");
        const count = document.getElementById("relResultsCount");

        if (!entries.length) {
            body.innerHTML = `
                <div class="rel-empty">
                    <div class="rel-empty-icon">🔍</div>
                    <div class="rel-empty-text">No duplicates found</div>
                </div>`;
            if (count) count.innerHTML = "";
            return;
        }

        if (count) {
            count.innerHTML =
                `Showing <b>${entries.length}</b> group` +
                (entries.length !== 1 ? "s" : "");
        }

        body.innerHTML = entries.map(([value, rows], idx) => {

            const cols = Object.keys((rows[0]?.data || rows[0]) ?? {});

            const rowsHtml = rows.map(r => {
                const d = r.data || r;
                return `
                    <tr>
                        ${cols.map(c =>
                    `<td>${escapeHtml(d[c])}</td>`
                ).join("")}
                    </tr>`;
            }).join("");

            return `
                <div class="rel-drawer-card" id="rel-group-${idx}">
                    <div class="rel-group-header" onclick="toggleRelGroup(${idx})">
                        <span class="rel-group-value">${escapeHtml(value)}</span>
                        <span class="rel-group-count">${rows.length} rows</span>
                        <span class="rel-group-chevron">▶</span>
                    </div>
                    <div class="rel-group-table-wrap">
                        <table class="rel-group-table">
                            <thead>
                                <tr>
                                    ${cols.map(c => `<th>${escapeHtml(c)}</th>`).join("")}
                                </tr>
                            </thead>
                            <tbody>
                                ${rowsHtml}
                            </tbody>
                        </table>
                    </div>
                </div>
            `;
        }).join("");
    }


    // ─────────────────────────────────────────────────────────────
    // Helpers
    // ─────────────────────────────────────────────────────────────

    function setText(id, val) {
        const el = document.getElementById(id);
        if (el) el.innerText = val ?? "—";
    }

    function escapeHtml(text) {
        const div = document.createElement("div");
        div.textContent = String(text ?? "");
        return div.innerHTML;
    }

    // FIX Bug 2: renamed to toggleRelGroup, uses idx to find card by ID
    function toggleRelGroup(idx) {
        const card = document.getElementById(`rel-group-${idx}`);
        if (card) card.classList.toggle("expanded");
    }


    // ─────────────────────────────────────────────────────────────
    // Expose ONLY what HTML needs
    // ─────────────────────────────────────────────────────────────

    window.openRelDrawer = openDrawer;
    window.closeRelDrawer = closeDrawer;
    // FIX Bug 4: HTML calls viewerOnSearch() — expose with that name too
    window.viewerOnSearch = handleSearch;
    window.viewerOnRelSearch = handleSearch;
    window.viewerOnRelSort = applySort;
    window.toggleRelGroup = toggleRelGroup;      // called inline from render()
    window.viewerToggleGroup = toggleRelGroup;   // legacy alias
    window.viewerSetRelTab = setTab;

})();