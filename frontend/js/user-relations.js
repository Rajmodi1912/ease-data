// Pagination & Filter State
let currentPage = 1;
let totalPages = 1;
let searchTimeout = null;

function onAuthReady() {
    const role = localStorage.getItem("role");
    const username = localStorage.getItem("username") || "User";
    const initials = username.slice(0, 2).toUpperCase();

    // Header UI
    const headerUserEl = document.getElementById("headerUserName");
    if (headerUserEl) {
        headerUserEl.innerHTML = `
            <span class="user-avatar">${initials}</span>
            <span class="user-name-text">${escapeHtml(username)}</span>
        `;
    }

    const badgeEl = document.getElementById("headerRoleBadge");
    if (badgeEl) {
        if (role === 'admin') {
            badgeEl.innerHTML = '<span class="admin-badge">ADMIN</span>';
        } else {
            badgeEl.innerHTML = '<span class="user-badge">BASIC</span>';
        }
    }

    // Role-based Sidebar
    if (role === 'admin') {
        const adminSec = document.getElementById("adminSections");
        if (adminSec) adminSec.style.display = 'block';
    }

    loadGlobalRelations();
}

window.addEventListener("DOMContentLoaded", () => {
    // Hide pagination bar immediately to prevent flash before first load
    const bar = document.getElementById('paginationBar');
    if (bar) bar.style.display = 'none';
    requireAuth("user");
});

function onSearch() {
    if (searchTimeout) clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
        currentPage = 1;
        loadGlobalRelations();
    }, 400);
}

function runFilters() {
    currentPage = 1;
    loadGlobalRelations();
}

function changePage(delta) {
    const newPage = currentPage + delta;
    if (newPage >= 1 && newPage <= totalPages) {
        currentPage = newPage;
        loadGlobalRelations();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
}

async function loadGlobalRelations() {
    const listEl = document.getElementById('resultsList');
    const params = new URLSearchParams(window.location.search);
    const targetUserId = params.get('user_id');
    const targetUsername = params.get('username');

    // UI Updates based on context
    if (targetUsername) {
        const titleEl = document.querySelector('.page-title');
        if (titleEl) titleEl.textContent = `Global Relations: ${targetUsername}`;
    } else if (targetUserId === 'all') {
        const titleEl = document.querySelector('.page-title');
        const subEl = document.querySelector('.page-sub');
        if (titleEl) titleEl.textContent = `Platform Global Relations`;
        if (subEl) subEl.textContent = `Detecting duplicates across all users and files`;
    }

    const search = document.getElementById('relSearch').value;
    const type = document.getElementById('typeFilter').value;
    const sort = document.getElementById('sortFilter').value;

    listEl.innerHTML = `
        <div style="text-align:center; padding:40px; color:var(--text-faint);">
            <span class="spinner"></span> Analyzing your library...
        </div>`;

    try {
        let url = `${backend}/user-global-relations?page=${currentPage}&limit=50&match_type=${type}&sort_by=${sort}&search=${encodeURIComponent(search)}`;
        if (targetUserId) url += `&user_id=${targetUserId}`;

        const res = await fetch(url, { headers: authHeaders() });
        if (!res.ok) throw new Error("Failed to fetch relations");

        const data = await res.json();

        // Pagination state
        totalPages = data.total_pages || 1;
        currentPage = data.page || 1;

        // Populate Stats
        if (data.stats) {
            document.getElementById('statPhone').innerText = data.stats.phone.toLocaleString();
            document.getElementById('statEmail').innerText = data.stats.email.toLocaleString();
            document.getElementById('statMerged').innerText = data.stats.merged.toLocaleString();
        } else {
            // Fallback for direct count if stats missing
            const total = data.matches_count || 0;
            document.getElementById('statPhone').innerText = total.toLocaleString();
            document.getElementById('statEmail').innerText = "—";
            document.getElementById('statMerged').innerText = "—";
        }

        renderResults(data.groups);
        updatePaginationUI();

        if (targetUserId) {
            const backBtn = document.querySelector('.btn-back');
            if (backBtn) {
                backBtn.onclick = () => window.location.href = 'admin.html';
            }
        }

    } catch (e) {
        console.error("Load failed:", e);
        listEl.innerHTML =
            `<div style="text-align:center; padding:40px; color:#ef4444;">
                Error loading relations. Please try again later.
             </div>`;
        document.getElementById('paginationBar').style.display = 'none';
    }
}

function renderResults(groups) {
    const listEl = document.getElementById('resultsList');
    if (!listEl) return;

    if (!groups || groups.length === 0) {
        listEl.innerHTML =
            `<div style="text-align:center; padding:40px; color:var(--text-faint);">
                No connections found matching your criteria.
             </div>`;
        return;
    }

    listEl.innerHTML = groups.map((m, idx) => {
        let typeLabel = '';
        if (m.type === 'phone') typeLabel = '📱 Phone';
        else if (m.type === 'email') typeLabel = '📧 Email';
        else if (m.type === 'merged') typeLabel = '💎 Merged Identity';

        const isMerged = (m.type === 'merged');
        const safeValue = escapeHtml(m.value);
        const displayValue = isMerged
            ? safeValue.replace(' | ', ' <small style="opacity:0.5; margin:0 4px;">&amp;</small> ')
            : safeValue;
        const OCCURRENCE_CAP = 100; // Matches backend
        const isCapped = (m.occurrences || []).length >= OCCURRENCE_CAP;

        return `
            <div class="group-item ${isMerged ? 'merged-highlight' : ''}" id="group-${idx}">
                <div class="group-head" onclick="toggleGroup(${idx})">
                    <div class="group-title">${displayValue}</div>
                    <div class="group-type ${escapeHtml(m.type)}">${typeLabel}</div>
                    ${isMerged ? '<div class="group-tag">HIGH CONFIDENCE</div>' : ''}
                    <div style="margin-left:auto; font-size:12px; color:var(--text-faint); white-space:nowrap;">
                        <b>${m.file_count}</b> files · <b>${m.total_matches}${isCapped ? "+" : ""}</b> rows
                    </div>
                </div>

                <div class="group-body">
                    ${isCapped ? `
                        <div style="background:#fff7ed; border:1px solid #ffedd5; color:#9a3412; padding:10px 14px; border-radius:8px; margin-bottom:12px; font-size:12px; display:flex; align-items:center; gap:8px;">
                            <span>⚠️</span>
                            <span>Only the first <b>${OCCURRENCE_CAP}</b> occurrences across all files are shown for performance.</span>
                        </div>
                    ` : ''}
                    <div class="occurrence-list">
                        ${renderOccurrences(m.occurrences)}
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function renderOccurrences(occs) {
    const byFile = {};
    occs.forEach(o => {
        if (!byFile[o.file_id]) {
            byFile[o.file_id] = { name: o.filename, rows: [] };
        }
        byFile[o.file_id].rows.push(o);
    });

    return Object.values(byFile).map(fileGroup => {
        const firstRowData = fileGroup.rows[0]?.data || {};
        const columns = Object.keys(firstRowData);

        return `
            <div class="occurrence-item">
                <div class="occ-file-title">
                    <span>📄 ${escapeHtml(fileGroup.name)}</span>
                    <span style="color:var(--text-faint)">
                        ${fileGroup.rows.length} records
                    </span>
                </div>

                <div class="table-wrap">
                    <table class="cmp-table">
                        <thead>
                            <tr>
                                <th>#</th>
                                ${columns.map(c => `<th>${escapeHtml(c)}</th>`).join('')}
                            </tr>
                        </thead>

                        <tbody>
                            ${fileGroup.rows.map(row => `
                                <tr>
                                    <td style="color:var(--text-faint); font-weight:700;">
                                        ${row.row_num}
                                    </td>
                                    ${columns.map(c =>
            `<td>${escapeHtml(row.data[c] ?? "")}</td>`
        ).join('')}
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    }).join('');
}

window.toggleGroup = function (idx) {
    const el = document.getElementById(`group-${idx}`);
    if (!el) return;

    el.classList.toggle('open');
};
function updatePaginationUI() {
    const bar = document.getElementById('paginationBar');

    if (totalPages <= 1) {
        bar.style.display = 'none';
        return;
    }

    bar.style.display = 'flex';
    document.getElementById('pageInfo').innerText =
        `Page ${currentPage} of ${totalPages}`;

    document.getElementById('prevBtn').disabled = (currentPage <= 1);
    document.getElementById('nextBtn').disabled = (currentPage >= totalPages);
}

function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = String(text ?? "");
    return div.innerHTML;
}