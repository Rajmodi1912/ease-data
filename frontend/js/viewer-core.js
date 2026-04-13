// ═══════════════════════════════════════════════════════════════
// viewer-core.js — Viewer page core logic
// Load order: config.js → auth.js → state.js → viewer-core.js
//             → viewer-duplicates.js → viewer-relations.js
// ═══════════════════════════════════════════════════════════════

if (typeof stagedData === "undefined" || typeof currentPage === "undefined") {
    console.error("[viewer-core] state.js did not load before viewer-core.js. Check script load order.");
}

function getId() {
    fileId = new URL(window.location.href).searchParams.get("id");
}

getId();
requireAuth("user");

function onAuthReady() {
    loadPage();
    // Hide download button for non-admins
    if (authRole() !== "admin") {
        const btn = document.getElementById("downloadBtn");
        if (btn) btn.style.display = "none";
    }
}


// ─── Navigation ──────────────────────────────────────────────

function goBack() {
    if (stagedData) {
        openConfirm(
            "Unsaved Changes!",
            "You have unsaved deduplication results. Discard and go back?",
            () => navigateBack()
        );
        return;
    }
    navigateBack();
}

function navigateBack() {
    window.location.href = authRole() === "admin" ? "admin.html" : "index.html";
}


// ─── Data loading ─────────────────────────────────────────────

function loadPage() {
    if (stagedData) { renderStaged(); return; }
    showSpinner(true);

    let url = `${backend}/file-data/${fileId}?page=${currentPage}&per_page=${rowsPerPage}`;
    if (viewerSearchText) url += `&search=${encodeURIComponent(viewerSearchText)}`;

    fetch(url, { headers: authHeaders() })
        .then(r => r.json())
        .then(data => {
            showSpinner(false);
            if (data.error) {
                showStatus(data.error, "error");
                document.getElementById("tableContainer").innerHTML =
                    `<p style="padding:28px; color:var(--red); font-size:13px;">⚠ ${data.error}</p>`;
                return;
            }

            document.getElementById("fileTitle").innerText = data.filename || "File";
            document.getElementById("catBadge").innerText = data.category || "General";
            allColumns = data.columns;

            if (data.total) {
                const badge = document.getElementById("rowCountBadge");
                if (badge) {
                    badge.innerText = `${data.total.toLocaleString()} rows`;
                    badge.style.display = "inline-flex";
                }
            }

            renderTable(data);
            renderPagination(data.total);
            if (relOpen && selectedCols.size > 0) applyHighlights();
            checkNullRows();
        })
        .catch(() => {
            showSpinner(false);
            showStatus("Connection error. Is backend running?", "error");
            document.getElementById("tableContainer").innerHTML =
                `<p style="padding:28px; color:var(--red);">Failed to load. Is the backend running?</p>`;
        });
}


// ─── Table render ─────────────────────────────────────────────

function renderTable(data) {
    if (!data.rows || !data.rows.length) {
        document.getElementById("tableContainer").innerHTML =
            `<div style="padding:52px; text-align:center; color:var(--text-faint); font-size:13px;">No data found.</div>`;
        return;
    }

    const cols = data.columns, rows = data.rows;
    let html = `<div class="table-scroll"><table id="dataTable"><thead><tr>`;

    cols.forEach(c => {
        const display = (c.startsWith("Unnamed:") || !c.trim()) ? "[Add Name]" : c;
        html += `<th title="Click to rename '${c}'" onclick="promptRename('${c.replace(/'/g, "\\'")}')">
                    ${display}
                 </th>`;
    });

    html += `</tr></thead><tbody>`;
    rows.forEach((r, idx) => {
        html += `<tr data-row="${idx}">`;
        cols.forEach(c => {
            const val = String(r[c] ?? "");
            html += `<td data-col="${escapeAttr(c)}" data-val="${escapeAttr(val)}">${escapeHtml(val)}</td>`;
        });
        html += `</tr>`;
    });
    html += `</tbody></table></div>`;
    document.getElementById("tableContainer").innerHTML = html;
}

function renderStaged() {
    if (!stagedData) return;
    const start = (currentPage - 1) * rowsPerPage;
    const paged = stagedData.rows.slice(start, start + rowsPerPage);
    renderTable({ columns: stagedData.columns, rows: paged });
    renderPagination(stagedData.rows.length);
    document.getElementById("saveChangesBtn").classList.add("visible");
    document.getElementById("dontSaveBtn").classList.add("visible");
}


// ─── Column rename ────────────────────────────────────────────

function promptRename(col) {
    const overlay = document.getElementById("renameOverlay");
    const input = document.getElementById("renameInput");
    const btn = document.getElementById("renameBtnAction");
    const desc = document.getElementById("renameDesc");

    if (!col) { showStatus("Click a column header to rename it", "error"); return; }

    desc.innerText = `Renaming: "${col}"`;
    input.value = col;
    overlay.classList.add("open");
    setTimeout(() => input.focus(), 50);

    btn.onclick = () => {
        const newName = input.value.trim();
        if (!newName || newName === col) { overlay.classList.remove("open"); return; }
        overlay.classList.remove("open");

        fetch(`${backend}/rename-column`, {
            method: "POST",
            headers: authHeaders({ "Content-Type": "application/json" }),
            body: JSON.stringify({ file_id: fileId, old_name: col, new_name: newName })
        })
            .then(r => r.json())
            .then(data => {
                if (data.error) showStatus(data.error, "error");
                else { showStatus("Column renamed successfully!", "success"); loadPage(); }
            })
            .catch(() => showStatus("Rename failed", "error"));
    };
}


// ─── Deduplication ───────────────────────────────────────────
function deduplicate() {
    openConfirm(
        "Remove Duplicates?",
        "This will permanently remove duplicate rows.",
        () => {
            showSpinner(true);

            fetch(`${backend}/remove-duplicates/${fileId}`, {
                method: "POST",
                headers: authHeaders({ "Content-Type": "application/json" }),
                body: JSON.stringify({ row_ids: [] })
            })
                .then(r => r.json())
                .then(data => {
                    showSpinner(false);

                    if (data.error) {
                        showStatus(data.error, "error");
                        return;
                    }

                    showStatus("Duplicates removed successfully!", "success");
                    if (data.cleaned_file_id) {
                        window.location.href = `viewer.html?id=${data.cleaned_file_id}`;
                    }
                })
                .catch(() => {
                    showSpinner(false);
                    showStatus("Failed to remove duplicates", "error");
                });
        }
    );
}
function saveChanges() {
    if (!stagedData) return;
    showSpinner(true);

    fetch(`${backend}/save-rows`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ file_id: fileId, rows: stagedData.rows, columns: stagedData.columns })
    })
        .then(r => r.json())
        .then(data => {
            showSpinner(false);
            if (data.error) {
                showStatus("Save endpoint not available — backend must implement /save-rows.", "error");
                return;
            }
            const count = stagedData.removedCount;
            const msg = count > 0
                ? `Success: ${count} duplicate row${count !== 1 ? "s" : ""} deleted permanently.`
                : "Changes saved successfully.";
            showStatus(msg, "success");
            stagedData = null;
            document.getElementById("saveChangesBtn").classList.remove("visible");
            document.getElementById("dontSaveBtn").classList.remove("visible");
            loadPage();
        })
        .catch(() => { showSpinner(false); showStatus("Save failed. Check backend connection.", "error"); });
}

function discardChanges() {
    openConfirm(
        "Discard Changes?",
        "This will revert the file to its original state and lose all deduplication progress.",
        () => {
            stagedData = null;
            currentPage = 1;
            document.getElementById("saveChangesBtn").classList.remove("visible");
            document.getElementById("dontSaveBtn").classList.remove("visible");
            loadPage();
            showStatus("Changes discarded.", "success");
        }
    );
}


// ─── Download / export ────────────────────────────────────────

function downloadCleaned() {
    if (stagedData) { showStatus("Please save your changes before downloading.", "error"); return; }
    document.getElementById("exportOverlay").classList.add("open");
}

function exportFile(format) {
    document.getElementById("exportOverlay").classList.remove("open");
    showStatus(`Starting ${format.toUpperCase()} download…`, "success");

    fetch(`${backend}/export-file/${fileId}?format=${format}`, { headers: authHeaders() })
        .then(res => { if (!res.ok) throw new Error("Export failed"); return res.blob(); })
        .then(blob => {
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement("a");
            const ext = format === "excel" ? "xlsx" : "csv";
            const filename = document.getElementById("fileTitle").innerText.split(".")[0];
            a.href = url;
            a.download = `${filename}_cleaned.${ext}`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(url);
            showStatus("File downloaded successfully!", "success");
        })
        .catch(() => showStatus("Download failed. Please try again.", "error"));
}


// ─── Duplicate panel helpers ──────────────────────────────────

function loadDuplicateColumns() {
    if (!allColumns || !allColumns.length) return;
    const row = document.getElementById("colChipsRow");
    row.innerHTML = "";

    allColumns.forEach(col => {
        const chip = document.createElement("div");
        chip.className = "col-chip";
        chip.innerText = col;
        chip.onclick = () => {
            if (selectedCols.has(col)) { selectedCols.delete(col); chip.classList.remove("selected"); }
            else { selectedCols.add(col); chip.classList.add("selected"); }
        };
        row.appendChild(chip);
    });
}

function clearDupes() {
    selectedCols.clear();
    dupeValues = {};
    dupeCombos = [];
    document.querySelectorAll(".col-chip").forEach(c => c.classList.remove("selected"));
    clearHighlightStyles();
    const s = document.getElementById("relStat");
    if (s) { s.className = "rel-stat"; s.innerHTML = "Select columns to highlight duplicates"; }
}

function normalizePhone(val) {
    if (!val) return "";
    let v = String(val).replace(/[^\d]/g, "");
    if (v.length === 11 && v.startsWith("0")) v = v.substring(1);
    if (v.length === 12 && v.startsWith("91")) v = v.substring(2);
    if (v.length > 10) v = v.slice(-10);
    if (v.length < 7 || v === "0".repeat(v.length)) return "";
    return v;
}

function normalizeEmail(val) {
    if (!val) return "";
    const v = String(val).trim().toLowerCase();
    return v.includes("@") ? v : "";
}

function isEmailCol(col) {
    const keywords = ["email", "mail", "e-mail", "gmail", "outlook", "yahoo", "emailid", "email_id", "mailid",
        "mail_id", "user_email", "client_email", "customer_email", "primary_email", "secondary_email",
        "emailaddress", "email_address", "e_mail", "eml", "inbox", "workmail", "corpmail", "officeemail",
        "personalemail", "email1", "email2", "address_email", "e_address"];
    const c = String(col).toLowerCase().replace(/[\s_\-]/g, "");
    return keywords.some(kw => { const kn = kw.replace(/[\s_\-]/g, ""); return c.includes(kn) && (kn.length > 1 || c === kn); });
}

function isPhoneCol(col) {
    const keywords = ["phone", "mobile", "mob", "contact", "tel", "telephone", "whatsapp", "wa", "cell",
        "cellphone", "ph", "contactnumber", "phonenumber", "mobile_number", "mobileno", "phoneno", "landline",
        "cell_no", "cellno", "mobilephone", "user_phone", "client_phone", "customer_phone", "contactno",
        "phone_number", "tele", "phno", "phnumber", "mob_no", "mobilenumber", "mobnumber", "mobn", "cno",
        "cnum", "dial", "calling", "caller", "handset", "m_number", "p_number"];
    const c = String(col).toLowerCase().replace(/[\s_\-]/g, "");
    return keywords.some(kw => { const kn = kw.replace(/[\s_\-]/g, ""); return c.includes(kn) && (kn.length > 1 || c === kn); });
}

function setMode(mode) {
    relMode = mode;
    document.getElementById("btn-individual").classList.toggle("active", mode === "individual");
    document.getElementById("btn-combined").classList.toggle("active", mode === "combined");
    fetchDuplicateValues();
}

function closeDupeDrawer() {
    document.getElementById("dupeDrawer").classList.remove("open");
}

function clearHighlightStyles() {
    const dataTable = document.getElementById("dataTable");
    if (!dataTable) return;
    dataTable.querySelectorAll(".dupe-cell").forEach(c => c.classList.remove("dupe-cell"));
    dataTable.querySelectorAll(".dupe-row").forEach(r => r.classList.remove("dupe-row"));
}

function updateDupeStat() {
    const s = document.getElementById("relStat");
    if (!s) return;

    if (relMode === "combined" && selectedCols.size > 1) {
        const highlighted = document.querySelectorAll("#dataTable tr.dupe-row").length;
        const totalCombos = dupeCombos.length;
        s.className = (highlighted > 0 || totalCombos > 0) ? "rel-stat has-dupes" : "rel-stat";
        if (highlighted > 0)
            s.innerHTML = `<b>${highlighted}</b> rows highlighted on this page (${totalCombos} unique combos in file)`;
        else if (totalCombos > 0)
            s.innerHTML = `<b>${totalCombos}</b> duplicate combinations found in file (none on this page)`;
        else
            s.innerHTML = "No exact-match duplicates in selection";
    } else {
        const highlighted = document.querySelectorAll("#dataTable tr.dupe-row").length;
        let uniqueVals = 0;
        for (const col of selectedCols) { if (dupeValues[col]) uniqueVals += dupeValues[col].size; }
        s.className = (highlighted > 0 || uniqueVals > 0) ? "rel-stat has-dupes" : "rel-stat";
        if (highlighted > 0)
            s.innerHTML = `<b>${highlighted}</b> rows highlighted · <b>${uniqueVals}</b> duplicate sets found`;
        else if (uniqueVals > 0)
            s.innerHTML = `<b>${uniqueVals}</b> duplicate sets found in file (none on this page)`;
        else
            s.innerHTML = "No duplicates found (blanks excluded)";
    }
}

function clearHighlights() {
    clearHighlightStyles();
    loadPage();
}

// Relations drawer spinner helper (used by viewer-relations.js)
function showRelSpinner(on) {
    const sp = document.getElementById("relDrawerSpinner");
    const cnt = document.getElementById("relDrawerContent");
    if (sp) { sp.classList.toggle("active", on); sp.style.display = on ? "flex" : "none"; }
    if (cnt) cnt.style.display = on ? "none" : "flex";
}


// ─── Pagination ──────────────────────────────────────────────

function renderPagination(totalRows) {
    const totalPages = Math.ceil(totalRows / rowsPerPage);
    const container = document.getElementById("paginationContainer");
    if (!container) return;

    if (totalRows === 0 || totalPages <= 1) {
        container.innerHTML = "";
        container.style.display = "none";
        return;
    }

    container.style.display = "flex";

    // --- Stats ---
    const start = (currentPage - 1) * rowsPerPage + 1;
    const end = Math.min(currentPage * rowsPerPage, totalRows);
    const statsHtml = `<div class="pg-info">Showing <b>${start}-${end}</b> of <b>${totalRows.toLocaleString()}</b> entries</div>`;

    // --- Buttons ---
    let buttonsHtml = "";
    
    // First & Prev
    buttonsHtml += `<button class="pg-btn icon" onclick="goToPage(1)" ${currentPage === 1 ? "disabled" : ""} title="First Page">«</button>`;
    buttonsHtml += `<button class="pg-btn icon" onclick="prevPage()" ${currentPage === 1 ? "disabled" : ""} title="Previous">‹</button>`;

    // Smart Truncation Logic
    const range = 2; // Pages to show on each side of current
    let pages = [];
    
    for (let i = 1; i <= totalPages; i++) {
        if (i === 1 || i === totalPages || (i >= currentPage - range && i <= currentPage + range)) {
            pages.push(i);
        } else if (pages[pages.length - 1] !== "...") {
            pages.push("...");
        }
    }

    pages.forEach(p => {
        if (p === "...") {
            buttonsHtml += `<span class="pg-ellipsis">...</span>`;
        } else {
            buttonsHtml += `<button class="pg-btn ${p === currentPage ? "active" : ""}" onclick="goToPage(${p})">${p}</button>`;
        }
    });

    // Next & Last
    buttonsHtml += `<button class="pg-btn icon" onclick="nextPage(${totalPages})" ${currentPage === totalPages ? "disabled" : ""} title="Next">›</button>`;
    buttonsHtml += `<button class="pg-btn icon" onclick="goToPage(${totalPages})" ${currentPage === totalPages ? "disabled" : ""} title="Last Page">»</button>`;

    // --- Rows Per Page ---
    const perPageHtml = `
        <div class="pg-per-page">
            <span>Show</span>
            <select onchange="changePerPage(this.value)">
                ${[10, 25, 30, 50, 100].map(n => `<option value="${n}" ${n === rowsPerPage ? "selected" : ""}>${n}</option>`).join("")}
            </select>
        </div>
    `;

    container.innerHTML = `
        <div class="pagination-bar">
            ${statsHtml}
            <div class="pg-buttons">${buttonsHtml}</div>
            ${perPageHtml}
        </div>
    `;
}

function changePerPage(val) {
    rowsPerPage = parseInt(val);
    localStorage.setItem("ease-rows-per-page", rowsPerPage);
    currentPage = 1;
    loadPage();
}

function nextPage(t) { if (currentPage < t) { currentPage++; loadPage(); } }
function prevPage() { if (currentPage > 1) { currentPage--; loadPage(); } }
function goToPage(p) { currentPage = p; loadPage(); }
function jumpToPage(t) {
    const v = parseInt(document.getElementById("jumpInput").value);
    if (!v || v < 1 || v > t) { showStatus("Invalid page number", "error"); return; }
    currentPage = v; loadPage();
}


// ─── Modals ───────────────────────────────────────────────────

function openConfirm(title, text, onConfirm) {
    document.getElementById("confirmTitle").innerText = title;
    document.getElementById("confirmText").innerText = text;
    document.getElementById("confirmBtnAction").onclick = () => { closeConfirm(); onConfirm(); };
    document.getElementById("confirmOverlay").classList.add("open");
}

function closeConfirm() {
    document.getElementById("confirmOverlay").classList.remove("open");
}


// ─── Spinner ──────────────────────────────────────────────────

function showSpinner(on) {
    const el = document.getElementById("loadingSpinner");
    if (el) el.classList.toggle("active", on);
}


// ─── Toast / Status ─────────────────────────────────────────

function showStatus(msg, type = "success") {
    // Mapping internal types to showToast types
    const toastType = type === "error" ? "error" : (type === "success" ? "success" : "info");
    showToast(msg, toastType, "statusToast");
}


// ─── Null rows ────────────────────────────────────────────────

async function checkNullRows() {
    try {
        const res = await fetch(`${backend}/null-values/${fileId}`, { headers: authHeaders() });
        if (!res.ok) { console.warn("[viewer] Null check HTTP error:", res.status); return; }

        const data = await res.json();
        if (data.error) { console.warn("[viewer] Null check error:", data.error); return; }

        const badge = document.getElementById("nullBadge");
        if (!badge) return;

        if (data.full_null_count && data.full_null_count > 0) {
            badge.style.display = "inline-flex";
            badge.innerHTML = `🔴 ${data.full_null_count} Null Rows`;
            badge.dataset.count = data.full_null_count;
        } else {
            badge.style.display = "none";
            badge.dataset.count = "0";
        }
    } catch (e) {
        console.warn("[viewer] Null check failed:", e.message);
    }
}

function removeNullRows() {
    showSpinner(true);
    // Always re-fetch count rather than relying on badge.dataset.count
    // which may be stale or unset if checkNullRows() hasn't resolved yet.
    fetch(`${backend}/null-values/${fileId}`, { headers: authHeaders() })
        .then(r => { if (!r.ok) throw new Error(`Server returned ${r.status}`); return r.json(); })
        .then(data => {
            showSpinner(false);
            if (data.error) { showStatus(data.error, "error"); return; }
            const count = data.null_row_count || 0;
            if (count === 0) { showStatus("No fully empty rows found in this file", "success"); return; }
            openConfirm(
                "Remove Null Rows?",
                `${count} rows containing empty values detected. Remove permanently?`,
                confirmRemoveNull
            );
        })
        .catch(err => { showSpinner(false); showStatus("Failed to check null rows: " + err.message, "error"); });
}

async function confirmRemoveNull() {
    showSpinner(true);
    try {
        const res = await fetch(`${backend}/remove-null/${fileId}`, {
            method: "DELETE",
            headers: authHeaders()
        });
        if (!res.ok) throw new Error(`Server returned ${res.status}`);
        const data = await res.json();
        showSpinner(false);
        if (data.error) { showStatus(data.error, "error"); return; }
        showStatus(data.message || "Null rows removed successfully", "success");
        loadPage();
    } catch (e) {
        showSpinner(false);
        showStatus("Failed to remove null rows: " + e.message, "error");
    }
}


// ─── Viewer search & duplicate manager ───────────────────────

function handleViewerSearch(e) {
    if (e.key === "Enter") {
        viewerSearchText = e.target.value.trim();
        currentPage = 1;
        loadPage();
    }
}

function openDuplicateManager() {
    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) { alert("File id missing"); return; }
    window.open(`duplicate-manager.html?id=${id}`, "_blank");
}