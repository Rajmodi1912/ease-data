// ═══════════════════════════════════════════════════════════════
// compare.js — File Comparison Logic
//
// Allows admin to pick two files and run /compare-relations,
// then renders matched rows side-by-side with filter/sort/search.
//
// FIX NOTES applied in this file:
//   - requireAuth("admin") moved inside DOMContentLoaded so it's
//     consistent with all other pages and safe if script order changes.
//   - showToast() replaced — it previously fell back to alert() which
//     blocks the JS thread and is poor UX. Now uses a toast element
//     matching the pattern in main.js/dashboard.js.
// ═══════════════════════════════════════════════════════════════

let allFiles = [];
let selectedFiles = { 1: null, 2: null };
let currentTargetSlot = null;
let comparisonData = null;
let activeFilter = 'all';
let sortCriterion = 'most';
let searchTerm = '';
let smartColumnsEnabled = true;

function toggleSmartColumns() {
    smartColumnsEnabled = !smartColumnsEnabled;
    const btn = document.getElementById("btnSmartCols");
    if (btn) btn.innerHTML = smartColumnsEnabled ? "✨ Smart View: ON" : "👁️ Full Raw Data: ON";
    updateTabContent();
}



// ─── Auth ────────────────────────────────────────────────────

// FIX: was previously called at module scope — now inside DOMContentLoaded
// to match the pattern every other page uses and ensure the DOM is ready.
window.addEventListener("DOMContentLoaded", () => {
    requireAuth("admin");
});

async function onAuthReady() {
    // Populate header admin name
    const username = localStorage.getItem("username") || "Admin";
    const initials = username.slice(0, 2).toUpperCase();
    const adminNameEl = document.getElementById("adminName");
    if (adminNameEl) {
        adminNameEl.innerHTML = `
            <span class="user-avatar">${initials}</span>
            <span class="user-name-text">${escapeHtml(username)}</span>
        `;
    }

    await loadFileList();
    checkUrlParams();
}


// ─── File List ───────────────────────────────────────────────

async function loadFileList() {
    try {
        const res = await fetch(`${backend}/files`, { headers: authHeaders() });
        if (!res.ok) throw new Error("Failed to load files");
        allFiles = await res.json();
    } catch (err) {
        console.error(err);
        showToast("Error loading files", "error");
    }
}

async function fetchColumns(fileId) {
    try {
        const res = await fetch(`${backend}/file-columns/${fileId}`, { headers: authHeaders() });
        if (!res.ok) return [];
        return await res.json();
    } catch (err) {
        console.error("Failed to fetch columns", err);
        return [];
    }
}

/**
 * If ?file1=X&file2=Y are in the URL (e.g. linked from admin file table),
 * auto-select both files and run the comparison immediately.
 */
function checkUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const f1 = params.get('file1');
    const f2 = params.get('file2');

    if (f1 && f2) {
        const file1 = allFiles.find(f => f.id == f1);
        const file2 = allFiles.find(f => f.id == f2);
        if (file1 && file2) {
            selectFile(1, file1);
            selectFile(2, file2);
            initializeColumnsAndRun();
        }
    }
}

async function initializeColumnsAndRun() {
    const colSelect1 = document.getElementById("matchColumnSelect1");
    const colSelect2 = document.getElementById("matchColumnSelect2");
    
    const currentVal1 = colSelect1.value;
    const currentVal2 = colSelect2.value;

    const [cols1, cols2] = await Promise.all([
        fetchColumns(selectedFiles[1].id),
        fetchColumns(selectedFiles[2].id)
    ]);
    
    colSelect1.innerHTML = `<option value="">Auto-Detect / Full Row Match</option>`;
    cols1.forEach(c => {
        const isSelected = c === currentVal1 ? "selected" : "";
        colSelect1.innerHTML += `<option value="${escapeHtml(c)}" ${isSelected}>Exact Match: ${escapeHtml(c)}</option>`;
    });

    colSelect2.innerHTML = `<option value="">Auto-Detect / Full Row Match</option>`;
    cols2.forEach(c => {
        const isSelected = c === currentVal2 ? "selected" : "";
        colSelect2.innerHTML += `<option value="${escapeHtml(c)}" ${isSelected}>Exact Match: ${escapeHtml(c)}</option>`;
    });

    document.getElementById("colSelection").style.display = 'block';

    runComparison();
}


// ─── File Picker ─────────────────────────────────────────────

function openPicker(slot) {
    currentTargetSlot = slot;
    renderPickerList();
    document.getElementById('pickerModal').classList.add('open');
}

function closePicker() {
    document.getElementById('pickerModal').classList.remove('open');
}

function renderPickerList() {
    const container = document.getElementById('fileList');
    const otherSlot = currentTargetSlot === 1 ? 2 : 1;
    const otherId = selectedFiles[otherSlot]?.id;

    container.innerHTML = allFiles.map(f => {
        const isSelected = selectedFiles[currentTargetSlot]?.id === f.id;
        const isOther = f.id === otherId;

        return `
            <div class="picker-item ${isSelected ? 'active' : ''} ${isOther ? 'disabled' : ''}"
                 onclick="${isOther ? '' : `selectFileFromPicker(${f.id})`}">
                <div class="picker-icon">${getFileIcon(f.filename)}</div>
                <div class="picker-info">
                    <div class="picker-name">${escapeHtml(f.filename)}</div>
                    <div class="picker-meta">${escapeHtml(f.category || 'Uncategorized')} • ${escapeHtml(f.uploaded || 'N/A')}</div>
                </div>
                ${isOther ? '<span style="font-size:10px; color:var(--brand-red); font-weight:700;">ACTIVE</span>' : ''}
            </div>
        `;
    }).join('');
}

function getFileIcon(filename) {
    const ext = filename.split('.').pop().toLowerCase();
    return ext === 'csv' ? '📄' : '📊';
}

async function selectFileFromPicker(id) {
    const file = allFiles.find(f => f.id === id);
    if (!file) return;
    selectFile(currentTargetSlot, file);
    closePicker();
    
    // Auto-run comparison as soon as both slots are filled
    if (selectedFiles[1] && selectedFiles[2]) {
        initializeColumnsAndRun();
    }
}

function selectFile(slot, file) {
    selectedFiles[slot] = file;
    document.getElementById(`name${slot}`).textContent = file.filename;
    document.getElementById(`slot${slot}`).classList.add('active');
}


// ─── Comparison Engine ───────────────────────────────────────

async function runComparison() {
    const f1 = selectedFiles[1].id;
    const f2 = selectedFiles[2].id;
    const sel1 = document.getElementById("matchColumnSelect1");
    const sel2 = document.getElementById("matchColumnSelect2");
    const matchCol1 = sel1 ? Array.from(sel1.selectedOptions).map(o => o.value).filter(Boolean).join(',') : "";
    const matchCol2 = sel2 ? Array.from(sel2.selectedOptions).map(o => o.value).filter(Boolean).join(',') : "";
    const maskPII = document.getElementById('chkMaskPII')?.checked || false;

    document.getElementById('emptyView').innerHTML = `
        <div class="empty-state-icon" style="animation: spin 2s linear infinite;">⏳</div>
        <h4 id="loadingHeader">Initializing Analysis...</h4>
        <p id="loadingMeta">Calibrating reconciliation engine for ${escapeHtml(selectedFiles[1].filename)}</p>`;

    // Step-by-step loading messages for better UX (Phase 9/10)
    const steps = [
        "Normalizing primary keys...",
        "Scanning for potential matches...",
        "Identifying cell-level data drift...",
        "Computing health metrics..."
    ];
    let stepIdx = 0;
    const stepInterval = setInterval(() => {
        const h = document.getElementById('loadingHeader');
        if (h && stepIdx < steps.length) {
            h.textContent = steps[stepIdx++];
        }
    }, 800);

    try {
        let url = `${backend}/compare-relations?file1=${f1}&file2=${f2}&mask_pii=${maskPII}&async=true`;
        
        // If user manually chose specific columns
        if (matchCol1 || matchCol2) {
            url += `&col1_phone=${encodeURIComponent(matchCol1 || "")}&col2_phone=${encodeURIComponent(matchCol2 || "")}`;
            // Disable email-matching when a specific column is chosen
            url += `&col1_email=__DISABLED__&col2_email=__DISABLED__`;
        }

        const res = await fetch(url, { headers: authHeaders() });

        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.error || "Comparison initialization failed");
        }

        const initData = await res.json();
        
        // ─── Phase 15: Background Task Polling ───
        if (initData.task_id) {
            const taskId = initData.task_id;
            clearInterval(stepInterval); // Stop generic steps
            
            while (true) {
                const statusRes = await fetch(`${backend}/task-status/${taskId}`);
                const statusData = await statusRes.json();
                
                if (statusData.status === "completed") {
                    comparisonData = statusData.result;
                    break;
                } else if (statusData.status === "failed") {
                    throw new Error(statusData.error || "Background task failed.");
                } else {
                    // Update UI with real-time status
                    const h = document.getElementById('loadingHeader');
                    if (h) h.textContent = "Processing Large Dataset...";
                    await new Promise(r => setTimeout(r, 1500)); // Poll every 1.5s
                }
            }
        } else {
            // Fallback for synchronous path
            comparisonData = initData;
            clearInterval(stepInterval);
        }
        
        renderComparison();
        
        // Update Health Dashboard if present (Phase 9)
        if (comparisonData.health_dashboard) {
            updateHealthDashboard(comparisonData);
        }

        // Update Evolution Timeline (Phase 10)
        updateResearchEvolution(comparisonData);

        // Update Audit & Quality (Phase 11)
        updateAuditAndQualityUI(comparisonData);

        // Update Intelligence & Resolution (Phase 12)
        renderFuzzyRecommendations(comparisonData);

        // Update Collaborative Workflow (Phase 13)
        updateStatusBadge(comparisonData.status_workflow || 'DRAFT');

        if (comparisonData.migration_success_count > 0) {
            showToast(`🧩 ${comparisonData.migration_success_count} resolutions restored from history!`, "success");
        }






    } catch (err) {
        clearInterval(stepInterval);
        console.error(err);
        document.getElementById('emptyView').innerHTML = `
            <div class="empty-state-icon">⚠️</div>
            <h4>Analysis Failed</h4>
            <p>${escapeHtml(err.message)}</p>`;
    }
}

function applyAutoMapping() {
    if (!comparisonData || !comparisonData.auto_schema_mapping) {
        alert("🔬 AI mapping requires an initial analysis of the datasets. Please run a basic comparison first.");
        return;
    }
    
    const mapping = comparisonData.auto_schema_mapping;
    const select1 = document.getElementById('matchColumnSelect1');
    const select2 = document.getElementById('matchColumnSelect2');
    
    if (!mapping || Object.keys(mapping).length === 0) {
        alert("🤖 AI Mapping insight: No highly-similar column pairings found. Traditional manual selection is advised.");
        return;
    }
    
    // Reset selections
    Array.from(select1.options).forEach(o => o.selected = false);
    Array.from(select2.options).forEach(o => o.selected = false);
    
    // Apply AI pairing
    let pairCount = 0;
    for (const [c1, c2] of Object.entries(mapping)) {
        const o1 = Array.from(select1.options).find(o => o.value === c1);
        const o2 = Array.from(select2.options).find(o => o.value === c2);
        if (o1 && o2) {
            o1.selected = true;
            o2.selected = true;
            pairCount++;
        }
    }
    
    if (pairCount > 0) {
        runComparison(); // Re-run with new mapping
    }
}

function downloadAuditTrail() {
    if (!selectedFiles[1] || !selectedFiles[2]) {
        alert("🛡️ Audit trail requires an active comparison.");
        return;
    }
    const url = `${backend}/export-audit?file1=${selectedFiles[1].id}&file2=${selectedFiles[2].id}`;
    window.location.href = url;
}

function downloadGoldenRecord() {
    if (!selectedFiles[1] || !selectedFiles[2]) {
        alert("🏆 Golden Record requires an active comparison.");
        return;
    }
    const url = `${backend}/export-golden-record?file1=${selectedFiles[1].id}&file2=${selectedFiles[2].id}`;
    window.location.href = url; // Directly downloads the master file
}





function renderComparison() {
    document.getElementById('emptyView').style.display = 'none';
    document.getElementById('resultsView').style.display = 'block';
    
    const sel1 = document.getElementById("matchColumnSelect1");
    const sel2 = document.getElementById("matchColumnSelect2");
    const matchCol1 = sel1 ? Array.from(sel1.selectedOptions).map(o => o.value).filter(Boolean).join(',') : "";
    const matchCol2 = sel2 ? Array.from(sel2.selectedOptions).map(o => o.value).filter(Boolean).join(',') : "";
    const isCustom = matchCol1 || matchCol2;

    document.getElementById('statMatches').textContent = comparisonData.matches;

    const groups = comparisonData.groups || [];
    const phoneCount = groups.filter(g => g.type === 'phone').length;
    const emailCount = groups.filter(g => g.type === 'email').length;

    document.getElementById('statPhone').textContent = phoneCount;
    document.getElementById('statEmail').textContent = emailCount;
    
    document.getElementById('lblPhoneRel').textContent = isCustom ? 'KEY MATCHES' : 'Phone Rel.';
    document.getElementById('lblEmailRel').parentElement.style.display = isCustom ? 'none' : 'block';

    const tabMerged = document.getElementById('tabMerged');
    const tabPhone = document.getElementById('tabPhone');
    const tabEmail = document.getElementById('tabEmail');
    if (isCustom) {
        tabMerged.style.display = 'none';
        tabEmail.style.display = 'none';
        tabPhone.textContent = 'Key Match';
    } else {
        tabMerged.style.display = 'block';
        tabEmail.style.display = 'block';
        tabPhone.textContent = 'Phone Only';
    }
    
    document.getElementById('statUnique1').textContent = comparisonData.summary.file1_only || 0;
    document.getElementById('statUnique2').textContent = comparisonData.summary.file2_only || 0;
    document.getElementById('statDrift').textContent = comparisonData.summary.drift_count || 0;


    document.getElementById('tabMissing2').textContent = `Missing in ${selectedFiles[2].filename}`;
    document.getElementById('tabMissing1').textContent = `Missing in ${selectedFiles[1].filename}`;

    // Update Accuracy indicator
    const accuracyWrap = document.getElementById('accuracyWrap');
    const accuracyVal = document.getElementById('statAccuracy');
    if (accuracyWrap && accuracyVal && comparisonData.match_accuracy !== undefined) {
        const acc = comparisonData.match_accuracy;
        accuracyVal.textContent = acc;
        accuracyWrap.style.display = 'block';
        accuracyWrap.style.color = acc > 90 ? '#10b981' : (acc > 70 ? '#f59e0b' : '#ef4444');
    }

    // Populate Plain English Insight Banner

    const file2MissingCount = comparisonData.summary.file2_only || 0;
    const driftCount = comparisonData.summary.drift_count || 0;
    const banner = document.getElementById('insightBanner');
    const bannerText = document.getElementById('insightBannerText');
    
    if (banner && bannerText) {
        let msg = "";
        const suggestions = comparisonData.suggested_match_keys || [];
        const isHighMismatch = (comparisonData.match_accuracy < 70);

        if (isHighMismatch && suggestions.length > 0) {
            // MATCH ASSISTANT ALERT
            msg = `<div style="background: rgba(255,255,255,0.7); border: 1px solid #bae6fd; border-radius: 12px; padding: 16px; margin-bottom: 16px; box-shadow: 0 4px 12px rgba(3, 105, 161, 0.08);">
                <div style="display: flex; align-items: center; gap: 8px; font-weight: 800; color: #0369a1; text-transform: uppercase; font-size: 11px; margin-bottom: 10px;">
                   <span style="font-size: 16px;">🚀</span> Smart Match Assistant
                </div>
                <p style="margin-bottom: 12px; color: #0c4a6e; font-size: 13px;">It looks like <strong>${file2MissingCount} records</strong> didn't find a match. This usually happens if the columns differ slightly. Try matching by one of these identified IDs for much better accuracy:</p>
                <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                    ${suggestions.map(s => `
                        <button onclick="applySmartMatch('${escapeHtml(s)}')" 
                                class="suggestion-chip"
                                style="background: #0369a1; color: white; border: none; padding: 6px 14px; border-radius: 20px; font-size: 12px; font-weight: 700; cursor: pointer; transition: transform 0.2s, background 0.2s;">
                           🔑 Use "${escapeHtml(s)}"
                        </button>
                    `).join('')}
                </div>
            </div>`;
            document.getElementById('colSelection').classList.add('pulse-highlight');
        } else {
            document.getElementById('colSelection').classList.remove('pulse-highlight');
        }

        if (file2MissingCount > 0 || driftCount > 0) {
            if (file2MissingCount > 0) {
                msg += `Found <strong>${file2MissingCount} completely new records</strong> in <strong>${escapeHtml(selectedFiles[2].filename)}</strong> that are missing from the primary file. `;
            } else {
                msg += `No new records found in the comparison file. `;
            }
            if (driftCount > 0) {
                msg += `There are also <strong>${driftCount} records</strong> with outdated information (Data Drift) that can be updated.`;
            } else {
                msg += `All shared records match perfectly without any data drift.`;
            }
            bannerText.innerHTML = msg;
            banner.style.display = 'flex';
        } else if (comparisonData.summary.file1_only > 0) {
             bannerText.innerHTML = `No new records to import, but the primary file has <strong>${comparisonData.summary.file1_only}</strong> unique records not present in the secondary file.`;
             banner.style.display = 'flex';
        } else {
            banner.style.display = 'none';
        }
    }

    updateTabContent();
}

function updateHealthDashboard(data) {
    const dash = document.getElementById('healthDashboard');
    if (!dash || !data.health_dashboard) return;
    
    dash.style.display = 'grid';
    
    // 1. Reconciliation Rate
    const rate = data.health_dashboard.recon_score || 0;
    const circle = document.getElementById('reconCircle');
    const valueTxt = document.getElementById('reconValue');
    if (circle && valueTxt) {
        circle.style.strokeDasharray = `${rate}, 100`;
        circle.style.stroke = rate > 90 ? '#10b981' : (rate > 70 ? '#f59e0b' : '#ef4444');
        valueTxt.textContent = `${rate}%`;
    }
    
    // 2. Stability Risks
    const list = document.getElementById('stabilityList');
    if (list) {
        if (!data.health_dashboard.stability || data.health_dashboard.stability.length === 0) {
            list.innerHTML = `<div style="font-size:12px; color:#94a3b8; text-align:center; padding:10px;">No major column drift detected. Data is stable.</div>`;
        } else {
            list.innerHTML = data.health_dashboard.stability.map(s => `
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <div style="width:6px; height:6px; border-radius:50%; background:${s.impact > 20 ? '#ef4444' : (s.impact > 5 ? '#f59e0b' : '#10b981')};"></div>
                        <span style="font-size:13px; font-weight:600; color:var(--text);">${escapeHtml(s.column)}</span>
                    </div>
                    <span style="font-size:11px; font-weight:700; color:#64748b; background:#f1f5f9; padding:2px 8px; border-radius:10px;">${s.impact}% Impact</span>
                </div>
            `).join('');
        }
    }
}

function updateResearchEvolution(data) {
    const evo = document.getElementById('researchEvolution');
    if (!evo || !data.primary_total_rows) return;
    
    evo.style.display = 'block';
    const c1 = data.primary_total_rows;
    const c2 = data.comparison_total_rows;
    const max = Math.max(c1, c2, 1);
    
    // Scale bars (max 120px)
    document.getElementById('evoBar1').style.height = `${(c1 / max) * 120}px`;
    document.getElementById('evoBar2').style.height = `${(c2 / max) * 120}px`;
    
    const diff = c2 - c1;
    const growth = c1 > 0 ? ((diff / c1) * 100).toFixed(1) : 0;
    const trendEl = document.getElementById('evolutionTrend');
    
    document.getElementById('evolutionText').innerHTML = `Research dataset has evolved from <strong>${c1}</strong> to <strong>${c2}</strong> records.`;
    
    if (diff > 0) {
        trendEl.innerHTML = `🚀 Volume increased by ${growth}% (+${diff} records)`;
        trendEl.style.color = '#10b981';
    } else if (diff < 0) {
        trendEl.innerHTML = `📉 Volume decreased by ${Math.abs(growth)}% (${diff} records)`;
        trendEl.style.color = '#ef4444';
    } else {
        trendEl.innerHTML = `⚖️ Volume stable (0% drift in total count)`;
        trendEl.style.color = '#64748b';
    }
}

async function submitResolution(matchVal, col, choice, v1, v2) {
    const payload = {
        file1_id: selectedFiles[1].id,
        file2_id: selectedFiles[2].id,
        match_value: matchVal,
        column: col,
        chosen_value: choice,
        val1: v1 || '',
        val2: v2 || ''
    };

    
    try {
        const res = await fetch(`${backend}/resolve-conflict`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error("Failed to save resolution");
        
        showToast(`Resolution saved: ${choice}`, "success");
        // Update local map if we want instant feedback without re-fetch
        if (!comparisonData.resolved_conflicts) comparisonData.resolved_conflicts = {};
        comparisonData.resolved_conflicts[`${matchVal}|${col}`] = choice;
        
    } catch (err) {
        showToast(err.message, "error");
    }
}

function renderFuzzyRecommendations(data) {
    const sect = document.getElementById('fuzzySect');
    const container = document.getElementById('fuzzyMatches');
    if (!sect || !data.behavioral_fuzzy_matches || data.behavioral_fuzzy_matches.length === 0) {
        if (sect) sect.style.display = 'none';
        return;
    }
    
    sect.style.display = 'block';
    container.innerHTML = data.behavioral_fuzzy_matches.map(m => `
        <div style="background: #fdf4ff; border: 1px solid #f5d0fe; border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 8px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <div style="font-size: 11px; font-weight: 800; color: #a21caf; text-transform: uppercase;">🧩 Fuzzy Match (${Math.round(m.score * 100)}% Confidence)</div>
                <button class="primary-btn" style="font-size: 10px; padding: 4px 8px; background: #a21caf;">Confirm Match</button>
            </div>
            <div style="font-size: 13px; font-weight: 600; color: #701a75;">
                "${escapeHtml(m.file1_row.Name || '(No Name)')}" ➔ "${escapeHtml(m.file2_row.Name || '(No Name)')}"
            </div>
            <div style="font-size: 11px; color: #a21caf;">Reason: ${m.reason}</div>
        </div>
    `).join('');
}

function updateAuditAndQualityUI(data) {
    const auditLine = document.getElementById('auditAlerts');

    const dupeAlert = document.getElementById('dupeAlert');
    const dupeText = document.getElementById('dupeText');
    const qualitySect = document.getElementById('qualitySection');
    const scorecard = document.getElementById('qualityScorecard');

    if (!data.internal_duplicates || !data.column_health_scorecard) return;

    // 1. Duplicate Alerts
    const f1Count = data.internal_duplicates.file1_count || 0;
    const f2Count = data.internal_duplicates.file2_count || 0;
    
    if (f1Count > 0 || f2Count > 0) {
        if (auditLine) auditLine.style.display = 'block';
        if (dupeAlert) dupeAlert.style.display = 'flex';
        let msg = "";
        if (f1Count > 0) msg += `<strong>Primary File</strong> has ${f1Count} duplicate clusters. `;
        if (f2Count > 0) msg += `<strong>Comparison File</strong> has ${f2Count} duplicate clusters. `;
        if (dupeText) dupeText.innerHTML = msg + "Review internal redundancy before final reconciliation.";
    } else {
        if (auditLine) auditLine.style.display = 'none';
    }

    // 2. Data Health Scorecards
    if (qualitySect) qualitySect.style.display = 'block';
    const q1 = data.column_health_scorecard.file1;
    const q2 = data.column_health_scorecard.file2;
    
    let html = '';
    const allCols = new Set([...Object.keys(q1), ...Object.keys(q2)]);
    
    for (const col of Array.from(allCols).sort()) {
        const s1 = q1[col] || 0;
        const s2 = q2[col] || 0;
        const avg = Math.round((s1 + s2) / 2);
        
        html += `
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px;">
                <div style="font-size: 11px; font-weight: 700; color: #1e293b; margin-bottom: 8px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(col)}">
                    ${escapeHtml(col)}
                </div>
                <div style="display: flex; align-items: center; gap: 8px;">
                    <div style="flex: 1; height: 6px; background: #e2e8f0; border-radius: 3px; overflow: hidden;">
                        <div style="width: ${avg}%; height: 100%; background: ${avg > 80 ? '#10b981' : (avg > 50 ? '#f59e0b' : '#ef4444')};"></div>
                    </div>
                    <span style="font-size: 10px; font-weight: 800; color: #64748b;">${avg}%</span>
                </div>
            </div>
        `;
    }
    if (scorecard) scorecard.innerHTML = html;
}





// ─── Tab / Filter / Sort / Search ────────────────────────────

function setFilter(filter) {
    activeFilter = filter;
    document.querySelectorAll('.tab-item').forEach(b => {
        const onClick = b.getAttribute('onclick') || '';
        b.classList.toggle('active', onClick.includes(`'${filter}'`));
    });
    updateTabContent();
}

function setSort(criterion) {
    sortCriterion = criterion;
    updateTabContent();
}

function onSearch(val) {
    searchTerm = val.toLowerCase().trim();
    updateTabContent();
}

function updateTabContent() {
    if (!comparisonData) return;

    if (activeFilter === 'drift') {
        renderDriftTab();
        return;
    }

    let groups = [...(comparisonData.groups || [])];

    // 1. Sort
    groups.sort((a, b) => {
        const countA = a.file1_count + a.file2_count;
        const countB = b.file1_count + b.file2_count;
        if (sortCriterion === 'most') return countB - countA;
        if (sortCriterion === 'least') return countA - countB;
        if (sortCriterion === 'az') return String(a.value).localeCompare(String(b.value));
        return 0;
    });

    // 2. Tab filter
    if (activeFilter !== 'all') {
        groups = groups.filter(g => g.type === activeFilter);
    }

    // 3. Search filter
    if (searchTerm) {
        groups = groups.filter(g => {
            const valMatch = String(g.value).toLowerCase().includes(searchTerm);
            const rowMatch = g.file1_rows.concat(g.file2_rows).some(r =>
                Object.values(r).some(v => String(v).toLowerCase().includes(searchTerm))
            );
            return valMatch || rowMatch;
        });
    }

    const container = document.getElementById('groupsList');
    // 4. Render
    if (groups.length === 0) {
        container.innerHTML = `
            <div style="text-align: center; padding: 60px 20px; background: white; border-radius: 12px; border: 1px dashed #cbd5e1; margin-top: 20px;">
                <div style="font-size: 32px; margin-bottom: 16px;">🔍</div>
                <div style="font-size: 16px; font-weight: 600; color: #334155;">No records found</div>
                <div style="font-size: 13px; color: #64748b; margin-top: 4px;">Try adjusting your search or switching to a different tab.</div>
            </div>`;
        return;
    }

    container.innerHTML = groups.map((g, idx) => {
        const matchCol1 = document.getElementById("matchColumnSelect1").value;
        const matchCol2 = document.getElementById("matchColumnSelect2").value;
        const isCustom = matchCol1 || matchCol2;
        let typeLabel = '';
        if (isCustom && g.type === 'phone') typeLabel = 'Key Match';
        else {
            typeLabel = g.type === 'merged' ? 'Dual Match'
                : g.type === 'fuzzy' ? 'Fuzzy Match'
                : g.type === 'phone' ? 'Phone Match'
                : g.type === 'email' ? 'Email Match'
                : g.type === 'exact' ? 'Exact Match'
                : g.type === 'file1_only' ? 'File 1 Unique'
                : 'File 2 Unique';
        }

        let html = '';
        if (g.type === 'file1_only') {
            html = `
                <div class="file-panel">
                    <div class="file-panel-title">📄 ${escapeHtml(selectedFiles[1].filename)}</div>
                    <div class="table-wrapper">${buildTable(g.file1_rows, g.value, [])}</div>
                </div>`;
        } else if (g.type === 'file2_only') {
            html = `
                <div class="file-panel">
                    <div class="file-panel-title">📄 ${escapeHtml(selectedFiles[2].filename)}</div>
                    <div class="table-wrapper">${buildTable(g.file2_rows, g.value, [])}</div>
                </div>`;
        } else if (g.type === 'fuzzy') {
            html = `
                <div class="file-panel">
                    <div class="file-panel-title" style="color:#7c3aed;">📄 ${escapeHtml(selectedFiles[1].filename)} (Original)</div>
                    <div class="table-wrapper">${buildTable(g.file1_rows, "", [])}</div>
                </div>
                <div class="file-panel" style="border-top: 1px dashed var(--border);">
                    <div class="file-panel-title" style="color:#7c3aed;">📄 ${escapeHtml(selectedFiles[2].filename)} (Rescued Similarity)</div>
                    <div class="table-wrapper">${buildTable(g.file2_rows, "", [])}</div>
                </div>`;
        } else {
            html = `
                <div class="file-panel">
                    <div class="file-panel-title">📄 ${escapeHtml(selectedFiles[1].filename)}</div>
                    <div class="table-wrapper">${buildTable(g.file1_rows, g.value, g.file2_rows)}</div>
                </div>
                <div class="file-panel">
                    <div class="file-panel-title">📄 ${escapeHtml(selectedFiles[2].filename)}</div>
                    <div class="table-wrapper">${buildTable(g.file2_rows, g.value, g.file1_rows)}</div>
                </div>`;
        }

        return `
            <div class="group-item" id="group-${idx}">
                <div class="group-head" onclick="toggleGroup(${idx})">
                    <div class="group-title">${escapeHtml(g.value)}</div>
                    <div class="group-type" ${g.type === 'fuzzy' ? 'style="background:#f3e8ff; color:#7c3aed; border-color:#e9d5ff;"' : ''}>${escapeHtml(typeLabel)}</div>
                    <div style="margin-left:16px; font-size:12px; color:var(--text-faint);">
                        ${g.file1_count + g.file2_count} occurrences (${g.file1_count} + ${g.file2_count})
                    </div>
                </div>
                <div class="group-body" id="group-body-${idx}">
                    ${html}
                </div>
            </div>
        `;
    }).join('');
}

function renderDriftTab() {
    const container = document.getElementById('groupsList');
    const drifts = comparisonData.drift_data || [];
    
    if (drifts.length === 0) {
        container.innerHTML = `
            <div style="text-align: center; padding: 60px 20px; background: white; border-radius: 12px; border: 1px dashed #cbd5e1; margin-top: 20px;">
                <div style="font-size: 32px; margin-bottom: 16px;">✨</div>
                <div style="font-size: 16px; font-weight: 600; color: #334155;">Perfect Sync</div>
                <div style="font-size: 13px; color: #64748b; margin-top: 4px;">No data drift detected across matched records in identically named columns.</div>
            </div>`;
        return;
    }
    
    // Phase 15: Source-of-Truth Rules Engine UI
    const driftedCols = new Set();
    drifts.forEach(d => Object.keys(d.drifts).forEach(c => driftedCols.add(c)));
    const colOptions = Array.from(driftedCols).sort().map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    
    const rulesPanel = `
    <div style="background: #eff6ff; border: 1px solid #bfdbfe; padding: 16px; border-radius: 12px; margin-bottom: 24px; display: flex; align-items: center; justify-content: space-between; box-shadow: 0 2px 8px rgba(59,130,246,0.05);">
        <div style="display: flex; align-items: center; gap: 12px;">
            <span style="font-size: 20px;">⚖️</span>
            <div>
                <div style="font-size: 13px; font-weight: 700; color: #1e3a8a; margin-bottom: 2px;">Source-of-Truth Rules Engine</div>
                <div style="font-size: 11px; color: #1e40af;">Auto-resolve all conflicts in a column by declaring a trusted source.</div>
            </div>
        </div>
        <div style="display: flex; gap: 12px; align-items: center;">
            <select id="bulkRuleColumn" style="font-size: 11px; padding: 6px 10px; border: 1px solid #93c5fd; border-radius: 6px; outline: none; background: white; color: #1e3a8a; font-weight:600;">
                <option value="">-- Select Column to Clean --</option>
                ${colOptions}
            </select>
            <span style="font-size: 11px; font-weight: 800; color: #3b82f6; letter-spacing:0.05em;">TRUST ➔</span>
            <select id="bulkRuleFile" style="font-size: 11px; padding: 6px 10px; border: 1px solid #93c5fd; border-radius: 6px; outline: none; background: white; color: #1e3a8a; font-weight:600;">
                <option value="1">${escapeHtml(selectedFiles[1].filename)} (Old)</option>
                <option value="2">${escapeHtml(selectedFiles[2].filename)} (New)</option>
            </select>
            <button onclick="applyTrustRule()" style="background: #2563eb; color: white; border: none; padding: 7px 16px; border-radius: 6px; font-size: 11px; font-weight: 800; cursor: pointer; transition: background 0.2s; white-space:nowrap;">Apply Rule 🚀</button>
        </div>
    </div>`;

    const htmlContent = drifts.map((d, idx) => {

        const driftRows = Object.entries(d.drifts).map(([col, vals]) => {
            const resolvedValue = comparisonData.resolved_conflicts ? comparisonData.resolved_conflicts[`${d.match_value}|${col}`] : null;
            const bg1 = resolvedValue === vals.file1 ? 'background:#d1fae5; border: 2px solid #10b981;' : (resolvedValue ? 'opacity:0.4; border: 1px solid transparent;' : 'background:#fff1f2; border: 1px dashed #fca5a5;');
            const bg2 = resolvedValue === vals.file2 ? 'background:#d1fae5; border: 2px solid #10b981;' : (resolvedValue ? 'opacity:0.4; border: 1px solid transparent;' : 'background:#fff1f2; border: 1px dashed #fca5a5;');

            return `
                <tr style="border-bottom: 6px solid white; background: ${resolvedValue ? '#f8fafc' : 'transparent'};">
                    <td style="padding:16px 12px; font-weight:700; color:var(--text); width:25%; vertical-align: middle;">
                        <div style="display: flex; align-items: center; gap: 8px;">
                            ${escapeHtml(col)}
                            ${vals.is_anomaly ? '<span style="background:#fee2e2; color:#ef4444; font-size:9px; font-weight:900; padding:3px 6px; border-radius:4px;">🚩 DETECTED</span>' : ''}
                            ${resolvedValue ? `<span title="Resolved Status" style="background:#dcfce7; color:#15803d; font-size:9px; font-weight:900; padding:3px 6px; border-radius:4px; border:1px solid #bbf7d0;">🧩 RESOLVED</span>` : ''}
                        </div>
                    </td>
                    <td style="padding:14px; font-size:13px; font-family:var(--mono); ${bg1} border-radius: 8px; width:35%; cursor:pointer; transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);" 
                        onclick="submitResolution('${d.match_value}', '${col}', '${vals.file1.replace(/'/g, "\\'")}', '${vals.file1.replace(/'/g, "\\'")}', '${vals.file2.replace(/'/g, "\\'")}')"
                        onmouseover="${!resolvedValue ? "this.style.transform='scale(1.02) translateY(-2px)'; this.style.boxShadow='0 4px 12px rgba(220, 38, 38, 0.1)';" : ""}"
                        onmouseout="${!resolvedValue ? "this.style.transform='none'; this.style.boxShadow='none';" : ""}">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <span style="${!resolvedValue ? 'font-weight: 600; color: #991b1b;' : ''}">${escapeHtml(vals.file1 || '(blank)')}</span>
                            <div style="width:18px; height:18px; border:2px solid ${resolvedValue === vals.file1 ? '#059669' : '#fca5a5'}; border-radius:50%; background: ${resolvedValue === vals.file1 ? '#10b981' : 'white'}; box-shadow: 0 1px 2px rgba(0,0,0,0.05);"></div>
                        </div>
                    </td>
                    <td style="width:1.5%;"></td>
                    <td style="padding:14px; font-size:13px; font-family:var(--mono); ${bg2} border-radius: 8px; width:35%; cursor:pointer; transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);" 
                        onclick="submitResolution('${d.match_value}', '${col}', '${vals.file2.replace(/'/g, "\\'")}', '${vals.file1.replace(/'/g, "\\'")}', '${vals.file2.replace(/'/g, "\\'")}')"
                        onmouseover="${!resolvedValue ? "this.style.transform='scale(1.02) translateY(-2px)'; this.style.boxShadow='0 4px 12px rgba(220, 38, 38, 0.1)';" : ""}"
                        onmouseout="${!resolvedValue ? "this.style.transform='none'; this.style.boxShadow='none';" : ""}">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <span style="${!resolvedValue ? 'font-weight: 600; color: #991b1b;' : ''}">${escapeHtml(vals.file2 || '(blank)')}</span>
                            <div style="width:18px; height:18px; border:2px solid ${resolvedValue === vals.file2 ? '#059669' : '#fca5a5'}; border-radius:50%; background: ${resolvedValue === vals.file2 ? '#10b981' : 'white'}; box-shadow: 0 1px 2px rgba(0,0,0,0.05);"></div>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');



        return `
            <div class="group-item" id="group-${idx}">
                <div class="group-head" onclick="toggleGroup(${idx})">
                    <div class="group-title" style="flex: 1;">Matched Key: ${escapeHtml(d.match_value)}</div>
                    <div class="group-type" style="background:#fef3c7; color:#d97706; border-color:#fef3c7;">⚡ Drift Detected</div>
                    <div style="margin-left:16px; font-size:12px; color:var(--text-faint);">
                        ${Object.keys(d.drifts).length} columns changed
                    </div>
                </div>
                <div class="group-body" id="group-body-${idx}">
                    <div style="padding:20px; background: #fff;">
                        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 16px; font-size: 12px; color: #64748b; background: #f8fafc; padding: 8px 12px; border-radius: 6px; border: 1px solid #e2e8f0;">
                            <span style="font-size: 14px;">ℹ️</span>
                            Comparing Row <strong>${d.row1_num}</strong> (File 1) vs Row <strong>${d.row2_num}</strong> (File 2)
                        </div>
                        <div class="table-wrapper" style="margin-top:0;">
                            <table class="cmp-table">
                            <thead>
                                <tr style="background:#f8fafc; text-align:left; font-size:11px; text-transform:uppercase; color:var(--text-muted);">
                                    <th style="padding:8px 12px; border-bottom:1px solid #e2e8f0;">Column Name</th>
                                    <th style="padding:8px 12px; border-bottom:1px solid #e2e8f0;">${escapeHtml(selectedFiles[1].filename)} (Old)</th>
                                    <th style="padding:8px 12px; border-bottom:1px solid #e2e8f0;">${escapeHtml(selectedFiles[2].filename)} (New)</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${driftRows}
                            </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
    
    container.innerHTML = rulesPanel + htmlContent;
}

// ─── Phase 15: Bulk Rules Engine Logic ───
async function applyTrustRule() {
    const colName = document.getElementById('bulkRuleColumn').value;
    const fileNum = document.getElementById('bulkRuleFile').value;
    
    if (!colName) {
        showToast("Please select a column to apply the rule to.", "error");
        return;
    }
    
    const drifts = comparisonData.drift_data || [];
    const payloads = [];
    
    drifts.forEach(d => {
        if (d.drifts[colName]) {
            const vals = d.drifts[colName];
            // Only apply if there isn't already a manual resolution (protect existing work)
            const existingRes = comparisonData.resolved_conflicts && comparisonData.resolved_conflicts[`${d.match_value}|${colName}`];
            if (!existingRes) {
                const choice = fileNum === "1" ? vals.file1 : vals.file2;
                payloads.push({
                    file1_id: selectedFiles[1].id,
                    file2_id: selectedFiles[2].id,
                    match_value: d.match_value,
                    column: colName,
                    chosen_value: choice,
                    val1: vals.file1 || '',
                    val2: vals.file2 || ''
                });
            }
        }
    });

    if (payloads.length === 0) {
        showToast(`No unresolved conflicts found for ${colName}.`, "info");
        return;
    }

    try {
        const res = await fetch(`${backend}/resolve-conflict-bulk`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify({ resolutions: payloads })
        });
        
        if (res.ok) {
            const result = await res.json();
            showToast(`🚀 Bulk Rule Applied! Resolved ${result.count} conflicts.`, "success");
            // Re-run comparison to fetch updated resolution map from DB
            document.getElementById('driftStatus').innerText = "Reloading Rules...";
            runComparison();
        } else {
            showToast("Failed to apply bulk rule.", "error");
        }
    } catch (e) {
        console.error(e);
        showToast("Server error during bulk operation.", "error");
    }
}

function applySmartMatch(colName) {

    const sel1 = document.getElementById("matchColumnSelect1");
    const sel2 = document.getElementById("matchColumnSelect2");
    
    // Deselect others and select this one
    Array.from(sel1.options).forEach(o => o.selected = (o.value === colName));
    Array.from(sel2.options).forEach(o => o.selected = (o.value === colName));
    
    showToast(`Matching by "${colName}"...`, "info");
    runComparison();
}


/**
 * Build a comparison table for one side of a match group.
 * Cells whose value contains the matched value are highlighted.
 *
 * @param {object[]} rows   - row data objects from the backend
 * @param {string} highlightValue - the matched phone/email to highlight
 */
function buildTable(rows, highlightValue, fallbackRows = []) {
    const dataToCheck = (rows && rows.length > 0) ? rows : fallbackRows;
    let rawCols = [];
    if (dataToCheck && dataToCheck.length > 0) {
        rawCols = Object.keys(dataToCheck[0]);
    }
    
    // Filter out columns that are completely empty across the provided rows
    let cols = rawCols.filter(c => {
        return dataToCheck.some(r => r[c] !== null && r[c] !== undefined && String(r[c]).trim() !== "");
    });

    if (smartColumnsEnabled) {
        const importantKeywords = ['name', 'email', 'phone', 'company', 'title', 'date', 'id', 'status', 'city', 'country', '# row'];
        const matchedCols = new Set();
        // Ensure we keep whatever columns are currently selected as Match Keys
        const sel1 = document.getElementById("matchColumnSelect1");
        const sel2 = document.getElementById("matchColumnSelect2");
        if (sel1) Array.from(sel1.selectedOptions).forEach(o => matchedCols.add(o.value));
        if (sel2) Array.from(sel2.selectedOptions).forEach(o => matchedCols.add(o.value));
        
        cols = cols.filter(c => {
            const lowerC = c.toLowerCase();
            return matchedCols.has(c) || importantKeywords.some(k => lowerC.includes(k));
        });
        
        // Fallback if heuristic trims everything
        if (cols.length === 0 && rawCols.length > 0) {
            cols = rawCols.slice(0, 3);
        }
    }

    if (cols.length === 0) {
        return `<div style="padding:20px; color:var(--text-faint); font-size:11px;">No data in this file.</div>`;
    }

    const safeHighlight = String(highlightValue).toLowerCase();
    const head = cols.map(c => `<th>${escapeHtml(c)}</th>`).join('');
    
    // Determine which file this table belongs to (Heuristic for overrides)
    // We'll compare the first row's ID or column set if necessary, 
    // but a better way is to check if 'rows' strictly matches comparisonData source.
    let targetFileId = "undefined";
    if (selectedFiles[1] && rows && rows.length > 0) {
        // Try to match based on the filename or a sample row
        // In a real app, we'd pass f_id as an argument.
        targetFileId = (rows === comparisonData.primary_missing_from_comparison || rows.some(r => r["# Row"] < 1000000)) ? selectedFiles[1].id : selectedFiles[2].id;
    }

    const body = (!rows || rows.length === 0) 
        ? `<tr><td colspan="${cols.length}" style="text-align:center; color:var(--text-faint); font-style:italic;">Missing Record</td></tr>`
        : rows.map((r, rowIndex) => {
            const rowNum = r["# Row"] || (rowIndex + 1);
            const cells = cols.map(c => {
                const val = r[c] ?? '';
                const isMatch = String(val).toLowerCase().includes(safeHighlight);
                
                // Phase 13: Overrides & AI enrichment
                const ovKey = `${targetFileId}|${rowNum}|${c}`;
                const isOverridden = comparisonData.manual_overrides && comparisonData.manual_overrides[ovKey];
                const currentVal = isOverridden || val;
                const isAIPredicted = String(currentVal).includes("(AI-Predicted)");

                return `
                    <td class="${isMatch ? 'hl' : ''}" 
                        style="${isOverridden ? 'background:#fff7ed; font-weight:600;' : (isAIPredicted ? 'background:#f0f9ff; font-style:italic;' : '')}"
                        ondblclick="makeCellEditable(this, '${targetFileId}', ${rowNum}, '${escapeHtml(c).replace(/'/g, "\\'")}')">
                        ${escapeHtml(String(currentVal))}
                        ${isOverridden ? '<span style="font-size:7px; color:#c2410c; display:block; font-weight:800;">[EDIT]</span>' : ''}
                        ${isAIPredicted ? '<span style="font-size:7px; color:#0369a1; display:block; font-weight:800;">[AI]</span>' : ''}
                    </td>`;
            }).join('');
            return `<tr>${cells}</tr>`;
        }).join('');

    return `
        <table class="cmp-table">
            <thead><tr>${head}</tr></thead>
            <tbody>${body}</tbody>
        </table>
    `;
}


function toggleGroup(idx) {
    document.getElementById(`group-${idx}`).classList.toggle('open');
}


// ─── Utils ───────────────────────────────────────────────────

/** Encode text for safe insertion as HTML element text content. */
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? "");
    return div.innerHTML;
}

/**
 * Toast notification — shown at bottom of page.
 * FIX: previously fell back to alert() which blocks the JS thread.
 * Now shows a slide-up toast matching the pattern in main.js/dashboard.js.
 *
 * @param {string} msg
 * @param {"success"|"error"|"info"} type
 */
function showToast(msg, type = 'info') {
    console.log(`[${type.toUpperCase()}] ${msg}`);

    let toast = document.getElementById("compareToast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "compareToast";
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
    toast.innerText = msg;
    toast.style.transform = "translateX(-50%) translateY(0)";

    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
        toast.style.transform = "translateX(-50%) translateY(100px)";
    }, 3200);
}

// ─── Phase 5: Data Reconciliation Actions ────────────────────────

function downloadCSV(csvStr, filename) {
    const blob = new Blob([csvStr], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

/**
 * Exports the currently filtered view into an actionable CSV report.
 */
function exportData() {
    if (!comparisonData) return showToast("No data to export.", "error");

    if (activeFilter === 'drift') {
        const drifts = comparisonData.drift_data || [];
        if (!drifts.length) return showToast("No drift data to export.", "info");

        // Format: Match Value, Row1, Row2, Column, Old Value, New Value
        let csv = "Match Value,Row (File 1),Row (File 2),Column Name,Old Value (File 1),New Value (File 2)\n";
        drifts.forEach(d => {
            Object.entries(d.drifts).forEach(([col, vals]) => {
                csv += `"${d.match_value}","${d.row1_num}","${d.row2_num}","${col}","${String(vals.file1||'').replace(/"/g, '""')}","${String(vals.file2||'').replace(/"/g, '""')}"\n`;
            });
        });
        downloadCSV(csv, `ease_data_drifts_${Date.now()}.csv`);
        return;
    }

    // Export groups depending on filter active
    let groups = [...(comparisonData.groups || [])];
    if (activeFilter !== 'all') {
        groups = groups.filter(g => g.type === activeFilter);
    }
    
    if (!groups.length) return showToast("No groups to export in current view.", "info");

    const colsSet = new Set();
    groups.forEach(g => {
        g.file1_rows.concat(g.file2_rows).forEach(r => Object.keys(r).forEach(k => k !== "# Row" && colsSet.add(k)));
    });
    const cols = Array.from(colsSet);
    
    const rowToCSV = (rowObj) => cols.map(c => {
        let val = String(rowObj[c] ?? "");
        val = val.replace(/"/g, '""');
        return `"${val}"`;
    }).join(",");

    let csv = "Match Group,Source File,Row Number," + cols.map(c => `"${c}"`).join(",") + "\n";

    groups.forEach(g => {
        g.file1_rows.forEach(r => {
            csv += `"${g.value}","File 1","${r['# Row']}","${rowToCSV(r)}"\n`;
        });
        g.file2_rows.forEach(r => {
            csv += `"${g.value}","File 2","${r['# Row']}","${rowToCSV(r)}"\n`;
        });
    });

    downloadCSV(csv, `ease_data_matches_${activeFilter}_${Date.now()}.csv`);
}

/**
 * Generates a unified master CSV file by merging the contents of File 1
 * with updates and missing rows from File 2.
 */
function generateSmartMerge() {
    if (!comparisonData) return;
    const btn = document.getElementById("btnSmartMerge");
    const initHTML = btn.innerHTML;
    btn.innerHTML = `<span>⏳</span> Processing...`;
    btn.disabled = true;

    showToast("Generating master dataset...", "info");

    // 1. Gather baseline rows from File 1 (Matched, Missing in 2, Fuzzy)
    let masterRows = [];
    const groups = comparisonData.groups || [];
    
    groups.forEach(g => {
        g.file1_rows.forEach(r => {
            masterRows.push({ ...r, _groupValue: g.value }); // Retain group ID for drift applying
        });
    });

    // 2. Apply detected cell drifts (Updates from File 2 taking precedence)
    const drifts = comparisonData.drift_data || [];
    let appliedDrifts = 0;
    drifts.forEach(d => {
        const row = masterRows.find(r => r["# Row"] === d.row1_num && r._groupValue === d.match_value);
        if (row) {
            Object.entries(d.drifts).forEach(([col, vals]) => {
                row[col] = vals.file2;
                appliedDrifts++;
            });
        }
    });

    // 3. Append entirely missing records (New records unique to File 2)
    let appendedRows = 0;
    groups.forEach(g => {
        if (g.type === 'file2_only') {
            g.file2_rows.forEach(r => {
                masterRows.push({ ...r });
                appendedRows++;
            });
        }
    });

    // Output formatting and cleanup
    const colsSet = new Set();
    masterRows.forEach(r => {
        delete r._groupValue;
        delete r["# Row"];
        Object.keys(r).forEach(k => colsSet.add(k));
    });
    const cols = Array.from(colsSet);

    const rowToCSV = (rowObj) => cols.map(c => {
        let val = String(rowObj[c] ?? "");
        val = val.replace(/"/g, '""');
        return `"${val}"`;
    }).join(",");

    let csv = cols.map(c => `"${c}"`).join(",") + "\n";
    masterRows.forEach(r => {
        csv += `${rowToCSV(r)}\n`;
    });

    downloadCSV(csv, `EaseData_SmartMerge_${selectedFiles[1].filename}_${Date.now()}.csv`);
    
    btn.innerHTML = initHTML;
    btn.disabled = false;
    showToast(`Master file generated! Applied ${appliedDrifts} updates and appended ${appendedRows} new rows.`, "success");
}

// ─── Phase 13: Collaborative Workflow & Editing ─────────────────

async function setReconciliationStatus(status) {
    if (!selectedFiles[1] || !selectedFiles[2]) return;
    const payload = { file1_id: selectedFiles[1].id, file2_id: selectedFiles[2].id, status };
    try {
        const res = await fetch(`${backend}/update-certification`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify(payload)
        });
        if (res.ok) {
            updateStatusBadge(status);
            showToast(`Status ➔ ${status}`, "success");
        }
    } catch (err) { showToast("Status update failed", "error"); }
}

function updateStatusBadge(status) {
    const badge = document.getElementById('statusBadge');
    if (!badge) return;
    badge.innerText = status.toUpperCase();
    const colors = { Certified: ["#065f46", "white"], Review: ["#fef3c7", "#92400e"], Draft: ["#e2e8f0", "#475569"] };
    const [bg, fg] = colors[status] || colors.Draft;
    badge.style.background = bg; badge.style.color = fg;
}

async function submitManualOverride(f_id, row_num, col, new_val) {
    const payload = { file_id: f_id, row_num, column: col, new_value: new_val };
    try {
        await fetch(`${backend}/manual-override`, {
            method: 'POST',
            headers: authHeaders(),
            body: JSON.stringify(payload)
        });
    } catch (err) { showToast("Override save failed", "error"); }
}

function makeCellEditable(el, f_id, row_num, col) {
    if (f_id === 'undefined' || !f_id) return;
    const oldVal = el.innerText.split('[')[0].trim();
    const input = document.createElement('input');
    input.value = oldVal;
    input.style.width = '100%';
    input.style.border = '1px solid #3b82f6';
    input.style.borderRadius = '4px';
    
    el.innerHTML = '';
    el.appendChild(input);
    input.focus();
    input.onblur = () => {
        const newVal = input.value.trim();
        if (newVal !== oldVal) {
            el.innerHTML = `<strong>${escapeHtml(newVal)}</strong> <span style="font-size:7px; color:#c2410c;">[EDIT]</span>`;
            el.style.background = "#fff7ed";
            submitManualOverride(f_id, row_num, col, newVal);
        } else { el.innerText = oldVal; }
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
}