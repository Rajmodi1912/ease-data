// ═══════════════════════════════════════════════════════════════
// viewer-duplicates.js — Duplicate detection & highlighting
// Load order: state.js → viewer-core.js → viewer-duplicates.js
//
// FIX: Removed the stub toggleRowSelection() that was also defined
// in viewer-core.js. The authoritative version with the `checked`
// parameter is here; viewer-core's stub has been removed.
// ═══════════════════════════════════════════════════════════════


// ─── Row selection ───────────────────────────────────────────

function toggleRowSelection(rowId, checked) {
    if (typeof selectedRowIds === "undefined") return;
    if (checked === undefined) {
        if (selectedRowIds.has(rowId)) selectedRowIds.delete(rowId);
        else selectedRowIds.add(rowId);
    } else {
        if (checked) selectedRowIds.add(rowId);
        else selectedRowIds.delete(rowId);
    }
}


// ─── Rel panel ───────────────────────────────────────────────

function toggleRelPanel() {
    const panel = document.getElementById("relPanel");
    relOpen = !relOpen;
    panel.classList.toggle("open", relOpen);
    if (relOpen) fetchColCounts();
    else clearDupes();
}

function fetchColCounts() {
    fetch(`${backend}/duplicate-stats/${fileId}`, { headers: authHeaders() })
        .then(r => r.json())
        .then(data => {
            if (data.error) { showStatus(data.error, "error"); return; }
            colCounts = data.col_counts || {};
            renderColChips();
        })
        .catch(() => showStatus("Duplicate stats failed", "error"));
}

function renderColChips() {
    const row = document.getElementById("colChipsRow");
    const allCols = Object.keys(colCounts);

    if (!allCols.length) {
        row.innerHTML = `<span style="color:var(--text-faint); font-size:12px;">No columns detected.</span>`;
        return;
    }

    row.innerHTML = allCols.map(col => {
        const rawCount = colCounts[col] || 0;
        const isSel = selectedCols.has(col);
        const isIdentity = isPhoneCol(col) || isEmailCol(col);
        return `<div class="col-chip ${isSel ? "selected" : ""} ${isIdentity ? "identity-chip" : ""}"
                     onclick="toggleCol('${col.replace(/'/g, "\\'")}')">
                    ${col}
                    <span class="chip-badge ${rawCount > 0 ? (isIdentity ? "red" : "gray") : "grn"}"
                          title="${rawCount > 0 ? "Duplicates found" : "No duplicates"}">
                        ${rawCount > 0 ? rawCount : "✓"}
                    </span>
                </div>`;
    }).join("");
}

function toggleCol(col) {
    // Single-select: clear all then select the clicked one
    selectedCols.clear();
    selectedCols.add(col);

    document.querySelectorAll(".col-chip").forEach(c => {
        c.classList.toggle("selected", c.innerText.trim().startsWith(col));
    });

    document.getElementById("dupeDrawer").classList.add("open");
    fetchDuplicateValues();
    setTimeout(() => fetchDuplicateGroups(col), 120);
}


// ─── Duplicate value highlights ──────────────────────────────

function fetchDuplicateValues() {
    if (!selectedCols.size) { clearDupes(); return; }

    const columns = Array.from(selectedCols).join(",");
    window.dupeCache = window.dupeCache || {};

    if (window.dupeCache[columns]) {
        dupeValues = window.dupeCache[columns].dupeValues;
        dupeCombos = window.dupeCache[columns].dupeCombos;
        applyHighlights();
        return;
    }

    const combined = (relMode === "combined" && selectedCols.size > 1);

    fetch(`${backend}/duplicate-values/${fileId}?columns=${encodeURIComponent(columns)}&combined=${combined}`, {
        headers: authHeaders()
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) { showStatus(data.error, "error"); return; }

            dupeValues = {};
            dupeCombos = [];

            if (data.mode === "combined") {
                dupeCombos = data.dupe_values.__combined__ || [];
            } else {
                for (const [col, vals] of Object.entries(data.dupe_values || {})) {
                    if (vals.length) dupeValues[col] = new Set(vals);
                }
            }

            window.dupeCache[columns] = { dupeValues, dupeCombos };
            applyHighlights();
        })
        .catch(() => showStatus("Duplicate fetch failed", "error"));
}

let highlightTimeout = null;

function applyHighlights() {
    if (highlightTimeout) clearTimeout(highlightTimeout);

    highlightTimeout = setTimeout(() => {
        clearHighlightStyles();

        if (!selectedCols.size) {
            const s = document.getElementById("relStat");
            if (s) { s.className = "rel-stat"; s.innerHTML = "Select columns to view duplicates"; }
            return;
        }

        const rows = document.querySelectorAll("#dataTable tbody tr");
        if (!rows.length) return;
        requestAnimationFrame(() => processHighlightRows(rows));
    }, 60);
}

function processHighlightRows(rows) {
    const selectedArray = Array.from(selectedCols);

    rows.forEach(row => {
        const cells = row.querySelectorAll("td");
        let rowIsDupe = false;

        if (relMode === "combined" && selectedArray.length > 1) {
            let normalizedRow = {};
            let allEmpty = true;

            cells.forEach(cell => {
                const col = cell.getAttribute("data-col");
                if (!selectedCols.has(col)) return;
                let raw = cell.getAttribute("data-val") || "";
                let val = isEmailCol(col) ? normalizeEmail(raw)
                    : isPhoneCol(col) ? normalizePhone(raw)
                        : raw.trim().toUpperCase();
                if (val) allEmpty = false;
                normalizedRow[col] = val;
            });

            if (allEmpty) return;

            const isCombo = dupeCombos.some(combo =>
                selectedArray.every(col => String(combo[col] ?? "") === normalizedRow[col])
            );

            if (isCombo) {
                row.classList.add("dupe-row");
                cells.forEach(cell => {
                    if (selectedCols.has(cell.getAttribute("data-col"))) cell.classList.add("dupe-cell");
                });
            }

        } else {
            cells.forEach(cell => {
                const col = cell.getAttribute("data-col");
                if (!selectedCols.has(col)) return;
                let raw = cell.getAttribute("data-val") || "";
                let val = isEmailCol(col) ? normalizeEmail(raw)
                    : isPhoneCol(col) ? normalizePhone(raw)
                        : raw.trim().toUpperCase();
                if (val && dupeValues[col] && dupeValues[col].has(val)) {
                    cell.classList.add("dupe-cell");
                    rowIsDupe = true;
                }
            });

            if (rowIsDupe) row.classList.add("dupe-row");
        }
    });

    updateDupeStat();
}


// ─── Duplicate groups drawer ──────────────────────────────────

function fetchDuplicateGroups(col) {
    selectedRowIds.clear();

    const body = document.getElementById("dupeGroupsBody");
    body.innerHTML = `<div style="padding:30px; text-align:center; font-size:13px; color:#6b7280;">
        Loading duplicate groups...
    </div>`;

    window.groupCache = window.groupCache || {};
    if (window.groupCache[col]) { renderDuplicateGroups(window.groupCache[col], col); return; }

    fetch(`${backend}/duplicate-groups/${fileId}?column=${encodeURIComponent(col)}`, {
        headers: authHeaders()
    })
        .then(r => r.json())
        .then(data => {
            if (!data.groups || !data.groups.length) {
                body.innerHTML = `<div class="rel-empty"><div class="rel-empty-text">No duplicates found</div></div>`;
                return;
            }
            window.groupCache[col] = data.groups;
            renderDuplicateGroups(data.groups, col);
        })
        .catch(() => {
            body.innerHTML = `<div style="padding:30px; color:#f87171;">Failed to load duplicates</div>`;
        });
}


// ─── Group card builders ──────────────────────────────────────

function buildGroupThead(group) {
    if (!group.rows.length) return "";
    const dataKeys = Object.keys(group.rows[0].data);
    return `
        <thead>
            <tr style="border-bottom:1px solid var(--border);">
                <th style="width:36px; padding:9px 10px;">
                    <input type="checkbox" title="Select all in this group"
                        onchange="
                            const wrap = this.closest('.rel-group-table-wrap');
                            wrap.querySelectorAll('input.row-check').forEach(cb => {
                                cb.checked = this.checked;
                                toggleRowSelection(parseInt(cb.dataset.rowId), this.checked);
                            });
                        ">
                </th>
                ${dataKeys.map(k => `
                    <th style="padding:9px 10px; white-space:nowrap; font-size:11px; font-weight:700;
                               letter-spacing:.05em; text-transform:uppercase; color:var(--text-faint);">
                        ${k}
                    </th>`).join("")}
                <th style="padding:9px 10px; font-size:11px; font-weight:700; letter-spacing:.05em;
                           text-transform:uppercase; color:var(--text-faint);">
                    ROW_ID
                </th>
            </tr>
        </thead>`;
}

function buildGroupTbody(rows, dupeCol) {
    if (!rows.length) return "";
    const dataKeys = Object.keys(rows[0].data);

    return rows.map(r => {
        const cells = dataKeys.map(k => {
            const val = r.data[k] ?? "";
            const isDupeCol = (k === dupeCol);
            const style = isDupeCol
                ? "padding:8px 10px; background:rgba(245,158,11,.08); font-weight:600; color:var(--amber);"
                : "padding:8px 10px; color:var(--text-secondary);";
            return `<td style="${style}">${val}</td>`;
        }).join("");

        return `
            <tr data-row-id="${r.row_id}"
                style="border-bottom:1px solid var(--border); cursor:default; transition:background .15s;"
                onmouseover="this.style.background='var(--surface-2)'"
                onmouseout="this.style.background=''">
                <td style="padding:8px 10px;">
                    <input type="checkbox" class="row-check" data-row-id="${r.row_id}"
                        onchange="toggleRowSelection(${r.row_id}, this.checked)">
                </td>
                ${cells}
                <td style="padding:8px 10px; color:var(--text-faint); font-size:11px; font-family:monospace;">
                    ${r.row_id}
                </td>
            </tr>`;
    }).join("");
}

function buildGroupCard(group, dupeCol) {
    const previewRows = group.rows.slice(0, 80);
    const moreTag = group.rows.length > 80
        ? `<div style="padding:7px 12px; font-size:11px; color:var(--text-faint);
                       border-top:1px solid var(--border); text-align:center;">
               Showing first 80 of ${group.rows.length} rows
           </div>` : "";

    return `
        <div class="rel-drawer-card">
            <div class="rel-group-header" onclick="toggleDupeGroup(this)">
                <span class="rel-group-value">
                    ${group.value}
                </span>
                <span class="rel-group-count">${group.count} rows</span>
                <span class="rel-group-chevron">▶</span>
            </div>
            <div class="rel-group-table-wrap">
                <table class="rel-group-table">
                    ${buildGroupThead(group)}
                    <tbody>${buildGroupTbody(previewRows, dupeCol)}</tbody>
                </table>
                ${moreTag}
            </div>
        </div>`;
}


// ─── Render + lazy load ───────────────────────────────────────

function renderDuplicateGroups(groups, dupeCol) {
    const body = document.getElementById("dupeGroupsBody");

    body.innerHTML = `
        <div style="padding:12px 16px; font-size:12px; color:var(--text-faint);
                    border-bottom:1px solid var(--border); display:flex; align-items:center; gap:8px;">
            <span>⚡</span>
            <span>Duplicates in <strong style="color:var(--text);">${dupeCol}</strong></span>
            <span style="margin-left:auto;">${groups.length} group${groups.length !== 1 ? "s" : ""}</span>
        </div>`;

    const firstBatch = groups.slice(0, 50);

    requestAnimationFrame(() => {
        body.insertAdjacentHTML("beforeend", firstBatch.map(g => buildGroupCard(g, dupeCol)).join(""));

        if (groups.length > 50) {
            body.insertAdjacentHTML("beforeend", `
                <div id="loadMoreNote" style="padding:14px; text-align:center; font-size:12px; color:var(--text-faint);">
                    Loading remaining ${groups.length - 50} groups…
                </div>`);
            setTimeout(() => loadRemainingGroups(groups, 50, dupeCol), 300);
        }
    });
}

function loadRemainingGroups(groups, start, dupeCol) {
    const body = document.getElementById("dupeGroupsBody");
    const note = document.getElementById("loadMoreNote");
    if (note) note.remove();
    body.insertAdjacentHTML("beforeend", groups.slice(start).map(g => buildGroupCard(g, dupeCol)).join(""));
}


// ─── Toggle expand / collapse ─────────────────────────────────

function toggleDupeGroup(el) {

    const header = el.closest(".rel-group-header");
    if (!header) return;

    const card = header.closest(".rel-drawer-card");
    if (!card) return;

    card.classList.toggle("expanded");
}


// ─── Delete selected rows ─────────────────────────────────────

function deleteSelectedRows() {
    if (!selectedRowIds.size) { showStatus("No rows selected", "error"); return; }

    const count = selectedRowIds.size;
    const idsToDelete = Array.from(selectedRowIds);

    const confirmTitle = document.getElementById("confirmTitle");
    const confirmText = document.getElementById("confirmText");
    const confirmBtn = document.getElementById("confirmBtnAction");
    const overlay = document.getElementById("confirmOverlay");

    if (confirmTitle) confirmTitle.textContent = "Permanently Delete Rows";
    if (confirmText) confirmText.textContent =
        `This will permanently delete ${count} row(s) from the database. This cannot be undone.`;

    if (confirmBtn) {
        // Clone to remove any existing onclick listener
        const fresh = confirmBtn.cloneNode(true);
        confirmBtn.parentNode.replaceChild(fresh, confirmBtn);
        fresh.onclick = () => { overlay.classList.remove("open"); _executeDelete(idsToDelete); };
    }

    if (overlay) overlay.classList.add("open");
}

function _executeDelete(idsToDelete) {
    fetch(`${backend}/delete-rows/${fileId}`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ row_ids: idsToDelete })
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) { showStatus(data.error, "error"); return; }

            // Remove from drawer immediately
            idsToDelete.forEach(id => {
                document.querySelectorAll(`#dupeGroupsBody tr[data-row-id="${id}"]`).forEach(tr => tr.remove());
            });

            // Remove empty group cards
            document.querySelectorAll("#dupeGroupsBody .rel-drawer-card").forEach(card => {
                if (!card.querySelectorAll("tbody tr").length) card.remove();
            });

            // Remove from main table
            idsToDelete.forEach(id => {
                const mainTr = document.querySelector(`#dataTable tr[data-row-id="${id}"]`);
                if (mainTr) mainTr.remove();
            });

            selectedRowIds.clear();
            window.groupCache = {};     // invalidate cache after delete
            showStatus(`${data.deleted} row(s) permanently deleted`, "success");
            loadPage();
        })
        .catch(() => showStatus("Delete failed", "error"));
}