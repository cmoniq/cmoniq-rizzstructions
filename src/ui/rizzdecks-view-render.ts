/**
 * Option A shell & tab HTML renderer for the dedicated Rizzdecks inspect-and-edit workbench:
 * 2-Pane Master-Detail (`Tool Rizzdecks` + `Shared Rizzdecks` left, Tabbed Deck Inspector right:
 * `Slices & Triggers`, `Conditions`, `Pairings`, `Compiled Preview`).
 */
export const RIZZDECKS_RENDER_VIEW = `
function rizzdeckCatalog() {
  const decks = Array.isArray(RIZZDECKS.decks) ? RIZZDECKS.decks : [];
  const reportByTool = new Map((RIZZDECKS.tools || []).map((t) => [t.tool, t]));
  const items = decks.map((deck) => {
    const report = reportByTool.get(deck.tool) || null;
    const deliveries = report ? report.rizzes.reduce((sum, r) => sum + (r.deliveries || 0), 0) : 0;
    return { id: deck.id, tool: deck.tool, kind: deck.kind, deck, report, deliveries };
  });
  const seenTools = new Set(decks.filter((d) => d.kind === "tool").map((d) => d.tool));
  for (const report of (RIZZDECKS.tools || [])) {
    if (seenTools.has(report.tool)) continue;
    const deliveries = report.rizzes.reduce((sum, r) => sum + (r.deliveries || 0), 0);
    items.push({ id: "compiled:" + report.tool, tool: report.tool, kind: "tool", deck: null, report, deliveries });
  }
  return items;
}

function rizzdeckSummaryLine(item) {
  if (!item.deck) {
    const count = item.report ? item.report.rizzes.length : 0;
    return count ? count + " compiled messages" : "no rizzdeck";
  }
  const doc = item.deck.document || {};
  const skills = (doc.skills || []).length;
  const reminders = (doc.reminders || []).length;
  const instructions = (doc.conditionalInstructions || []).length;
  const conds = Object.keys(doc.conditions || {}).length;
  const parts = [];
  if (skills) parts.push(skills + " skill" + (skills === 1 ? "" : "s"));
  if (reminders) parts.push(reminders + " rem");
  if (instructions) parts.push(instructions + " inst");
  if (conds) parts.push(conds + " cond");
  if (!parts.length) parts.push("empty deck");
  return parts.join(" · ");
}

function renderDeckMasterRow(item, selected) {
  const isDirty = item.deck && RIZZDECKS.dirtyIds.has(item.deck.id);
  const badge = item.deliveries > 0
    ? '<span class="lc-count"' + (selected ? ' data-tone="accent"' : "") + ">" + item.deliveries + "×</span>"
    : (isDirty ? '<span class="lc-count" data-tone="warn">•</span>' : "");
  return '<button type="button" class="lc-row rizzdeck-list-item" role="option" data-rd-select="' + esc(item.id) + '" aria-selected="' + (selected ? "true" : "false") + '" aria-current="' + (selected ? "true" : "false") + '">'
    + '<span class="lc-row-main"><span class="lc-row-name">' + esc(item.tool) + (isDirty ? " *" : "") + "</span>"
    + '<span class="lc-row-detail">' + esc(rizzdeckSummaryLine(item)) + "</span></span>"
    + badge + "</button>";
}

function renderDeckSlicesTab(item) {
  if (!item.deck) {
    const rizzes = item.report ? item.report.rizzes : [];
    return rizzes.length
      ? '<p class="lc-small-print">Compiled rizzplay entries (no editable source rizzdeck.json on disk for this tool).</p>' + rizzes.map(renderRizz).join("")
      : '<div class="lc-empty-state"><h3>No rizzdeck for ' + esc(item.tool) + '</h3><p>This registered tool has no rizzdeck.json or compiled rizzplay yet.</p></div>';
  }
  const doc = item.deck.document || {};
  const skills = Array.isArray(doc.skills) ? doc.skills : [];
  const reminders = Array.isArray(doc.reminders) ? doc.reminders : [];
  const instructions = Array.isArray(doc.conditionalInstructions) ? doc.conditionalInstructions : [];
  const condNames = Object.keys(doc.conditions || {}).sort();
  const reportById = new Map(((item.report && item.report.rizzes) || []).map((r) => [r.id, r]));

  let html = skills.map((sk, idx) =>
    renderEditableSkillCard(item.deck, sk, idx, reportById.get("rizzplay:" + item.tool + ":skill:" + sk.id), condNames),
  ).join("");
  html += reminders.map((rem, idx) =>
    renderEditablePromptCard(item.deck, "reminder", rem, idx, reportById.get("rizzplay:" + item.tool + ":reminder:" + rem.id), condNames),
  ).join("");
  html += instructions.map((inst, idx) =>
    renderEditablePromptCard(item.deck, "instruction", inst, idx, reportById.get("rizzplay:" + item.tool + ":instruction:" + inst.id), condNames),
  ).join("");

  if (!html) {
    html = '<div class="lc-empty-state"><h3>Empty rizzdeck</h3><p>Add a skill or reminder above to start authoring slices and triggers.</p></div>';
  }
  if (item.report && item.report.rizzes.length) {
    html += '<details class="lc-disclosure prompt-forms"><summary>Stored rizzplay deliveries &amp; surface variants (' + item.report.rizzes.length + ')</summary>'
      + '<div class="lc-disclosure-body">' + item.report.rizzes.map(renderRizz).join("") + "</div></details>";
  }
  return html;
}

function renderDeckConditionsTab(item) {
  if (!item.deck) return '<div class="lc-empty-state"><h3>No source conditions</h3><p>Compiled-only tools do not carry an editable rizzdeck.json conditions map.</p></div>';
  const doc = item.deck.document || {};
  const entries = Object.entries(doc.conditions || {});
  const rows = entries.length
    ? '<div class="lc-row-list">' + entries.map(([name, pred]) =>
        '<div class="lc-row skill-trigger-row" data-rd-cond="' + esc(name) + '">'
        + '<div class="row row-gap"><strong class="lc-mono">' + esc(name) + '</strong>'
        + '<div class="card-actions"><button type="button" class="lc-button lc-button-small lc-button-danger rd-cond-del">Remove</button></div></div>'
        + '<div class="lc-field"><label class="lc-field-label">Predicate JSON</label>'
        + '<textarea class="lc-input lc-mono rd-cond-json">' + esc(JSON.stringify(pred, null, 2)) + "</textarea></div>"
        + "</div>").join("") + "</div>"
    : '<p class="lc-small-print">No named conditions declared in this deck.</p>';

  return '<div class="row row-gap"><strong>Named Conditions (' + entries.length + ')</strong>'
    + '<div class="card-actions">'
    + '<input type="text" class="lc-input field-id" id="rdNewCondName" placeholder="newConditionName" aria-label="New condition name" />'
    + '<button type="button" class="lc-button lc-button-small" id="rdAddCondBtn">+ Add Condition</button>'
    + "</div></div>"
    + rows
    + '<details class="lc-disclosure row-top"><summary>Config defaults (JSON)</summary><div class="lc-disclosure-body">'
    + '<div class="lc-field"><label class="lc-field-label">configDefaults</label>'
    + '<textarea class="lc-input lc-mono" id="rdConfigDefaults">' + esc(JSON.stringify(doc.configDefaults || {}, null, 2)) + "</textarea></div>"
    + "</div></details>";
}

function pairingsListFor(item) {
  if (item.report && Array.isArray(item.report.pairings) && item.report.pairings.length) return item.report.pairings;
  if (item.deck && Array.isArray(item.deck.verifiedPairings)) return item.deck.verifiedPairings;
  return [];
}

function renderDeckPairingsTab(item) {
  const report = item.report;
  const linksHtml = report
    ? rizzLinks("Reacted to by", report.reactedToBy) + rizzLinks("Mentioned by", report.mentionedBy)
    : "";
  const verifiedList = pairingsListFor(item);
  const arrows = { both: " ↔ ", to: " → ", from: " ← " };
  const verifiedHtml = verifiedList.length
    ? '<div class="lc-row-list">' + verifiedList.map((p) =>
        '<div class="lc-row"><div class="lc-row-main"><span class="lc-row-name">' + esc(item.tool + arrows[p.direction] + p.tool) + "</span>"
        + '<span class="lc-row-detail">' + p.gains.map(({ from, gain }) => esc(from + ": " + gain)).join(" · ") + "</span></div></div>").join("") + "</div>"
    : '<p class="lc-small-print">No verified pairings recorded for ' + esc(item.tool) + ".</p>";

  let editHtml = "";
  if (item.deck && item.deck.brandEditable) {
    const comps = item.deck.companions || [];
    editHtml = '<div class="row row-top row-gap"><strong>Editable Brand Companions (' + comps.length + ')</strong>'
      + '<span class="lc-small-print">Saved atomically to cmoniq-brands/' + esc(item.tool) + '.json</span>'
      + '<div class="card-actions"><button type="button" class="lc-button lc-button-small" id="rdAddPairingBtn">+ Add Pairing</button></div></div>'
      + (comps.length
        ? '<div class="lc-row-list">' + comps.map((c, idx) =>
            '<div class="lc-row skill-trigger-row" data-rd-pair-idx="' + idx + '">'
            + '<div class="grid-2 row-gap">'
            + '<div class="lc-field"><label class="lc-field-label">Companion tool</label><input type="text" class="lc-input rd-pair-tool" value="' + esc(c.tool) + '" /></div>'
            + '<div class="row"><div class="card-actions"><button type="button" class="lc-button lc-button-small lc-button-danger rd-pair-del">Remove</button></div></div>'
            + "</div>"
            + '<div class="lc-field row-gap"><label class="lc-field-label">Gain</label><input type="text" class="lc-input rd-pair-gain" value="' + esc(c.gain) + '" /></div>'
            + '<div class="lc-field"><label class="lc-field-label">Detail (optional)</label><textarea class="lc-input rd-pair-detail">' + esc(c.detail || "") + "</textarea></div>"
            + "</div>").join("") + "</div>"
        : '<p class="lc-small-print">No companion pairings in brand file yet.</p>');
  } else {
    editHtml = '<p class="lc-small-print row-top">Brand companion editing is available for tool decks with a workspace cmoniq-brands JSON file.</p>';
  }
  return linksHtml + '<h3 class="row-gap">Verified Pairings (' + verifiedList.length + ")</h3>" + verifiedHtml + editHtml;
}

function renderDeckPreviewTab(item) {
  if (!item.deck) return '<div class="lc-empty-state"><h3>Live compile unavailable</h3><p>Only rizzdecks with a source rizzdeck.json can be live-compiled.</p></div>';
  const prev = RIZZDECKS.previewById[item.deck.id];
  const mode = RIZZDECKS.previewFormat || "skill";
  const skills = prev && prev.ok && Array.isArray(prev.skills) ? prev.skills : [];
  let chosenSkillId = RIZZDECKS.previewSkillId;
  if (skills.length && !skills.some((s) => s.skillId === chosenSkillId)) chosenSkillId = skills[0].skillId;

  let bodyHtml = renderLoadingHtml("Compiling live preview via rizzler…", false);
  if (prev && !prev.loading && !prev.ok) {
    bodyHtml = '<div class="lc-explain-box bad" role="alert"><p><span class="lc-explain-label">Validation failed</span>' + esc(prev.error || "Unknown error") + "</p></div>";
  } else if (prev && !prev.loading && prev.ok) {
    const outText = mode === "rizzplay"
      ? JSON.stringify(prev.rizzplay, null, 2)
      : ((skills.find((s) => s.skillId === chosenSkillId) || skills[0])?.content || "(no active skills compiled)");
    bodyHtml = '<div class="row row-gap">'
      + '<span class="lc-meta-chip"><strong>Hash</strong>' + esc((prev.inputHash || "").slice(0, 12)) + "</span>"
      + '<span class="lc-meta-chip"><strong>Skills</strong>' + skills.length + "</span>"
      + '<span class="lc-meta-chip"><strong>Compiler</strong>rizzler</span>'
      + "</div>"
      + '<pre class="lc-text-well is-wrapped rizzdecks-preview-pre">' + esc(outText) + "</pre>";
  }

  return '<div class="row row-gap rizzdecks-preview-controls">'
    + '<div class="lc-segmented" role="group" aria-label="Compiled output format">'
    + '<button type="button" class="lc-seg-btn rd-prev-fmt" data-fmt="skill" aria-pressed="' + (mode === "skill" ? "true" : "false") + '">SKILL.md</button>'
    + '<button type="button" class="lc-seg-btn rd-prev-fmt" data-fmt="rizzplay" aria-pressed="' + (mode === "rizzplay" ? "true" : "false") + '">rizzplay.json</button>'
    + "</div>"
    + (mode === "skill" && skills.length > 1
      ? '<select class="lc-input field-select" id="rdPrevSkill" aria-label="Compiled skill">'
        + skills.map((s) => '<option value="' + esc(s.skillId) + '"' + (s.skillId === chosenSkillId ? " selected" : "") + ">" + esc(s.skillId) + "</option>").join("")
        + "</select>"
      : "")
    + '<button type="button" class="lc-button lc-button-small" id="rdRecompileBtn">Recompile</button>'
    + "</div>"
    + bodyHtml;
}

function renderRizzdecksWorkbench() {
  const all = rizzdeckCatalog();
  const toolItems = all.filter((i) => i.kind === "tool");
  const sharedItems = all.filter((i) => i.kind === "shared");
  const filter = RIZZDECKS.scopeFilter || "all";
  const visible = filter === "tool" ? toolItems : (filter === "shared" ? sharedItems : all);
  if (!visible.length) {
    return '<div class="lc-empty-state"><h3>No rizzdecks found</h3><p>No tool or shared rizzdecks were discovered in this workspace.</p></div>';
  }
  if (RIZZDECKS.pendingDeepLink) {
    const wanted = RIZZDECKS.pendingDeepLink;
    const hit = all.find((i) => i.id === wanted || i.tool === wanted);
    if (hit) RIZZDECKS.selectedId = hit.id;
    RIZZDECKS.pendingDeepLink = null;
  }
  const selected = visible.find((i) => i.id === RIZZDECKS.selectedId) || visible[0];
  RIZZDECKS.selectedId = selected.id;
  const innerTab = RIZZDECKS.innerTab || "slices";
  const prev = selected.deck ? RIZZDECKS.previewById[selected.deck.id] : null;
  const isDirty = selected.deck && RIZZDECKS.dirtyIds.has(selected.deck.id);

  const statusTag = !selected.deck
    ? '<span class="lc-telemetry-tag st-quiet"><span class="lc-telemetry-led"></span>read-only</span>'
    : (prev && prev.loading)
      ? '<span class="lc-telemetry-tag st-unimplemented"><span class="lc-telemetry-led"></span>compiling…</span>'
      : (prev && !prev.ok)
        ? '<span class="lc-telemetry-tag st-drifted"><span class="lc-telemetry-led"></span>validation error</span>'
        : isDirty
          ? '<span class="lc-telemetry-tag st-stale"><span class="lc-telemetry-led"></span>unsaved edits</span>'
          : '<span class="lc-telemetry-tag st-aligned"><span class="lc-telemetry-led"></span>compiled clean</span>';

  const masterListHtml =
    (filter !== "shared" && toolItems.length
      ? '<div class="rizzdecks-group-head"><span class="lc-group-label">Tool Rizzdecks (' + toolItems.length + ')</span></div>'
        + '<div class="lc-row-list">' + toolItems.map((i) => renderDeckMasterRow(i, i.id === selected.id)).join("") + "</div>"
      : "")
    + (filter !== "tool" && sharedItems.length
      ? '<div class="rizzdecks-group-head"><span class="lc-group-label">Shared Rizzdecks (' + sharedItems.length + ')</span></div>'
        + '<div class="lc-row-list">' + sharedItems.map((i) => renderDeckMasterRow(i, i.id === selected.id)).join("") + "</div>"
      : "");

  const doc = selected.deck ? selected.deck.document : {};
  const entryCount = selected.deck
    ? ((doc.skills || []).length + (doc.reminders || []).length + (doc.conditionalInstructions || []).length)
    : (selected.report ? selected.report.rizzes.length : 0);
  const condCount = selected.deck ? Object.keys(doc.conditions || {}).length : 0;
  const pairingCount = Math.max(
    pairingsListFor(selected).length,
    selected.deck && Array.isArray(selected.deck.companions) ? selected.deck.companions.length : 0,
  );

  const tabBody = innerTab === "conditions"
    ? renderDeckConditionsTab(selected)
    : innerTab === "pairings"
      ? renderDeckPairingsTab(selected)
      : innerTab === "preview"
        ? renderDeckPreviewTab(selected)
        : renderDeckSlicesTab(selected);

  return '<div class="row row-gap rizzdecks-toolbar">'
    + '<div class="lc-segmented" role="group" aria-label="Filter rizzdecks">'
    + '<button type="button" class="lc-seg-btn rd-scope-btn" data-scope="all" aria-pressed="' + (filter === "all" ? "true" : "false") + '">All (' + all.length + ")</button>"
    + '<button type="button" class="lc-seg-btn rd-scope-btn" data-scope="tool" aria-pressed="' + (filter === "tool" ? "true" : "false") + '">Tools (' + toolItems.length + ")</button>"
    + '<button type="button" class="lc-seg-btn rd-scope-btn" data-scope="shared" aria-pressed="' + (filter === "shared" ? "true" : "false") + '">Shared (' + sharedItems.length + ")</button>"
    + "</div>"
    + '<span class="lc-small-print lc-pane-hide">Select a tool or shared rizzdeck to edit slices, triggers, conditions, and pairings — then click Save &amp; Apply.</span>'
    + "</div>"
    + '<div class="rizzdecks-workbench' + (typeof detailFocusMode !== "undefined" && detailFocusMode ? " is-detail-focus" : "") + '">'
    + '<aside class="lc-panel rizzdecks-master"><div class="lc-panel-head"><h2>Rizzdecks</h2><span class="lc-count">' + visible.length + '</span></div>'
    + '<div class="rizzdecks-list" role="listbox" aria-label="Rizzdecks">' + masterListHtml + "</div></aside>"
    + '<section class="lc-panel rizzdecks-detail">'
    + '<div class="lc-panel-head rizzdecks-deck-head">'
    + '<div class="row"><button type="button" class="lc-button lc-button-small master-back-btn" id="rdAllItemsBtn">All items</button><h2>' + esc(selected.tool) + '</h2><span class="lc-kind-badge is-quiet">' + esc(selected.deck ? selected.kind + " deck" : "compiled only") + "</span>" + statusTag + "</div>"
    + (selected.deck
      ? '<div class="card-actions">'
        + '<button type="button" class="lc-button lc-button-small" id="rdAddSkillBtn">+ Skill</button>'
        + '<button type="button" class="lc-button lc-button-small" id="rdAddReminderBtn">+ Reminder</button>'
        + '<button type="button" class="lc-button lc-button-small" id="rdValidateBtn">Validate</button>'
        + "</div>"
      : "")
    + "</div>"
    + '<div class="lc-window-tabs rizzdecks-inner-tabs" role="tablist" aria-label="Deck sections">'
    + '<button type="button" class="lc-win-tab rd-inner-tab" data-tab="slices" role="tab" aria-selected="' + (innerTab === "slices" ? "true" : "false") + '">Slices &amp; Triggers (' + entryCount + ")</button>"
    + '<button type="button" class="lc-win-tab rd-inner-tab" data-tab="conditions" role="tab" aria-selected="' + (innerTab === "conditions" ? "true" : "false") + '">Conditions (' + condCount + ")</button>"
    + '<button type="button" class="lc-win-tab rd-inner-tab" data-tab="pairings" role="tab" aria-selected="' + (innerTab === "pairings" ? "true" : "false") + '">Pairings (' + pairingCount + ")</button>"
    + '<button type="button" class="lc-win-tab rd-inner-tab" data-tab="preview" role="tab" aria-selected="' + (innerTab === "preview" ? "true" : "false") + '">Compiled Preview</button>'
    + "</div>"
    + '<div class="lc-panel-body">' + tabBody + "</div>"
    + "</section></div>";
}
`
