// test_js.js
function escapeHtml(text) {
    const div = { innerHTML: text + "" }; // mock
    return div.innerHTML;
}

function buildTable(rows, highlightValue, fallbackRows = []) {
    let cols = [];
    if (rows && rows.length > 0) {
        cols = Object.keys(rows[0]);
    } else if (fallbackRows && fallbackRows.length > 0) {
        cols = Object.keys(fallbackRows[0]);
    }

    if (cols.length === 0) {
        return `<div style="padding:20px; color:var(--text-faint); font-size:11px;">No data in this file.</div>`;
    }

    const safeHighlight = String(highlightValue).toLowerCase();
    const head = cols.map(c => `<th>${escapeHtml(c)}</th>`).join('');
    
    let body = '';
    if (!rows || rows.length === 0) {
        body = `<tr><td colspan="${cols.length}" style="text-align:center; color:var(--text-faint); font-style:italic;">Missing Record</td></tr>`;
    } else {
        body = rows.map(r => {
            const cells = cols.map(c => {
                const val = r[c] ?? '';
                const isMatch = String(val).toLowerCase().includes(safeHighlight);
                return `<td class="${isMatch ? 'hl' : ''}">${escapeHtml(String(val))}</td>`;
            }).join('');
            return `<tr>${cells}</tr>`;
        }).join('');
    }

    return `
        <table class="cmp-table">
            <thead><tr>${head}</tr></thead>
            <tbody>${body}</tbody>
        </table>
    `;
}

console.log(buildTable([], "test", [{"col1": "val1"}]));
