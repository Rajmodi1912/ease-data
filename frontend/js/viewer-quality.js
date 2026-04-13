/**
 * viewer-quality.js
 * Intelligence & Data Health UI
 */

(function() {
    const healthBody = document.getElementById("relHealthBody");
    let currentReport = null;

    async function loadHealthReport() {
        if (!fileId) return;
        
        healthBody.innerHTML = `<div style="text-align:center; padding:40px;"><span class="spinner"></span> Analyzing quality...</div>`;

        try {
            const res = await fetch(`${backend}/file-quality/${fileId}`, {
                headers: authHeaders()
            });

            if (!res.ok) throw new Error("Quality report failed to load.");

            currentReport = await res.json();
            renderReport(currentReport);

        } catch (err) {
            healthBody.innerHTML = `<div style="color:var(--red); padding:20px; font-size:13px; text-align:center;">
                <div style="font-size:32px; margin-bottom:12px;">⚠️</div>
                ${err.message}
            </div>`;
        }
    }

    function renderReport(report) {
        const stats = report.column_stats || {};
        const score = report.health_score || 0;
        
        let scoreColor = "var(--green)";
        if (score < 80) scoreColor = "var(--amber)";
        if (score < 50) scoreColor = "var(--red)";

        let html = `
            <div class="health-overview" style="display:flex; align-items:center; gap:16px; margin-bottom:24px; background:var(--surface-2); padding:20px; border-radius:12px;">
                <div class="health-score-dial" style="width:72px; height:72px; border-radius:50%; border:6px solid ${scoreColor}22; display:flex; align-items:center; justify-content:center; position:relative;">
                    <div style="font-size:20px; font-weight:800; color:${scoreColor};">${score}</div>
                    <div style="position:absolute; bottom:-12px; font-size:9px; font-weight:700; text-transform:uppercase; background:${scoreColor}; color:white; padding:2px 6px; border-radius:10px;">SCORE</div>
                </div>
                <div style="flex:1;">
                    <div style="font-size:15px; font-weight:700; color:var(--text);">Data Health Profile</div>
                    <div style="font-size:12px; color:var(--text-faint);">Overall quality assessment based on null density and data consistency across ${report.total_rows} rows.</div>
                </div>
            </div>

            <div style="font-size:11px; font-weight:700; color:var(--text-faint); text-transform:uppercase; letter-spacing:.05em; margin-bottom:12px;">Column Breakdown</div>
            <div class="health-list" style="display:flex; flex-direction:column; gap:8px;">
        `;

        Object.entries(stats).forEach(([name, data]) => {
            const nullPct = data.null_pct || 0;
            const barCol = nullPct > 20 ? "var(--red)" : (nullPct > 5 ? "var(--amber)" : "var(--green)");

            html += `
                <div class="health-item" style="background:var(--white); border:1px solid var(--border); border-radius:10px; padding:12px 16px;">
                    <div style="display:flex; justify-content:space-between; margin-bottom:10px; align-items:center;">
                        <span style="font-size:13px; font-weight:700; color:var(--text);">${name}</span>
                        <div style="display:flex; gap:12px; align-items:center;">
                            <div style="font-size:11px; color:var(--text-faint);"><b style="color:var(--text);">${data.distinct}</b> unique</div>
                            <div style="font-size:11px; font-weight:700; color:${barCol};">${nullPct}% nulls</div>
                        </div>
                    </div>
                    <div style="height:6px; background:var(--surface-2); border-radius:3px; overflow:hidden;">
                        <div class="animate-slide-right" style="height:100%; width:${nullPct}%; background:${barCol};"></div>
                    </div>
                </div>
            `;
        });

        html += `</div>`;

        if (score < 90) {
            html += `
                <div style="margin-top:20px; padding:12px; background:var(--amber-light); border-radius:8px; border-left:4px solid var(--amber); display:flex; gap:12px;">
                    <span style="font-size:18px;">💡</span>
                    <div style="font-size:12px; color:var(--text); line-height:1.4;">
                        <b>Pro-tip:</b> Consider cleaning columns with high null percentages or inconsistent data types before syncing.
                    </div>
                </div>
            `;
        }

        healthBody.innerHTML = html;
    }

    window.viewerLoadHealthReport = loadHealthReport;
})();
