// ═══════════════════════════════════════════════════════════════
// state.js — Global viewer state
// Must be loaded BEFORE viewer-core.js, viewer-duplicates.js,
// and viewer-relations.js on viewer.html.
// ═══════════════════════════════════════════════════════════════

let fileId = null;
let currentPage = 1;
let viewerSearchText = "";
let rowsPerPage = parseInt(localStorage.getItem("ease-rows-per-page")) || 30;

let relOpen = false;
let relMode = "individual";

let selectedCols = new Set();
let dupeValues = {};
let dupeCombos = [];
let colCounts = {};
let allColumns = [];

let stagedData = null;
let relationData = null;
let selectedRowIds = new Set();

// Relations drawer tab state
let relActiveTab = "phones";
let relBaseData = {};
let relViewData = {};