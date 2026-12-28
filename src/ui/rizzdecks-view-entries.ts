/**
 * Editable skill, reminder, conditional-instruction, and trigger card renderers for the
 * Option A Rizzdecks workbench (`Slices & Triggers` inner tab).
 */
export const RIZZDECKS_ENTRIES_VIEW = `
function rizzTriggerFieldsHtml(trigger, scopeAttr, tIdx) {
  return '<div class="lc-row skill-trigger-row" ' + scopeAttr + ' data-rd-tidx="' + tIdx + '">'
    + '<div class="row row-gap"><strong>Trigger ' + (tIdx + 1) + '</strong>'
    + '<div class="card-actions"><button type="button" class="lc-button lc-button-small lc-button-danger rd-del-trigger">Remove</button></div></div>'
    + '<div class="grid-2">'
    + '<div class="lc-field"><label class="lc-field-label">Tools (CSV)</label><input type="text" class="lc-input rd-t-tools" value="' + esc(listToCsv(trigger.tools || [])) + '" /></div>'
    + '<div class="lc-field"><label class="lc-field-label">Path contains (CSV)</label><input type="text" class="lc-input rd-t-paths" value="' + esc(listToCsv(trigger.pathContains || [])) + '" /></div>'
    + '<div class="lc-field"><label class="lc-field-label">Command matches (regex)</label><input type="text" class="lc-input rd-t-command" value="' + esc(trigger.commandMatches || "") + '" /></div>'
    + '<div class="lc-field"><label class="lc-field-label">Output matches (regex)</label><input type="text" class="lc-input rd-t-output" value="' + esc(trigger.outputMatches || "") + '" /></div>'
    + '<div class="lc-field"><label class="lc-field-label">Prompt matches (regex)</label><input type="text" class="lc-input rd-t-prompt" value="' + esc(trigger.promptMatches || "") + '" /></div>'
    + '<div class="lc-field"><label class="lc-field-label">Request matches (regex)</label><input type="text" class="lc-input rd-t-request" value="' + esc(trigger.requestMatches || "") + '" /></div>'
    + "</div></div>";
}

function conditionSelectOptions(condNames, currentPred) {
  const activeName = currentPred && currentPred.condition && currentPred.condition.name ? currentPred.condition.name : "";
  const isCustom = Boolean(currentPred && !activeName);
  let html = '<option value=""' + (!currentPred ? " selected" : "") + ">(always included)</option>";
  for (const name of condNames) {
    html += '<option value="cond:' + esc(name) + '"' + (activeName === name ? " selected" : "") + ">condition: " + esc(name) + "</option>";
  }
  if (isCustom) html += '<option value="__custom__" selected>(custom predicate JSON)</option>';
  return html;
}

function renderEditableSkillCard(deck, skill, sIdx, reportRizz, condNames) {
  const entryKey = "skill:" + skill.id;
  const open = RIZZDECKS.openEntryKey === entryKey;
  const sections = Array.isArray(skill.sections) ? skill.sections : [];
  const flatSlices = [];
  sections.forEach((sec, secIdx) => {
    (sec.slices || []).forEach((sl, slIdx) => {
      flatSlices.push({ secIdx, slIdx, sec, sl });
    });
  });
  let activeSliceIdx = Number(RIZZDECKS.selectedSliceBySkill[skill.id] || 0);
  if (activeSliceIdx < 0 || activeSliceIdx >= flatSlices.length) activeSliceIdx = 0;
  const activeSlice = flatSlices[activeSliceIdx] || null;
  const rp = skill.rizzplay || { priority: "normal", triggers: [], forms: { brief: "", nudge: "" } };
  const triggers = Array.isArray(rp.triggers) ? rp.triggers : [];
  const deliv = reportRizz ? deliveriesText(reportRizz) : "never";

  const slicesListHtml = flatSlices.length
    ? '<div class="lc-row-list">' + flatSlices.map((ref, idx) => {
        const isSel = idx === activeSliceIdx;
        const guard = ref.sl.when && ref.sl.when.condition ? "when " + ref.sl.when.condition.name : (ref.sl.when ? "conditional" : "always included");
        return '<div class="lc-row rizzdeck-slice-row" data-rd-sidx="' + sIdx + '" data-rd-slice-flat="' + idx + '"' + (isSel ? ' aria-current="true"' : "") + '>'
          + '<button type="button" class="lc-text-button rizzdeck-slice-pick" data-rd-pick-slice="' + idx + '">'
          + '<span class="lc-row-name">' + esc(ref.sec.heading || ref.sec.id) + "</span>"
          + '<span class="lc-row-detail">' + esc(ref.sl.file + " · " + guard) + "</span></button>"
          + '<div class="card-actions">'
          + '<button type="button" class="lc-button lc-button-small rd-slice-up" title="Move slice up">↑</button>'
          + '<button type="button" class="lc-button lc-button-small rd-slice-down" title="Move slice down">↓</button>'
          + '<button type="button" class="lc-button lc-button-small lc-button-danger rd-slice-del" title="Remove slice">Remove</button>'
          + "</div></div>";
      }).join("") + "</div>"
    : '<p class="lc-small-print">No slices yet.</p>';

  const activeSliceEditor = activeSlice
    ? '<div class="rizzdeck-slice-editor" data-rd-sidx="' + sIdx + '" data-rd-sec="' + activeSlice.secIdx + '" data-rd-sl="' + activeSlice.slIdx + '">'
      + '<div class="grid-2 row-gap">'
      + '<div class="lc-field"><label class="lc-field-label">Section heading</label><input type="text" class="lc-input rd-sec-heading" value="' + esc(activeSlice.sec.heading || activeSlice.sec.id) + '" /></div>'
      + '<div class="lc-field"><label class="lc-field-label">Slice guard (when)</label><select class="lc-input rd-sl-when">' + conditionSelectOptions(condNames, activeSlice.sl.when) + "</select></div>"
      + "</div>"
      + '<div class="lc-field row-gap"><label class="lc-field-label">Slice markdown — ' + esc(activeSlice.sl.file) + '</label>'
      + '<textarea class="lc-input rizzdecks-slice-area rd-sl-markdown">' + esc((deck.files || {})[activeSlice.sl.file] || "") + "</textarea></div>"
      + "</div>"
    : "";

  const triggersHtml = triggers.length
    ? '<div class="lc-row-list">' + triggers.map((t, idx) => rizzTriggerFieldsHtml(t, 'data-rd-sidx="' + sIdx + '"', idx)).join("") + "</div>"
    : '<p class="lc-small-print">No skill triggers configured.</p>';

  return '<details class="lc-fold-card ro-card" data-rd-entry="' + esc(entryKey) + '" data-rd-sidx="' + sIdx + '"' + (open ? " open" : "") + '>'
    + "<summary><strong>" + esc(skill.title || skill.id) + '</strong> <span class="lc-kind-badge is-quiet">skill</span> '
    + '<span class="lc-small-print">' + esc((rp.priority || "normal") + " · " + flatSlices.length + " slice" + (flatSlices.length === 1 ? "" : "s") + " · " + deliv) + '</span></summary>'
    + '<div class="lc-fold-card-body rizzdeck-entry-body">'
    + '<div class="grid-2 row-gap">'
    + '<div class="lc-field"><label class="lc-field-label">Skill title</label><input type="text" class="lc-input rd-sk-title" value="' + esc(skill.title || "") + '" /></div>'
    + '<div class="lc-field"><label class="lc-field-label">Priority</label><select class="lc-input rd-sk-priority">'
    + ["critical", "high", "normal", "low"].map((p) => '<option value="' + p + '"' + ((rp.priority || "normal") === p ? " selected" : "") + ">" + p + "</option>").join("")
    + "</select></div></div>"
    + '<div class="lc-field row-gap"><label class="lc-field-label">Description (base)</label><textarea class="lc-input rd-sk-desc">' + esc((skill.description && skill.description.base) || "") + "</textarea></div>"
    + '<div class="row row-gap"><label class="lc-check-row"><input type="checkbox" class="rd-sk-always"' + (rp.always ? " checked" : "") + ' /><span>Always inject (no trigger needed)</span></label>'
    + '<div class="card-actions"><button type="button" class="lc-button lc-button-small rd-add-slice">+ Add Slice</button></div></div>'
    + slicesListHtml + activeSliceEditor
    + '<details class="lc-disclosure prompt-forms"><summary>Triggers (' + triggers.length + ') &amp; Brief / Nudge forms</summary><div class="lc-disclosure-body">'
    + '<div class="row row-gap"><strong>Triggers</strong><div class="card-actions"><button type="button" class="lc-button lc-button-small rd-sk-add-trigger">+ Add Trigger</button></div></div>'
    + triggersHtml
    + '<div class="grid-2 row-top">'
    + '<div class="lc-field"><label class="lc-field-label">Brief form</label><textarea class="lc-input rd-sk-brief">' + esc((rp.forms && rp.forms.brief) || "") + "</textarea></div>"
    + '<div class="lc-field"><label class="lc-field-label">Nudge form</label><textarea class="lc-input rd-sk-nudge">' + esc((rp.forms && rp.forms.nudge) || "") + "</textarea></div>"
    + "</div></div></details>"
    + "</div></details>";
}

function renderEditablePromptCard(deck, kind, entry, idx, reportRizz, condNames) {
  const title = kind === "reminder" ? entry.title : entry.label;
  const entryKey = kind + ":" + entry.id;
  const open = RIZZDECKS.openEntryKey === entryKey;
  const deliv = reportRizz ? deliveriesText(reportRizz) : "never";
  const fullFile = entry.forms && entry.forms.fullFile ? entry.forms.fullFile : "";
  const fullText = fullFile ? ((deck.files || {})[fullFile] || "") : "";
  const onVal = Array.isArray(entry.on) ? entry.on.join(", ") : (entry.on || "");
  const triggerJson = entry.trigger ? JSON.stringify(entry.trigger, null, 2) : "";
  const untilVal = typeof entry.until === "string" ? entry.until : (entry.until ? JSON.stringify(entry.until) : "");

  return '<details class="lc-fold-card ro-card" data-rd-entry="' + esc(entryKey) + '" data-rd-pkind="' + kind + '" data-rd-pidx="' + idx + '"' + (open ? " open" : "") + '>'
    + "<summary><strong>" + esc(title || entry.id) + '</strong> <span class="lc-kind-badge is-quiet">' + esc(kind) + "</span> "
    + '<span class="lc-small-print">' + esc((entry.priority || "normal") + " · " + deliv) + '</span></summary>'
    + '<div class="lc-fold-card-body rizzdeck-entry-body">'
    + '<div class="grid-2 row-gap">'
    + '<div class="lc-field"><label class="lc-field-label">' + (kind === "reminder" ? "Title" : "Label") + '</label><input type="text" class="lc-input rd-p-title" value="' + esc(title || "") + '" /></div>'
    + '<div class="lc-field"><label class="lc-field-label">Priority</label><select class="lc-input rd-p-priority">'
    + ["critical", "high", "normal", "low"].map((p) => '<option value="' + p + '"' + ((entry.priority || "normal") === p ? " selected" : "") + ">" + p + "</option>").join("")
    + "</select></div>"
    + '<div class="lc-field"><label class="lc-field-label">Predicate guard (when)</label><select class="lc-input rd-p-when">' + conditionSelectOptions(condNames, entry.when) + "</select></div>"
    + '<div class="lc-field"><label class="lc-field-label">Events (on, CSV)</label><input type="text" class="lc-input rd-p-on" value="' + esc(onVal) + '" /></div>'
    + (kind === "reminder" ? '<div class="lc-field"><label class="lc-field-label">Situation</label><input type="text" class="lc-input rd-p-situation" value="' + esc(entry.situation || "") + '" /></div>' : "")
    + '<div class="lc-field"><label class="lc-field-label">Until (step-end / turn-end / scope-end / JSON)</label><input type="text" class="lc-input rd-p-until" value="' + esc(untilVal) + '" /></div>'
    + "</div>"
    + '<div class="lc-field row-gap"><label class="lc-field-label">Full prompt markdown — ' + esc(fullFile) + '</label>'
    + '<textarea class="lc-input rizzdecks-slice-area rd-p-full">' + esc(fullText) + "</textarea></div>"
    + '<details class="lc-disclosure prompt-forms"><summary>Trigger window JSON &amp; Brief / Nudge forms</summary><div class="lc-disclosure-body">'
    + '<div class="lc-field row-gap"><label class="lc-field-label">Trigger window (JSON object, optional)</label>'
    + '<textarea class="lc-input lc-mono rd-p-trigger">' + esc(triggerJson) + "</textarea></div>"
    + '<div class="grid-2">'
    + '<div class="lc-field"><label class="lc-field-label">Brief form</label><textarea class="lc-input rd-p-brief">' + esc((entry.forms && entry.forms.brief) || "") + "</textarea></div>"
    + '<div class="lc-field"><label class="lc-field-label">Nudge form</label><textarea class="lc-input rd-p-nudge">' + esc((entry.forms && entry.forms.nudge) || "") + "</textarea></div>"
    + "</div></div></details>"
    + '<div class="row row-top"><div class="card-actions"><button type="button" class="lc-button lc-button-small lc-button-danger rd-p-del">Remove ' + esc(kind) + "</button></div></div>"
    + "</div></details>";
}
`
