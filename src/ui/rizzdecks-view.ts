/**
 * The tab "Rizzdecks" of the studio: Option A 2-Pane Master-Detail + Tabbed Deck Inspector in
 * editable mode, and zero-control read-only report in view-only mode (`SRQ-RIZ-081`, `SRQ-RIZ-082`).
 */
import { RIZZDECKS_ENTRIES_VIEW } from "./rizzdecks-view-entries.js"
import { RIZZDECKS_EVENTS_VIEW } from "./rizzdecks-view-events.js"
import { RIZZDECKS_READONLY_VIEW } from "./rizzdecks-view-readonly.js"
import { RIZZDECKS_RENDER_VIEW } from "./rizzdecks-view-render.js"

const RIZZDECKS_STATE_VIEW = `
const RIZZDECKS = {
  tools: null,
  decks: null,
  error: "",
  loading: false,
  scopeFilter: "all",
  selectedId: null,
  pendingDeepLink: null,
  innerTab: "slices",
  openEntryKey: null,
  selectedSliceBySkill: {},
  dirtyIds: new Set(),
  dirtyBrandIds: new Set(),
  previewById: {},
  previewFormat: "skill",
  previewSkillId: null,
};

function currentRizzdeck() {
  if (!Array.isArray(RIZZDECKS.decks)) return null;
  return RIZZDECKS.decks.find((d) => d.id === RIZZDECKS.selectedId) || null;
}

function markRizzdeckDirty(deck, includeBrand) {
  if (!deck) return;
  RIZZDECKS.dirtyIds.add(deck.id);
  if (includeBrand) RIZZDECKS.dirtyBrandIds.add(deck.id);
  if (typeof markDirty === "function") markDirty();
}

/** Read the rizzdecks report and editable deck sources; redraw when ready. */
let rizzdecksLoadSeq = 0;
async function loadRizzdecks(force) {
  if (RIZZDECKS.loading && !force) return;
  if (!force && RIZZDECKS.tools !== null) return;
  const seq = ++rizzdecksLoadSeq;
  RIZZDECKS.loading = true;
  if (force) {
    RIZZDECKS.tools = null;
    RIZZDECKS.decks = null;
    if (activeTab === "rizzdecks") render();
  }
  try {
    const response = await fetch("/api/rizzdecks");
    const answer = await response.json();
    if (seq !== rizzdecksLoadSeq) return;
    if (!response.ok) throw new Error(answer.error || "The studio answered " + response.status + ".");
    RIZZDECKS.tools = answer.tools || [];
    RIZZDECKS.decks = Array.isArray(answer.decks) ? answer.decks : null;
    RIZZDECKS.error = "";
  } catch (error) {
    if (seq !== rizzdecksLoadSeq) return;
    RIZZDECKS.error = String(error && error.message ? error.message : error);
  }
  RIZZDECKS.loading = false;
  if (activeTab === "rizzdecks") render();
}

let rizzdeckPreviewSeq = 0;
async function refreshRizzdeckPreview(deck) {
  if (!deck || typeof CSRF === "undefined") return;
  const seq = ++rizzdeckPreviewSeq;
  RIZZDECKS.previewById[deck.id] = { loading: true };
  if (activeTab === "rizzdecks") render();
  try {
    const res = await fetch("/api/rizzdecks/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": CSRF },
      body: JSON.stringify({ id: deck.id, document: deck.document, files: deck.files }),
    });
    const out = await res.json();
    if (seq !== rizzdeckPreviewSeq) return;
    RIZZDECKS.previewById[deck.id] = out;
    if (activeTab === "rizzdecks") render();
  } catch (err) {
    if (seq !== rizzdeckPreviewSeq) return;
    RIZZDECKS.previewById[deck.id] = { ok: false, error: String(err) };
    if (activeTab === "rizzdecks") render();
  }
}

function renderRizzdecks() {
  if (RIZZDECKS.error) return '<div class="lc-card studio-card">The rizzdecks could not be read: ' + esc(RIZZDECKS.error) + "</div>";
  if (!RIZZDECKS.tools || RIZZDECKS.loading) {
    if (!RIZZDECKS.loading) loadRizzdecks();
    return renderLoadingHtml("Loading rizzdecks and deliveries…", false);
  }
  const isViewOnly = typeof VIEW_ONLY !== "undefined" && VIEW_ONLY;
  if (isViewOnly || !Array.isArray(RIZZDECKS.decks)) return renderRizzdecksReadOnly();
  return renderRizzdecksWorkbench();
}

if (typeof window !== "undefined") {
  window.STUDIO_RIZZDECKS = {
    async persist() {
      if (!Array.isArray(RIZZDECKS.decks) || !RIZZDECKS.dirtyIds.size) return { ok: true, results: [] };
      const payload = RIZZDECKS.decks
        .filter((d) => RIZZDECKS.dirtyIds.has(d.id))
        .map((d) => ({
          id: d.id,
          document: d.document,
          files: d.files,
          ...(RIZZDECKS.dirtyBrandIds.has(d.id) ? { companions: d.companions } : {}),
        }));
      const res = await fetch("/api/rizzdecks/save", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": CSRF },
        body: JSON.stringify({ decks: payload }),
      });
      const out = await res.json();
      if (!res.ok || !out.ok) {
        const errMsg = out.error || "Rizzdeck save failed.";
        if (typeof showSaveError === "function") showSaveError(errMsg);
        else if (typeof showToast === "function") showToast(errMsg, "err");
        return { ok: false, error: errMsg };
      }
      RIZZDECKS.dirtyIds.clear();
      RIZZDECKS.dirtyBrandIds.clear();
      RIZZDECKS.previewById = {};
      await loadRizzdecks(true);
      return out;
    },
  };
}
`

export const RIZZDECKS_VIEW = [
  RIZZDECKS_READONLY_VIEW,
  RIZZDECKS_ENTRIES_VIEW,
  RIZZDECKS_RENDER_VIEW,
  RIZZDECKS_EVENTS_VIEW,
  RIZZDECKS_STATE_VIEW,
].join("\n")
