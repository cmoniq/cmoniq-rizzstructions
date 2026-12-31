/**
 * The state of the studio in the browser.
 *
 * The fragment lives apart from the page because the page has a budget of lines and the client
 * script grows with every view that is added. The CSRF token, the view-only flag and the
 * read-only tabs belong to the request, so the page hands them in.
 */
export function studioClientState(
  csrfToken: string,
  viewOnly: boolean,
  readOnlyTabs: string,
  cockpits: Readonly<Record<string, string>> = {},
): string {
  return `const CSRF = ${JSON.stringify(csrfToken)};
const VIEW_ONLY = ${JSON.stringify(viewOnly)};
const READ_ONLY_TABS = ${readOnlyTabs};
const COCKPITS = ${JSON.stringify(cockpits)};
let state = { registry: { general: { alwaysSkills: [], reminders: [] }, targets: {}, domains: {} }, signals: {} };
let activeTab = "general";
let selectedTarget = null;
let selectedDomain = null;
let dirty = false;

function markDirty() {
  dirty = true;
  document.getElementById("dirtyBadge").classList.add("dirty");
}

function showToast(msg, kind = "ok") {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.className = "lc-toast" + (kind === "err" ? " is-error" : "");
  el.hidden = false;
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => { el.hidden = true; }, 4000);
}

function clearSaveError() {
  const box = document.getElementById("saveErrorBox");
  const text = document.getElementById("saveErrorText");
  if (text) text.textContent = "";
  if (box) box.hidden = true;
}

function showSaveError(msg) {
  const box = document.getElementById("saveErrorBox");
  const text = document.getElementById("saveErrorText");
  if (box && text) {
    text.textContent = String(msg || "Save failed.");
    box.hidden = false;
    return;
  }
  showToast(msg || "Save failed.", "err");
}

function esc(s) {
  return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}

function renderLoadingHtml(label, inline) {
  return '<div class="' + (inline ? "lc-loading is-inline" : "lc-loading") + '" role="status" aria-live="polite">' +
    '<span class="lc-loading-icon" aria-hidden="true"></span>' +
    '<span class="lc-loading-label">' + esc(label || "Loading…") + "</span></div>";
}

function csvToList(s) {
  return String(s || "").split(",").map(x => x.trim()).filter(Boolean);
}

function listToCsv(arr) {
  return Array.isArray(arr) ? arr.join(", ") : "";
}

// The domains of the registry: the overlays that cross the projects.
function domainIds() {
  return Object.keys(state.registry.domains || {});
}

let stateLoadSeq = 0;

async function loadState() {
  const seq = ++stateLoadSeq;
  const main = document.getElementById("main");
  if (main) {
    main.setAttribute("aria-busy", "true");
    main.innerHTML = renderLoadingHtml("Loading studio configuration…", false);
  }
  const res = await fetch("/api/state");
  const data = await res.json();
  if (seq !== stateLoadSeq) return;
  if (main) main.removeAttribute("aria-busy");
  state = data;
  state.registry.general = state.registry.general || { alwaysSkills: [], reminders: [] };
  state.registry.general.reminders = state.registry.general.reminders || [];
  state.registry.targets = state.registry.targets || {};
  state.registry.domains = state.registry.domains || {};
  const ids = Object.keys(state.registry.targets);
  if (!selectedTarget || !state.registry.targets[selectedTarget]) selectedTarget = ids[0] || null;
  const domainIds = Object.keys(state.registry.domains);
  if (!selectedDomain || !state.registry.domains[selectedDomain]) selectedDomain = domainIds[0] || null;
  render();
}
`
}
