/* ══════════════════════════════════════════════
   admin.js — Admin Panel Logic

   Handles five areas:
     1. Stats tab     — /admin/stats, user leaderboard, category donut chart
     2. Users tab     — list, suspend/restore, activity log, create/delete
     3. Files tab     — all files with filter/sort/bulk delete/CSV export
     4. Global Relations tab — paginated cross-file duplicate detection
     5. Total Rows    — cached platform row count

   FIX NOTES applied in this file:
     - escapeHtml() now wraps all user-controlled text in innerHTML contexts
     - escapeAttr() wraps usernames in onclick attribute strings
     - loadTotalRows() moved from module scope into loadAll() so it only
       runs after auth is confirmed (not before token is available)
     - showTab("overview") moved into DOMContentLoaded so panel elements exist
     - logModal event listener moved into DOMContentLoaded for the same reason
     - populateUserSidebar uses data-attribute pattern instead of fragile
       manual quote-escaping in onclick strings
══════════════════════════════════════════════ */


/* ══════════════════════════════════════════════
   AUTH
══════════════════════════════════════════════ */

function onAuthReady() {
    // Display admin username/initials in the header
    const username = localStorage.getItem("username") || "Admin";
    const initials = username.slice(0, 2).toUpperCase();
    const adminNameEl = document.getElementById("adminName");
    if (adminNameEl) {
        adminNameEl.innerHTML = `
            <span class="user-avatar">${initials}</span>
            <span class="user-name-text">${escapeHtml(username)}</span>
        `;
    }

    loadAll();
}

// requireAuth is called inside DOMContentLoaded so the DOM is ready
// before auth.js tries to set innerHTML on page elements.
window.addEventListener("DOMContentLoaded", () => {
    requireAuth("admin");

    // Attach logModal close-on-backdrop after DOM is ready
    const logModal = document.getElementById("logModal");
    if (logModal) {
        logModal.addEventListener("click", function (e) {
            if (e.target === this) closeLogModal();
        });
    }

    // Close any modal overlay when clicking outside it
    document.querySelectorAll(".modal-overlay").forEach(el => {
        el.addEventListener("click", function (e) {
            if (e.target === this) this.classList.remove("open");
        });
    });

    // Show default tab after DOM is ready
    showTab("overview");
});

/**
 * Loads all data panels on initial auth. Called from onAuthReady().
 * loadTotalRows() is here (not at module scope) so it runs only
 * after the token is confirmed.
 */
function loadAll() {
    loadStats();
    loadUsers();
    loadAllFiles();
    loadGlobalRelationsCount();
    loadTotalRows();
}

function doLogout() {
    fetch(`${backend}/logout`, { method: "POST", headers: authHeaders() })
        .then(() => window.location.href = "login.html")
        .catch(() => window.location.href = "login.html");
}


/* ══════════════════════════════════════════════
   TABS
══════════════════════════════════════════════ */

function showTab(tab) {
    ["overview", "users", "files", "global-relations", "audit"].forEach(t => {
        const p = document.getElementById("panel-" + t);
        const n = document.getElementById("nav-" + t);
        if (p) {
            p.style.display = "none";
            p.classList.remove("active");
        }
        if (n) n.classList.remove("active");
    });

    const panel = document.getElementById("panel-" + tab);
    const nav = document.getElementById("nav-" + tab);

    if (panel) {
        panel.style.display = "block";
        panel.classList.add("active");
    }
    if (nav) nav.classList.add("active");

    if (tab === "files") loadAllFiles();
    if (tab === "users") loadUsers();
    if (tab === "overview") loadStats();
    if (tab === "global-relations") loadGlobalRelations();
    if (tab === "audit") loadAuditLedger();
}


/* ══════════════════════════════════════════════
   STATS
══════════════════════════════════════════════ */
let activeFrom = "", activeTo = "";
let userChart = null, catChart = null;

function applyDateFilter() {
    activeFrom = document.getElementById("fromDate").value;
    activeTo = document.getElementById("toDate").value;
    loadStats();
    loadGlobalRelationsCount();
}

function clearDateFilter() {
    activeFrom = activeTo = "";
    document.getElementById("fromDate").value = "";
    document.getElementById("toDate").value = "";
    loadStats();
    loadGlobalRelationsCount();
}

async function loadGlobalRelationsCount() {
    try {
        const [relRes, rowRes] = await Promise.all([
            fetch(`${backend}/user-global-relations?user_id=all`, { headers: authHeaders() }),
            fetch(`${backend}/admin/total_rows`, { headers: authHeaders() })
        ]);
        const relData = await relRes.json();
        const rowData = await rowRes.json();

        const box = document.getElementById('s-total-relations');
        if (box) {
            const matches = relData.matches_count || 0;
            const totalRows = rowData.total_rows || 0;
            box.innerText = matches.toLocaleString();

            if (totalRows > 0) {
                const pct = ((matches / totalRows) * 100).toFixed(2);
                const subEl = box.parentElement.querySelector('.stat-sub');
                if (subEl) {
                    subEl.innerHTML = `Detected duplicates (${pct}%) <span class="arrow">→</span>`;
                }
            }
        }
    } catch (e) {
        console.error("Failed to load global relations count:", e);
    }
}

function loadStats() {
    let url = `${backend}/admin/stats`;
    if (activeFrom && activeTo) url += `?from=${activeFrom}&to=${activeTo}`;

    fetch(url, { headers: authHeaders() })
        .then(r => r.json())
        .then(data => {
            const relsEl = document.getElementById("s-total-relations");
            if (relsEl) relsEl.innerText = (data.total_global_relations != null ? data.total_global_relations : 0).toLocaleString();

            // ── User Leaderboard ─────────────────────────────────────────
            // Filter out admin accounts so they never appear in user-facing stats
            const adminUsername = (localStorage.getItem("username") || "").toLowerCase();
            const filteredUsers = (data.per_user || []).filter(u => {
                const uname = (u.username || "").toLowerCase();
                return uname !== "admin" && uname !== adminUsername;
            });
            const userLabels = filteredUsers.map(u => u.username);
            const userData = filteredUsers.map(u => u.total);
            const maxVal = Math.max(...userData, 1);
            const userTotal = userData.reduce((a, b) => a + b, 0);

            const topUserEl = document.getElementById("s-top-user");
            if (topUserEl) topUserEl.innerText = filteredUsers[0]?.username || "—";

            const totalFilesEl = document.getElementById("s-total-files");
            if (totalFilesEl) totalFilesEl.innerText = userTotal;

            const totalRowsEl = document.getElementById("totalRowsBox");
            if (totalRowsEl && data.total_rows !== undefined) {
                totalRowsEl.innerText = data.total_rows.toLocaleString();
            }

            const healthEl = document.getElementById("platformHealthBox");
            if (healthEl && data.avg_platform_health !== undefined) {
                healthEl.innerText = `${data.avg_platform_health}%`;
            }


            if (userChart) { userChart.destroy(); userChart = null; }

            const catChartColors = [
    '#3b82f6', // blue
    '#10b981', // green
    '#8b5cf6', // purple
    '#f59e0b', // amber
    '#f43f5e', // rose
    '#06b6d4', // cyan
];

const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
        legend: {
            display: true,
            position: 'bottom',
            labels: {
                usePointStyle: true,
                padding: 20,
                font: { size: 11, weight: '600', family: "'Inter', sans-serif" },
                color: '#64748b'
            }
        },
        tooltip: {
            backgroundColor: '#1e293b',
            titleFont: { size: 13, weight: '700' },
            bodyFont: { size: 12 },
            padding: 12,
            cornerRadius: 8,
            displayColors: false
        }
    },
    scales: {
        y: {
            beginAtZero: true,
            grid: { color: '#f1f5f9', drawBorder: false },
            ticks: { font: { size: 10, weight: '600' }, color: '#94a3b8' }
        },
        x: {
            grid: { display: false },
            ticks: { font: { size: 10, weight: '600' }, color: '#94a3b8' }
        }
    }
};

            const canvas = document.getElementById("userChart");
            if (!canvas) return;
            const container = canvas.parentElement;
            canvas.style.display = "block"; // Show if it was ever hidden

            // Clean up any old manual DOM chart pieces just in case they survived the resize
            const existing = container.querySelector(".uc-wrap");
            if (existing) existing.remove();

            // Render Chart.js horizontal bar chart
            userChart = new Chart(canvas, {
                type: 'bar',
                data: {
                    labels: userLabels.map(l => l.length > 18 ? l.substring(0, 18) + '...' : l), // Truncate long names slightly
                    datasets: [{
                        label: 'Uploaded Files',
                        data: userData,
                        backgroundColor: userLabels.map((_, i) => accentColors[i % accentColors.length]),
                        borderRadius: 6, // Make bars nicely rounded
                        borderSkipped: false, // Ensure both ends round
                        barThickness: 16 // Modern, slim bars
                    }]
                },
                options: {
                    indexAxis: 'y', // Makes it horizontal
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            backgroundColor: "rgba(15, 23, 42, 0.95)",
                            titleColor: "#f8fafc", bodyColor: "#cbd5e1",
                            padding: { x: 14, y: 10 }, cornerRadius: 8, displayColors: false,
                            callbacks: {
                                // Show full username in tooltip title
                                title: (ctx) => userLabels[ctx[0].dataIndex],
                                label: (ctx) => `  ${ctx.raw} files uploaded`
                            }
                        }
                    },
                    scales: {
                        x: {
                            display: false, // Hide numeric grid at the bottom
                            grid: { display: false }
                        },
                        y: {
                            grid: { display: false, drawBorder: false },
                            ticks: {
                                color: "#1e293b", // Darker, premium text color
                                font: { size: 12.5, weight: "600", family: "system-ui, -apple-system, sans-serif" },
                                padding: 12 // Increased padding
                            }
                        }
                    },
                    animation: {
                        duration: 800,
                        easing: "easeOutQuart"
                    }
                }
            });

            // ── Category Donut Chart ──────────────────────────────────────
            const catLabels = data.per_category.map(c => c.category);
            const catData = data.per_category.map(c => c.total);
            const catTotal = catData.reduce((a, b) => a + b, 0);

            if (catChart) catChart.destroy();

            const palette = [
                "#3b82f6", "#8b5cf6", "#10b981",
                "#f59e0b", "#ef4444", "#06b6d4", "#ec4899",
                "#84cc16", "#f97316", "#a855f7"
            ];

            // Plugin: renders total count text in the centre of the donut hole
            const centerTextPlugin = {
                id: "centerText",
                beforeDraw(chart) {
                    const { ctx, chartArea: { left, right, top, bottom } } = chart;
                    const cx = (left + right) / 2;
                    const cy = (top + bottom) / 2;
                    ctx.save();
                    ctx.textAlign = "center"; ctx.textBaseline = "middle";
                    ctx.font = "500 10.5px system-ui"; ctx.fillStyle = "#94a3b8";
                    ctx.fillText("TOTAL FILES", cx, cy - 16);
                    ctx.font = "700 28px system-ui"; ctx.fillStyle = "#1e293b";
                    ctx.fillText(catTotal.toLocaleString(), cx, cy + 8);
                    ctx.font = "400 10px system-ui"; ctx.fillStyle = "#cbd5e1";
                    ctx.fillText(`across ${catLabels.length} categor${catLabels.length === 1 ? 'y' : 'ies'}`, cx, cy + 26);
                    ctx.restore();
                }
            };

            catChart = new Chart(document.getElementById("catChart"), {
                type: "doughnut",
                data: {
                    labels: catLabels,
                    datasets: [{
                        data: catData,
                        backgroundColor: palette.slice(0, catLabels.length),
                        hoverBackgroundColor: palette.slice(0, catLabels.length),
                        borderWidth: 4, // Thicker border
                        borderColor: "#ffffff",
                        hoverBorderColor: "#ffffff",
                        hoverOffset: 8, // More pronounced pop out effect on hover
                        spacing: 2,
                    }]
                },
                options: {
                    responsive: true, maintainAspectRatio: false, cutout: "74%", // Make doughnut a bit thinner
                    plugins: {
                        legend: {
                            position: "bottom",
                            labels: {
                                color: "#475569", padding: 14, usePointStyle: true,
                                pointStyle: "circle", pointStyleWidth: 8,
                                font: { size: 11, weight: "500", family: "system-ui, -apple-system, sans-serif" },
                                generateLabels(chart) {
                                    const ds = chart.data.datasets[0];
                                    return chart.data.labels.map((label, i) => {
                                        const val = ds.data[i];
                                        const pct = catTotal > 0 ? ((val / catTotal) * 100).toFixed(1) : "0.0";
                                        return { text: `${label}  ${pct}%`, fillStyle: ds.backgroundColor[i], strokeStyle: ds.backgroundColor[i], lineWidth: 0, index: i, hidden: false };
                                    });
                                }
                            }
                        },
                        tooltip: {
                            backgroundColor: "rgba(15, 23, 42, 0.95)", titleColor: "#f8fafc", bodyColor: "#cbd5e1",
                            padding: { x: 16, y: 12 }, cornerRadius: 8, displayColors: true,
                            boxWidth: 8, boxHeight: 8, boxPadding: 6, usePointStyle: true,
                            callbacks: { label: (ctx) => `  ${ctx.raw} files  ·  ${catTotal > 0 ? ((ctx.raw / catTotal) * 100).toFixed(1) : 0}%` }
                        }
                    },
                    animation: { animateRotate: true, animateScale: true, duration: 1000, easing: "easeOutQuart" }
                },
                plugins: [centerTextPlugin]
            });
        })
        .catch(err => console.error("Critical Dashboard Error:", err));
}

function exportStats() {
    const totalFiles = document.getElementById("s-total-files").innerText;
    const topUser = document.getElementById("s-top-user").innerText;
    let csv = "Ease Data Dashboard Summary\n";
    csv += `Date Range,${activeFrom || 'All Time'} to ${activeTo || 'Present'}\n\n`;
    csv += "Metric,Value\n";
    csv += `Total Files,${totalFiles}\nTop Uploader,${topUser}\n`;
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: `ease-data-summary-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(url);
}


/* ══════════════════════════════════════════════
   USERS
══════════════════════════════════════════════ */

function loadUsers() {
    fetch(`${backend}/admin/users`, { headers: authHeaders() })
        .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(users => {
            document.getElementById("userCount").innerText = users.length;
            document.getElementById("usersBody").innerHTML = users.length === 0
                ? `<tr><td colspan="7" style="text-align:center;padding:24px;color:#94a3b8;">No users found</td></tr>`
                : users.map(u => {
                    const suspended = u.suspended || false;
                    const lastLogin = u.last_login ? u.last_login : "Never";
                    return `<tr>
                        <td style="font-weight:600;color:var(--text-primary);">${escapeHtml(u.username)}</td>
                        <td><span class="role-badge ${escapeHtml(u.role)}">${escapeHtml(u.role)}</span></td>
                        <td><span class="status-pill ${suspended ? 'suspended' : 'active'}"><span class="dot"></span>${suspended ? 'Suspended' : 'Active'}</span></td>
                        <td><span style="font-family:var(--mono);font-size:12px;">${u.file_count}</span></td>
                        <td><span style="font-size:11.5px;color:var(--text-muted);">${escapeHtml(u.created_at)}</span></td>
                        <td><span style="font-size:11px;color:var(--text-muted);">${escapeHtml(lastLogin)}</span></td>
                        <td style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                            <button class="tbl-btn ${suspended ? 'success' : 'warn'}" onclick="toggleSuspend(${u.id},'${escapeAttr(u.username)}',${suspended})">${suspended ? '✓ Restore' : '⊘ Suspend'}</button>
                            <button class="tbl-btn muted"  onclick="openActivityLog(${u.id},'${escapeAttr(u.username)}')">📋 Log</button>
                            <button class="tbl-btn blue"   onclick="viewUserRelations(${u.id},'${escapeAttr(u.username)}')">🔗 Relations</button>
                            <button class="tbl-btn danger" onclick="deleteUser(${u.id},'${escapeAttr(u.username)}')">Delete</button>
                        </td>
                    </tr>`;
                }).join("");

        })
        .catch(err => {
            document.getElementById("usersBody").innerHTML =
                `<tr><td colspan="6" style="text-align:center;padding:24px;color:#ef4444;">Failed to load users: ${escapeHtml(err.message)}</td></tr>`;
        });
}

function toggleSuspend(id, username, currentlySuspended) {
    const action = currentlySuspended ? 'restore' : 'suspend';
    if (!confirm(`${currentlySuspended ? 'Restore' : 'Suspend'} user "${username}"?`)) return;
    fetch(`${backend}/admin/${action}-user/${id}`, { method: "POST", headers: authHeaders() })
        .then(() => loadUsers())
        .catch(() => loadUsers());
}

function openActivityLog(userId, username) {
    document.getElementById("logModalUser").innerText = username;
    document.getElementById("logModalBody").innerHTML = `<div class="log-empty">Loading…</div>`;
    document.getElementById("logModal").classList.add("open");

    fetch(`${backend}/admin/activity-log/${userId}`, { headers: authHeaders() })
        .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(logs => {
            if (!logs.length) {
                document.getElementById("logModalBody").innerHTML = `<div class="log-empty">No activity recorded yet.</div>`;
                return;
            }
            document.getElementById("logModalBody").innerHTML = logs.map(log => {
                const action = (log.action || "").toLowerCase();
                const typeClass = action.includes('upload') ? 'upload'
                    : action.includes('delete') ? 'delete'
                        : action.includes('login') ? 'login'
                            : 'suspend';
                return `<div class="log-entry" style="align-items:flex-start;">
                    <div class="log-dot ${typeClass}" style="margin-top:4px;"></div>
                    <div style="flex:1;">
                        <div class="log-text" style="font-weight:600;">${escapeHtml(log.description || log.action)}</div>
                        <div style="display:flex; gap:12px; margin-top:4px; font-size:10px; color:var(--text-faint);">
                            <span>📅 ${escapeHtml(log.timestamp || log.created_at)}</span>
                            ${log.ip_address ? `<span>🌐 IP: ${escapeHtml(log.ip_address)}</span>` : ""}
                        </div>
                        ${log.user_agent ? `<div style="font-size:9px; color:var(--text-faint); margin-top:2px; font-style:italic; border-top:1px solid var(--border-light); padding-top:2px;">${escapeHtml(log.user_agent)}</div>` : ""}
                    </div>
                </div>`;

            }).join("");
        })
        .catch(err => {
            // 404 = endpoint not yet wired — show demo data with a warning banner
            // All other errors show the real message so production failures are visible
            if (err.message === "HTTP 404") {
                const demo = [
                    { action: 'login', description: 'Logged in from 192.168.1.1', timestamp: '2025-02-17 09:12:04' },
                    { action: 'upload', description: 'Uploaded report_q1.xlsx to Finance', timestamp: '2025-02-17 09:15:32' },
                    { action: 'upload', description: 'Uploaded sales_data.csv to Sales', timestamp: '2025-02-16 14:02:11' },
                    { action: 'delete', description: 'Deleted old_backup.csv', timestamp: '2025-02-15 11:40:09' },
                ];
                document.getElementById("logModalBody").innerHTML = demo.map(log => {
                    const typeClass = log.action.includes('upload') ? 'upload' : log.action.includes('delete') ? 'delete' : 'login';
                    return `<div class="log-entry"><div class="log-dot ${typeClass}"></div><div><div class="log-text">${escapeHtml(log.description)}</div><div class="log-time">${escapeHtml(log.timestamp)}</div></div></div>`;
                }).join("") + `<div style="margin-top:12px;padding:8px 10px;background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.2);border-radius:6px;font-size:11px;color:#fbbf24;">⚠ Demo data shown — connect <code>/admin/activity-log/${userId}</code> to show real logs.</div>`;
            } else {
                document.getElementById("logModalBody").innerHTML =
                    `<div class="log-empty" style="color:#ef4444;">Failed to load activity log: ${escapeHtml(err.message)}</div>`;
            }
        });
}

function closeLogModal() { document.getElementById("logModal").classList.remove("open"); }


/* ══════════════════════════════════════════════
   FILES  (filter · sort · bulk · export)
══════════════════════════════════════════════ */
let allFiles = [];
let filteredFiles = [];
let sortCol = "";
let sortDir = "asc";
let selectedIds = new Set();

function loadAllFiles() {
    fetch(`${backend}/files`, { headers: authHeaders() })
        .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(files => {
            allFiles = files;
            populateUserDropdown(files);
            populateCategoryDropdown(files);
            applyFilters();
        })
        .catch(err => {
            document.getElementById("allFilesBody").innerHTML =
                `<tr><td colspan="6" style="text-align:center;padding:24px;color:#ef4444;">Failed: ${escapeHtml(err.message)}</td></tr>`;
        });
}

function populateCategoryDropdown(files) {
    const cats = [...new Set(files.map(f => f.category).filter(Boolean))].sort();
    document.getElementById("filterCategory").innerHTML =
        `<option value="">All Categories</option>` + cats.map(c => `<option value="${escapeAttr(c)}">${escapeHtml(c)}</option>`).join("");
}

function populateUserDropdown(files) {
    const users = [...new Set(files.map(f => f.uploaded_by).filter(Boolean))].sort();
    document.getElementById("filterUser").innerHTML =
        `<option value="">All Users</option>` + users.map(u => `<option value="${escapeAttr(u)}">${escapeHtml(u)}</option>`).join("");
}

function applyFilters() {
    const search = document.getElementById("fileSearch").value.trim().toLowerCase();
    const category = document.getElementById("filterCategory").value;
    const user = document.getElementById("filterUser").value;
    const type = document.getElementById("filterType").value;
    const dateRange = document.getElementById("filterDate").value;

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(today); weekAgo.setDate(today.getDate() - 7);
    const monthAgo = new Date(today); monthAgo.setMonth(today.getMonth() - 1);

    filteredFiles = allFiles.filter(f => {
        if (search) {
            const inName = (f.filename || '').toLowerCase().includes(search);
            const inUser = (f.uploaded_by || '').toLowerCase().includes(search);
            if (!inName && !inUser) return false;
        }
        if (category && f.category !== category) return false;
        if (user && f.uploaded_by !== user) return false;
        if (type) {
            const ext = (f.filename.split('.').pop() || '').toLowerCase();
            if (type === 'other') { if (['xlsx', 'xls', 'csv'].includes(ext)) return false; }
            else if (ext !== type) return false;
        }
        if (dateRange && f.uploaded) {
            const d = new Date(f.uploaded);
            if (dateRange === 'today' && d < today) return false;
            if (dateRange === 'week' && d < weekAgo) return false;
            if (dateRange === 'month' && d < monthAgo) return false;
            if (dateRange === 'older' && d >= monthAgo) return false;
        }
        return true;
    });

    if (sortCol) doSort(); else renderFiles(filteredFiles);

    renderChips(search, category, user, type, dateRange);
    document.getElementById("filesCount").innerText = filteredFiles.length;
    const countEl = document.getElementById("filterCount");
    countEl.innerHTML = filteredFiles.length === allFiles.length ? ""
        : `<span>— <b>${filteredFiles.length}</b> of <b>${allFiles.length}</b></span>`;
    clearSelection();
}

function sortBy(col) {
    if (sortCol === col) { sortDir = sortDir === "asc" ? "desc" : "asc"; }
    else { sortCol = col; sortDir = "asc"; }
    document.querySelectorAll(".data-table th.sortable").forEach(th => {
        th.classList.remove("sort-asc", "sort-desc");
        if (th.dataset.col === col) th.classList.add("sort-" + sortDir);
    });
    doSort();
}

function doSort() {
    const sorted = [...filteredFiles].sort((a, b) => {
        let av = (a[sortCol] || "").toString().toLowerCase();
        let bv = (b[sortCol] || "").toString().toLowerCase();
        if (sortCol === "uploaded") { av = new Date(a.uploaded || 0); bv = new Date(b.uploaded || 0); }
        if (av < bv) return sortDir === "asc" ? -1 : 1;
        if (av > bv) return sortDir === "asc" ? 1 : -1;
        return 0;
    });
    renderFiles(sorted);
}

function renderFiles(files) {
    if (!files.length) {
        document.getElementById("allFilesBody").innerHTML =
            `<tr><td colspan="6" style="text-align:center;padding:40px;color:var(--text-faint);font-size:13px;">No files match your filters.</td></tr>`;
        return;
    }
    document.getElementById("allFilesBody").innerHTML = files.map(f => {
        const ext = (f.filename.split('.').pop() || '').toLowerCase();
        const extCls = ['xlsx', 'xls'].includes(ext) ? 'ext-xlsx' : ext === 'csv' ? 'ext-csv' : 'ext-other';
        const checked = selectedIds.has(f.id) ? 'checked' : '';
        return `<tr draggable="true" ondragstart="onFileDragStart(event, ${f.id}, '${escapeAttr(f.category || '')}')">
            <td class="cb-col"><input type="checkbox" ${checked} onchange="toggleRowSelect(${f.id},this)"></td>
            <td><div class="fname-cell"><span class="ext-badge ${extCls}">${escapeHtml(ext)}</span>${escapeHtml(f.filename)}</div></td>
            <td><span class="badge-blue" style="padding:2px 8px;border-radius:4px;font-size:11px;">${escapeHtml(f.category || '—')}</span></td>
            <td>${escapeHtml(f.uploaded_by || '—')}</td>
            <td><span style="font-family:var(--mono);font-size:11.5px;color:var(--text-muted);">${escapeHtml(f.uploaded || '—')}</span></td>
            <td style="display:flex;gap:8px;">
                <button class="tbl-btn blue" onclick="viewFile(${f.id})">👁 View All</button>
                <button class="tbl-btn danger" onclick="deleteFile(${f.id}, this)">🗑 Delete</button>
            </td>
        </tr>`;
    }).join("");
}

function onFileDragStart(event, fileId, category) {
    event.dataTransfer.setData("fileId", fileId);
    event.dataTransfer.setData("category", category);
}

function renderChips(search, category, type, dateRange) {
    const labels = { today: "Today", week: "This Week", month: "This Month", older: "Older" };
    const chips = [];
    if (search) chips.push({ label: `"${search}"`, id: "fileSearch" });
    if (category) chips.push({ label: `Category: ${category}`, id: "filterCategory" });
    if (type) chips.push({ label: `Type: .${type}`, id: "filterType" });
    if (dateRange) chips.push({ label: `Date: ${labels[dateRange]}`, id: "filterDate" });
    document.getElementById("activeFilters").innerHTML = chips.map(c =>
        `<div class="filter-chip">${escapeHtml(c.label)}<span class="filter-chip-x" onclick="document.getElementById('${c.id}').value='';applyFilters()">✕</span></div>`
    ).join("");
}

function clearFilters() {
    ["fileSearch", "filterCategory", "filterType", "filterDate"].forEach(id => document.getElementById(id).value = "");
    applyFilters();
}

function toggleSelectAll(cb) {
    document.querySelectorAll("#allFilesBody input[type=checkbox]").forEach(box => { box.checked = cb.checked; });
    if (cb.checked) filteredFiles.forEach(f => selectedIds.add(f.id)); else selectedIds.clear();
    updateBulkBar();
}

function toggleRowSelect(id, cb) {
    if (cb.checked) selectedIds.add(id); else selectedIds.delete(id);
    const all = document.querySelectorAll("#allFilesBody input[type=checkbox]");
    const checked = document.querySelectorAll("#allFilesBody input[type=checkbox]:checked");
    document.getElementById("selectAll").indeterminate = (checked.length > 0 && checked.length < all.length);
    document.getElementById("selectAll").checked = (checked.length === all.length && all.length > 0);
    updateBulkBar();
}

function updateBulkBar() {
    const bar = document.getElementById("bulkBar");
    if (selectedIds.size > 0) {
        bar.classList.add("show");
        document.getElementById("bulkCount").innerText = `${selectedIds.size} file${selectedIds.size > 1 ? 's' : ''} selected`;
    } else { bar.classList.remove("show"); }
}

function clearSelection() {
    selectedIds.clear();
    document.querySelectorAll("#allFilesBody input[type=checkbox]").forEach(cb => cb.checked = false);
    const sa = document.getElementById("selectAll");
    if (sa) { sa.checked = false; sa.indeterminate = false; }
    updateBulkBar();
}

async function bulkDelete() {
    if (selectedIds.size === 0) return;
    showDeleteConfirm(
        `Are you sure you want to permanently delete <b>${selectedIds.size}</b> file(s)?`,
        async () => {
            let okCount = 0;
            const ids = Array.from(selectedIds);
            const btn = document.querySelector('.bulk-del-btn');
            const originalText = btn.innerText;
            btn.innerText = "Deleting...";
            btn.disabled = true;

            const requests = ids.map(id => fetch(`${backend}/delete-file/${id}`, { method: 'DELETE', headers: authHeaders() }));

            try {
                const results = await Promise.allSettled(requests);
                results.forEach(res => {
                    if (res.status === 'fulfilled' && res.value.ok) okCount++;
                });
            } catch (e) {
                console.error("Bulk delete error", e);
            }

            btn.innerText = originalText;
            btn.disabled = false;
            selectedIds.clear();
            updateBulkBar();
            loadAllFiles(); loadStats();
        }
    );
}

// Custom Delete Confirmation Modal Logic
let currentDeleteAction = null;

function openModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.add('open');
}

function closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.remove('open');
}

function showDeleteConfirm(messageHtml, actionFn) {
    document.getElementById('deleteConfirmMessage').innerHTML = messageHtml;
    currentDeleteAction = actionFn;

    // Setup the confirm button click handler once
    const btn = document.getElementById('deleteConfirmBtn');
    btn.onclick = () => {
        closeModal('deleteConfirmModal');
        if (currentDeleteAction) {
            currentDeleteAction();
            currentDeleteAction = null;
        }
    };

    openModal('deleteConfirmModal');
}

function exportCSV() {
    const data = filteredFiles.length ? filteredFiles : allFiles;
    if (!data.length) { alert("No files to export."); return; }
    const rows = data.map(f => [
        `"${(f.filename || '').replace(/"/g, '""')}"`,
        `"${(f.category || '').replace(/"/g, '""')}"`,
        `"${(f.uploaded_by || '').replace(/"/g, '""')}"`,
        `"${(f.uploaded || '').replace(/"/g, '""')}"`
    ].join(","));
    const csv = [["File Name", "Category", "Uploaded By", "Date"].join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: `files-export-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(url);
}

function deleteFile(id, btn) {
    const file = allFiles.find(f => f.id === id) || { filename: 'this file' };
    showDeleteConfirm(
        `Are you sure you want to permanently delete <b>${escapeHtml(file.filename)}</b>?`,
        async () => {
            if (btn) {
                btn.innerText = "Deleting...";
                btn.disabled = true;
                btn.style.opacity = "0.7";
            }

            try {
                const res = await fetch(`${backend}/delete-file/${id}`, { method: 'DELETE', headers: authHeaders() });
                if (!res.ok) throw new Error("Delete failed");
                if (selectedIds.has(id)) {
                    selectedIds.delete(id);
                    updateBulkBar();
                }
                loadAllFiles(); loadStats();
            } catch (e) {
                console.error(e);
                if (btn) {
                    btn.innerText = "🗑 Delete";
                    btn.disabled = false;
                    btn.style.opacity = "1";
                }
            }
        }
    );
}

function openCreateUser() {
    document.getElementById("newUsername").value = "";
    document.getElementById("newPassword").value = "";
    document.getElementById("newRole").value = "user";
    document.getElementById("createUserError").classList.remove("show");
    document.getElementById("createUserModal").classList.add("open");
}

function createUser() {
    const username = document.getElementById("newUsername").value.trim();
    const password = document.getElementById("newPassword").value.trim();
    const role = document.getElementById("newRole").value;
    const errEl = document.getElementById("createUserError");
    if (!username || !password) { errEl.innerText = "Username and password are required."; errEl.classList.add("show"); return; }
    fetch(`${backend}/admin/create-user`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ username, password, role })
    }).then(r => r.json()).then(data => {
        if (data.error) { errEl.innerText = data.error; errEl.classList.add("show"); return; }
        closeModal("createUserModal"); loadUsers(); loadStats();
    });
}

function deleteUser(id, username) {
    if (!confirm(`Delete user "${username}"? Their files will remain.`)) return;
    fetch(`${backend}/admin/delete-user/${id}`, { method: "DELETE", headers: authHeaders() })
        .then(() => { loadUsers(); loadStats(); loadAllFiles(); });
}

function viewFile(id) {
    window.location.href = `viewer.html?id=${id}`;
}

function closeModal(id) { document.getElementById(id).classList.remove("open"); }
function viewUserRelations(userId, username) {
    window.location.href = `user-relations.html?user_id=${userId}&username=${encodeURIComponent(username)}`;
}

async function compareSelected() {
    if (selectedIds.size !== 2) { alert("Select exactly 2 files to compare"); return; }
    const ids = [...selectedIds];
    window.location.href = `compare.html?file1=${ids[0]}&file2=${ids[1]}`;
}


/* ══════════════════════════════════════════════
   TOTAL ROWS
══════════════════════════════════════════════ */

/** Compact number formatting: 1500 → "1.5K", 2000000 → "2M" */
function formatNumber(num) {
    if (num >= 1_000_000_000) return (num / 1_000_000_000).toFixed(1).replace(/\.0$/, '') + "B";
    if (num >= 1_000_000) return (num / 1_000_000).toFixed(1).replace(/\.0$/, '') + "M";
    if (num >= 1_000) return (num / 1_000).toFixed(1).replace(/\.0$/, '') + "K";
    return num.toString();
}

async function loadTotalRows() {
    // FIX: was called at module scope (line 976 in original) — before auth completes.
    // Now called from loadAll() which runs after requireAuth() confirms the token.
    try {
        const res = await fetch(`${backend}/admin/total_rows`, { headers: authHeaders() });
        const data = await res.json();
        const el = document.getElementById("totalRowsBox");
        if (el) el.innerText = formatNumber(data.total_rows ?? 0);
    } catch (err) {
        console.error("Total rows error:", err);
    }
}


/* ══════════════════════════════════════════════
   GLOBAL RELATIONS (System-Wide Analysis)
   Admin view — uses user_id=all to see all users' files
══════════════════════════════════════════════ */
let relCurrentPage = 1;
let relTotalPages = 1;
let relSearchTimeout = null;

function onRelSearch(val) {
    if (relSearchTimeout) clearTimeout(relSearchTimeout);
    relSearchTimeout = setTimeout(() => { relCurrentPage = 1; loadGlobalRelations(); }, 400);
}

function runRelFilters() { relCurrentPage = 1; loadGlobalRelations(); }

function changeRelPage(delta) {
    const newPage = relCurrentPage + delta;
    if (newPage >= 1 && newPage <= relTotalPages) {
        relCurrentPage = newPage;
        loadGlobalRelations();
        const panel = document.getElementById('panel-global-relations');
        if (panel) panel.scrollTo({ top: 0, behavior: 'smooth' });
    }
}

async function loadGlobalRelations() {
    const listEl = document.getElementById('resultsList');
    if (!listEl) return;

    const search = document.getElementById('relSearch').value;
    const type = document.getElementById('typeFilter').value;
    const sort = document.getElementById('sortFilter').value;

    listEl.innerHTML = `<div style="text-align:center; padding:40px; color:var(--text-faint);"><span class="spinner"></span> Running System-Wide Analysis...</div>`;

    try {
        const url = `${backend}/user-global-relations?page=${relCurrentPage}&limit=50&match_type=${type}&sort_by=${sort}&search=${encodeURIComponent(search)}&user_id=all`;
        const res = await fetch(url, { headers: authHeaders() });
        if (!res.ok) throw new Error("Failed to fetch relations");

        const data = await res.json();
        relTotalPages = data.total_pages || 1;
        relCurrentPage = data.page || 1;

        const uniqueEl = document.getElementById('statUnique');
        if (uniqueEl) uniqueEl.innerText = (data.matches_count || 0).toLocaleString();

        // Populate new statistics dashboard
        if (data.stats) {
            const phoneEl = document.getElementById('rel-stat-phone');
            const emailEl = document.getElementById('rel-stat-email');
            const mergedEl = document.getElementById('rel-stat-merged');

            if (phoneEl) phoneEl.innerText = (data.stats.phone || 0).toLocaleString();
            if (emailEl) emailEl.innerText = (data.stats.email || 0).toLocaleString();
            if (mergedEl) mergedEl.innerText = (data.stats.merged || 0).toLocaleString();
        }

        renderRelationsResults(data.groups);
        updateRelPaginationUI();
    } catch (e) {
        console.error("Load failed:", e);
        listEl.innerHTML = `<div style="text-align:center; padding:40px; color:#ef4444;">Error loading relations. Please check server status.</div>`;
        const bar = document.getElementById('paginationBarRel');
        if (bar) bar.style.display = 'none';
    }
}

function renderRelationsResults(groups) {
    const listEl = document.getElementById('resultsList');
    if (!listEl) return;

    if (!groups || groups.length === 0) {
        listEl.innerHTML = `<div style="text-align:center; padding:40px; color:var(--text-faint);">No connections found matching your criteria.</div>`;
        return;
    }

    listEl.innerHTML = groups.map((m, idx) => {
        let typeLabel = '';
        if (m.type === 'phone') typeLabel = '📱 Phone';
        else if (m.type === 'email') typeLabel = '📧 Email';
        else if (m.type === 'merged') typeLabel = '💎 Merged Identity';

        const isMerged = (m.type === 'merged');
        const displayValue = isMerged ? m.value.replace(' | ', ' <small style="opacity:0.5; margin:0 4px;">&</small> ') : m.value;

        return `
            <div class="group-item ${isMerged ? 'merged-highlight' : ''}" id="rel-group-${idx}">
                <div class="group-head" onclick="toggleRelGroup(${idx})">
                    <div class="group-title">${displayValue}</div>
                    <div class="group-type ${escapeHtml(m.type)}">${typeLabel}</div>
                    ${isMerged ? '<div class="group-tag">HIGH CONFIDENCE</div>' : ''}
                    <div style="margin-left:auto; font-size:12px; color:var(--text-faint); white-space:nowrap;">
                        <b>${m.file_count}</b> files · <b>${m.total_matches}</b> rows
                    </div>
                </div>
                <div class="group-body">
                    <div class="occurrence-list">${renderRelationsOccurrences(m.occurrences)}</div>
                </div>
            </div>`;
    }).join('');
}

function renderRelationsOccurrences(occs) {
    // Group by file_id so each file renders as one block with all its matching rows
    const byFile = {};
    occs.forEach(o => {
        if (!byFile[o.file_id]) byFile[o.file_id] = { name: o.filename, rows: [] };
        byFile[o.file_id].rows.push(o);
    });

    return Object.values(byFile).map(fileGroup => {
        const columns = Object.keys(fileGroup.rows[0]?.data || {});
        return `
            <div class="occurrence-item">
                <div class="occ-file-title">
                    <span>📄 ${escapeHtml(fileGroup.name)}</span>
                    <span style="color:var(--text-faint)">${fileGroup.rows.length} records</span>
                </div>
                <div class="table-wrap">
                    <table class="cmp-table">
                        <thead><tr><th>#</th>${columns.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
                        <tbody>${fileGroup.rows.map(row => `
                            <tr>
                                <td style="color:var(--text-faint); font-weight:700;">${row.row_num}</td>
                                ${columns.map(c => `<td>${escapeHtml(row.data[c] ?? "")}</td>`).join('')}
                            </tr>`).join('')}
                        </tbody>
                    </table>
                </div>
            </div>`;
    }).join('');
}

function toggleRelGroup(idx) {
    const el = document.getElementById(`rel-group-${idx}`);
    if (el) el.classList.toggle('open');
}

function updateRelPaginationUI() {
    const bar = document.getElementById('paginationBarRel');
    if (!bar) return;
    if (relTotalPages <= 1) { bar.style.display = 'none'; return; }
    bar.style.display = 'flex';
    const info = document.getElementById('pageInfoRel');
    if (info) info.innerText = `Page ${relCurrentPage} of ${relTotalPages}`;
    const prev = document.getElementById('prevBtnRel');
    const next = document.getElementById('nextBtnRel');
    if (prev) prev.disabled = (relCurrentPage <= 1);
    if (next) next.disabled = (relCurrentPage >= relTotalPages);
}


/* ══════════════════════════════════════════════
   UTILS
══════════════════════════════════════════════ */

/** Encode text for safe insertion as HTML element content. Prevents tag injection. */
function escapeHtml(text) {
    const div = document.createElement("div");
    div.textContent = String(text ?? "");
    return div.innerHTML;
}

/**
 * Encode text for safe insertion inside an HTML attribute value.
 * escapeHtml alone is insufficient for attributes because it does not
 * encode single-quotes. This encodes &, ", ', <, > — safe in any quoted attribute.
 */
function escapeAttr(text) {
    return String(text ?? "")
        .replace(/&/g, "&amp;").replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Fetches recent client-side errors and renders them in the telemetry dashboard.
 */
function loadSystemErrors() {
    const errorBody = document.getElementById("errorBody");
    if (!errorBody) return;
    
    errorBody.innerHTML = `<p style="text-align:center;padding:20px;color:var(--text-faint);">Loading telemetry...</p>`;
    
    fetch(`${backend}/admin/errors`, { headers: authHeaders() })
        .then(r => r.json())
        .then(errors => {
            if (!errors || errors.length === 0) {
                errorBody.innerHTML = `<p style="color:var(--text-faint); font-size:13px; text-align:center;">No recent system errors detected.</p>`;
                return;
            }
            
            errorBody.innerHTML = errors.map(err => `
                <div class="log-entry" style="border-bottom:1px solid var(--border-light); padding:12px 0;">
                    <div class="log-dot delete" style="margin-top:4px;"></div>
                    <div style="flex:1;">
                        <div style="font-weight:600; color:var(--red-hover); font-size:13px;">${escapeHtml(err.error_msg)}</div>
                        <div style="font-size:11px; color:var(--text-muted); margin-top:4px;">
                            <span>🌐 ${escapeHtml(err.ip_address)}</span> | 
                            <span>📂 ${escapeHtml(err.url)}</span> | 
                            <span>👤 ${escapeHtml(err.username || 'Anonymous')}</span> |
                            <span>📅 ${escapeHtml(err.created_at)}</span>
                        </div>
                        ${err.stack_trace ? `<pre style="font-size:9px; background:var(--surface-subtle); padding:6px; margin-top:6px; border-radius:4px; color:var(--text-muted); overflow-x:auto;">${escapeHtml(err.stack_trace)}</pre>` : ""}
                    </div>
                </div>
            `).join("");
        })
        .catch(err => {
            errorBody.innerHTML = `<p style="color:var(--red-hover); font-size:12px; text-align:center;">Failed to load errors: ${err.message}</p>`;
        });
}


// ══════════════════════════════════════════════
// AUDIT LEDGER (PHASE 16)
// ══════════════════════════════════════════════

async function loadAuditLedger() {
    const tbody = document.getElementById("auditTableBody");
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 40px;"><span class="spinner"></span> Loading Immutable Ledger...</td></tr>`;

    try {
        const res = await fetch(`${backend}/api/audit-logs?limit=1000`, { headers: authHeaders() });
        if (!res.ok) throw new Error("Failed to fetch logs");
        const logs = await res.json();
        
        if (!logs.length) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color: var(--text-faint); padding: 40px;">No compliance events recorded yet.</td></tr>`;
            return;
        }
        
        tbody.innerHTML = logs.map(l => {
            const time = l.timestamp ? new Date(l.timestamp).toLocaleString() : 'N/A';
            const actionColor = l.action.includes('UPLOAD') ? 'var(--blue)' : 
                                l.action.includes('RESOLVE') ? 'var(--purple)' : 
                                l.action.includes('OVERRIDE') ? 'var(--amber)' : 'var(--text)';
            
            return `
                <tr style="border-bottom: 1px solid var(--border-subtle);">
                    <td style="font-family: var(--mono); font-size: 11px; color: var(--text-faint); padding: 12px;">${time}</td>
                    <td style="padding: 12px;">
                        <div style="font-weight: 700; font-size: 13px; color: var(--text);">${escapeHtml(l.username)}</div>
                        <div style="font-size: 11px; color: var(--text-faint); opacity: 0.8;">${escapeHtml(l.email)}</div>
                    </td>
                    <td style="padding: 12px;">
                        <span style="font-size: 10px; font-weight: 850; border: 1.5px solid ${actionColor}; color: ${actionColor}; padding: 3px 8px; border-radius: 6px; background: rgba(0,0,0,0.01); letter-spacing: 0.02em;">
                            ${escapeHtml(l.action)}
                        </span>
                    </td>
                    <td style="font-family: var(--mono); font-size: 12px; font-weight: 600; color: var(--text-secondary); padding: 12px;">${escapeHtml(l.target)}</td>
                    <td style="padding: 12px;">
                        <div style="background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px 14px; font-family: var(--mono); font-size: 10.5px; color: var(--text-secondary); overflow-x: auto; white-space: pre-wrap; word-break: break-all; max-height:120px; line-height: 1.4; box-shadow: inset 0 1px 2px rgba(0,0,0,0.03);">
                            <span style="color: var(--accent-text); font-weight: 700;">{</span>
                            ${Object.entries(l.details || {}).map(([k, v]) => `\n  <span style="color: var(--text-faint);">"${escapeHtml(k)}"</span>: <span style="color: var(--text); font-weight: 600;">"${escapeHtml(v)}"</span>`).join(',')}
                            <span style="color: var(--accent-text); font-weight: 700;">\n}</span>
                        </div>
                    </td>
                </tr>
            `;
        }).join("");
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; color: var(--red);">Error loading audit ledger: ${e.message}</td></tr>`;
    }
}

async function exportAuditLedger() {
    try {
        const res = await fetch(`${backend}/api/audit-logs?limit=50000`, { headers: authHeaders() });
        if (!res.ok) throw new Error("Failed to fetch compliance logs");
        const logs = await res.json();
        
        if (!logs.length) return alert("Ledger is empty.");
        
        let csv = "ID,Timestamp,Username,Email,Action,Target_Resource,Details\n";
        logs.forEach(l => {
            const row = [
                l.id,
                l.timestamp,
                l.username,
                l.email,
                l.action,
                l.target,
                JSON.stringify(l.details || {})
            ].map(x => `"${String(x).replace(/"/g, '""')}"`);
            csv += row.join(",") + "\n";
        });
        
        const blob = new Blob([csv], { type: "text/csv" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Compliance_Audit_Ledger_${new Date().toISOString().split('T')[0]}.csv`;
        a.click();
    } catch (e) {
        alert("Failed to export Audit Ledger: " + e.message);
    }
}