// ═══════════════════════════════════════════════════════════════
// upload.js — File upload handler
// Requires: auth.js (authHeaders, backend), index.html DOM elements
// ═══════════════════════════════════════════════════════════════

const MAX_FILE_SIZE = 50 * 1024 * 1024;             // 50 MB
const VALID_EXTENSIONS = [".xlsx", ".xls", ".csv", ".xlsb"];


// ─── Upload ──────────────────────────────────────────────────

function uploadFiles(files) {
    if (!files || files.length === 0) return;

    for (const file of files) {
        if (file.size > MAX_FILE_SIZE) {
            showBanner(`"${file.name}" is too large. Maximum size is 50 MB.`, "error");
            return;
        }
        const ext = file.name.toLowerCase().substring(file.name.lastIndexOf("."));
        if (!VALID_EXTENSIONS.includes(ext)) {
            showBanner(`"${file.name}" is not allowed. Only Excel and CSV files are accepted.`, "error");
            return;
        }
    }

    const category = window.currentCategory || "General";

    showUploadProgress(category, files.length);

    const uploadPromises = Array.from(files).map(f => {
        const formData = new FormData();
        formData.append("category", category);
        formData.append("file", f);

        return fetch(`${backend}/upload`, {
            method: "POST",
            headers: authHeaders(),
            body: formData
        }).then(async res => {
            let data = {};
            try { data = await res.json(); } catch (e) { }

            // FIX: handle 409 — file already exists, prompt user to overwrite
            if (res.status === 409 && data.exists) {
                const overwrite = confirm(
                    `A file named "${f.name}" already exists.\nOverwrite it?`
                );
                if (!overwrite) throw new Error("Upload cancelled.");
                const fd2 = new FormData();
                fd2.append("category", formData.get("category"));
                fd2.append("file", f);
                fd2.append("overwrite", "true");
                const r2 = await fetch(`${backend}/upload`, { method: "POST", headers: authHeaders(), body: fd2 });
                const d2 = await r2.json().catch(() => ({}));
                if (!r2.ok) throw new Error(d2.error || `HTTP ${r2.status}`);
                return d2;
            }

            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            if (data.error) throw new Error(data.error);
            return data;
        });
    });

    Promise.all(uploadPromises)
        .then(() => {
            showBanner(`✓ ${files.length} file${files.length > 1 ? "s" : ""} uploaded successfully`, "success");
            setTimeout(() => {
                if (typeof loadFilesTable === "function") loadFilesTable();
                if (typeof loadCategories === "function") loadCategories();
            }, 2000);
        })
        .catch(err => {
            console.error("[upload] Error:", err);

            if (err.message === "Failed to fetch") {
                showBanner("Checking upload status…", "info");
                setTimeout(() => {
                    if (typeof loadFilesTable === "function") loadFilesTable();
                    if (typeof loadCategories === "function") loadCategories();
                    hideUploadArea();
                }, 1500);
                return;
            }

            hideUploadArea();
            showBanner(`Upload failed: ${err.message}`, "error");
        });
}


// ─── Banner ──────────────────────────────────────────────────

function showBanner(message, type) {
    const colors = {
        success: { bg: "#f0fdf4", border: "#bbf7d0", text: "#16a34a" },
        error: { bg: "#fef2f2", border: "#fecaca", text: "#dc2626" },
        info: { bg: "#f0f9ff", border: "#bae6fd", text: "#0369a1" }
    };
    const c = colors[type] || colors.info;
    const container = document.getElementById("tableContainer");
    if (!container) return;

    container.innerHTML = `
        <div style="padding:18px 24px; text-align:center; font-size:14px; font-weight:600;
                    color:${c.text}; background:${c.bg}; border-top:2px solid ${c.border};">
            ${message}
        </div>`;
}

function hideUploadArea() {
    const container = document.getElementById("tableContainer");
    if (container) container.innerHTML = "";
}

function showUploadProgress(category, fileCount) {
    const container = document.getElementById("tableContainer");
    if (!container) return;
    const noun = fileCount === 1 ? "file" : "files";
    container.innerHTML = `
        <div style="padding:40px; text-align:center; color:#64748b; background:#f8fafc; border-top:1px solid #e2e8f0;">
            <div class="spinner" style="margin:0 auto 12px;"></div>
            <div style="font-weight:600; color:#334155;">
                Uploading ${fileCount} ${noun} to <span style="color:#2563eb;">${category}</span>
            </div>
            <div style="font-size:13px; margin-top:6px;">Please wait…</div>
        </div>`;
}

function resetUploadBoxStyle() {
    const box = document.getElementById("uploadBox");
    if (!box) return;
    box.style.border = "2px dashed #cbd5e1";
    box.style.background = "white";
}


// ─── Event listeners ─────────────────────────────────────────

window.addEventListener("DOMContentLoaded", () => {
    const uploadBox = document.getElementById("uploadBox");
    const fileInput = document.getElementById("fileInput");
    if (!uploadBox || !fileInput) return;

    uploadBox.addEventListener("click", () => fileInput.click());
    uploadBox.addEventListener("dragover", e => {
        e.preventDefault();
        uploadBox.style.border = "2px dashed #2563eb";
        uploadBox.style.background = "#f8fbff";
    });
    uploadBox.addEventListener("dragleave", () => resetUploadBoxStyle());
    uploadBox.addEventListener("drop", e => {
        e.preventDefault();
        resetUploadBoxStyle();
        uploadFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener("change", () => {
        const files = Array.from(fileInput.files);  // snapshot before reset
        fileInput.value = "";                        // allow same file to be re-uploaded
        if (files.length) uploadFiles(files);
    });
});