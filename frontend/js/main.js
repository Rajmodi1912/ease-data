// ═══════════════════════════════════════════════════════════════
// main.js — File browser & category logic
//
// Used by: index.html  (categoryList element)
//
// NOTE: dashboard.js is a DUPLICATE of this file and can be deleted.
//       Both had identical logic. main.js is the canonical version.
// ═══════════════════════════════════════════════════════════════

window.currentCategory = "All";
window.fileFrom = "";
window.fileTo = "";


// ─── Auth callback ───────────────────────────────────────────

function onAuthReady() {
    if (document.getElementById("categoryList") || document.getElementById("categoriesList")) {
        loadCategories();
    }
    if (document.getElementById("filesBody")) {
        loadFilesTable();
    }
}

window.addEventListener("DOMContentLoaded", () => {
    requireAuth("user");
});


// ═══════════════════════════════════════════════════════════════
// CATEGORIES
// ═══════════════════════════════════════════════════════════════

function loadCategories() {
    fetch(`${backend}/categories`, { headers: authHeaders() })
        .then(res => {
            if (res.status === 401) { authClear(); window.location.href = "login.html"; return null; }
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
        })
        .then(data => {
            if (!data) return;

            let html = `<div class="category active" onclick="openCategory('All',this)">📁 All Files</div>`;
            data.sort().forEach(cat => {
                html += `<div class="category"
                             onclick="openCategory('${escapeAttr(cat)}',this)"
                             ondragover="onCategoryDragOver(event)"
                             ondragleave="onCategoryDragLeave(event)"
                             ondrop="onCategoryDrop(event, '${escapeAttr(cat)}')">
                             📂 ${escapeHtml(cat)}
                         </div>`;
            });

            const el = document.getElementById("categoryList") || document.getElementById("categoriesList");
            if (!el) { console.error("[loadCategories] No category list element in DOM."); return; }
            el.innerHTML = html;
        })
        .catch(err => {
            console.error("[loadCategories] Failed:", err);
            showNotification("Failed to load categories", "error");
        });
}

function createCategory() {
    const input = document.getElementById("newCategoryInput");
    const name = input.value.trim();
    if (!name) return;

    fetch(`${backend}/add-category`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ name })
    })
        .then(res => {
            if (res.status === 401) { authClear(); window.location.href = "login.html"; return null; }
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
        })
        .then(data => {
            if (!data) return;
            input.value = "";
            loadCategories();
            showNotification(`Category "${name}" created`, "success");
        })
        .catch(err => {
            console.error("[createCategory] Failed:", err);
            showNotification("Failed to create category", "error");
        });
}

function openCategory(cat, el) {
    window.currentCategory = cat;
    document.querySelectorAll(".category").forEach(c => c.classList.remove("active"));
    if (el) el.classList.add("active");

    const titleEl = document.getElementById("uploadTitle");
    if (titleEl) titleEl.textContent = `Uploading to: ${cat}`;

    loadFilesTable();
}


// ═══════════════════════════════════════════════════════════════
// FILE TABLE
// ═══════════════════════════════════════════════════════════════

function loadFilesTable() {
    const tbody = document.getElementById("filesBody");
    if (!tbody) return;

    tbody.innerHTML = `<tr><td colspan="5" class="empty-cell"><span class="spinner"></span> Loading files…</td></tr>`;

    const params = new URLSearchParams();
    if (window.currentCategory && window.currentCategory !== "All") params.set("category", window.currentCategory);
    if (window.fileFrom && window.fileTo) { params.set("from", window.fileFrom); params.set("to", window.fileTo); }

    const url = `${backend}/files` + (params.toString() ? `?${params}` : "");

    fetch(url, { headers: authHeaders() })
        .then(res => {
            if (res.status === 401) { authClear(); window.location.href = "login.html"; return null; }
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.json();
        })
        .then(data => { if (data) renderFilesTable(data); })
        .catch(err => {
            console.error("[loadFilesTable] Failed:", err);
            tbody.innerHTML = `<tr><td colspan="5" class="empty-cell" style="color:#ef4444;">Failed to load files. Check your connection.</td></tr>`;
        });
}

function renderFilesTable(files) {
    const tbody = document.getElementById("filesBody");
    if (!tbody) return;

    if (!files || files.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">No files found</td></tr>`;
        return;
    }

    tbody.innerHTML = files.map(file => `
        <tr draggable="true" ondragstart="onFileDragStart(event, '${escapeAttr(String(file.id))}', '${escapeAttr(file.category || '')}')">
            <td>${escapeHtml(file.filename)}</td>
            <td>${escapeHtml(file.category || "-")}</td>
            <td>${escapeHtml(file.uploaded || "-")}</td>
            <td><button class="view-btn"   onclick="viewFile('${escapeAttr(String(file.id))}')">👁 View</button></td>
            <td><button class="delete-btn" onclick="deleteFile('${escapeAttr(String(file.id))}', this)">🗑 Delete</button></td>
        </tr>
    `).join("");
}


// ─── Drag & Drop ─────────────────────────────────────────────

function onFileDragStart(e, id, currentCat) {
    e.dataTransfer.setData("fileId", id);
    e.dataTransfer.setData("currentCat", currentCat);
    e.target.classList.add("dragging");
}

function onCategoryDragOver(e) {
    e.preventDefault();
    e.currentTarget.classList.add("drag-hover");
}

function onCategoryDragLeave(e) {
    e.currentTarget.classList.remove("drag-hover");
}

function onCategoryDrop(e, newCat) {
    e.preventDefault();
    e.currentTarget.classList.remove("drag-hover");

    const fileId = e.dataTransfer.getData("fileId");
    const oldCat = e.dataTransfer.getData("currentCat");
    if (newCat === oldCat) return;

    fetch(`${backend}/update-file-category`, {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ file_id: fileId, category: newCat })
    })
        .then(r => r.json())
        .then(data => {
            if (data.error) showNotification(data.error, "error");
            else { showNotification(`Moved to "${newCat}"`, "success"); loadFilesTable(); }
        })
        .catch(err => {
            console.error("[onCategoryDrop] Failed:", err);
            showNotification("Failed to move file", "error");
        });
}

function viewFile(id) {
    window.location.assign(`viewer.html?id=${id}`);
}

let confirmCallback = null;

function showDeleteConfirm(msgHtml, callback) {
    const modal = document.getElementById("deleteConfirmModal");
    if (!modal) return callback(); // fallback
    document.getElementById("deleteConfirmMessage").innerHTML = msgHtml;
    confirmCallback = callback;

    // Attach event to the confirm button
    const btn = document.getElementById("deleteConfirmBtn");
    btn.onclick = () => {
        closeModal("deleteConfirmModal");
        if (confirmCallback) confirmCallback();
    };

    modal.classList.add("open");
}

function closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.remove("open");
}

function deleteFile(id, btn) {
    showDeleteConfirm(
        `Are you sure you want to permanently delete this file?`,
        () => {
            if (btn) {
                btn.innerText = "Deleting...";
                btn.disabled = true;
                btn.style.opacity = "0.7";
            }

            fetch(`${backend}/delete-file/${id}`, { method: "DELETE", headers: authHeaders() })
                .then(res => {
                    if (res.status === 401) { authClear(); window.location.href = "login.html"; return null; }
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    return res.json();
                })
                .then(data => {
                    if (!data) return;
                    showNotification("File deleted", "success");
                    loadFilesTable();
                })
                .catch(err => {
                    console.error("[deleteFile] Failed:", err);
                    showNotification("Delete failed. Please try again.", "error");
                    if (btn) {
                        btn.innerText = "🗑 Delete";
                        btn.disabled = false;
                        btn.style.opacity = "1";
                    }
                });
        }
    );
}


// ═══════════════════════════════════════════════════════════════
// DATE FILTER
// ═══════════════════════════════════════════════════════════════

function applyDateFilter() {
    window.fileFrom = document.getElementById("fromDate").value;
    window.fileTo = document.getElementById("toDate").value;
    loadFilesTable();
}

function clearDateFilter() {
    window.fileFrom = "";
    window.fileTo = "";
    document.getElementById("fromDate").value = "";
    document.getElementById("toDate").value = "";
    loadFilesTable();
}


// ═══════════════════════════════════════════════════════════════
// UTILS
// ═══════════════════════════════════════════════════════════════

function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = String(text ?? "");
    return div.innerHTML;
}

// Single-quotes must also be escaped for onclick/ondrop attribute strings.
function escapeAttr(text) {
    return String(text ?? "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

function showNotification(message, type = "info") {
    console.log(`[${type.toUpperCase()}] ${message}`);

    let toast = document.getElementById("mainToast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "mainToast";
        toast.style.cssText = `
            position:fixed; bottom:22px; left:50%; transform:translateX(-50%) translateY(100px);
            background:#1e293b; border:1px solid #3b82f6; color:white;
            padding:11px 22px; border-radius:12px; font-size:13.5px; font-weight:600;
            z-index:10001; box-shadow:0 20px 40px rgba(0,0,0,.4);
            transition:transform .4s cubic-bezier(.175,.885,.32,1.275);
            pointer-events:none; white-space:nowrap;
        `;
        document.body.appendChild(toast);
    }

    const colors = { success: "#10b981", error: "#ef4444", info: "#3b82f6" };
    toast.style.borderColor = colors[type] || colors.info;
    toast.innerText = message;
    toast.style.transform = "translateX(-50%) translateY(0)";

    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
        toast.style.transform = "translateX(-50%) translateY(100px)";
    }, 3200);
}