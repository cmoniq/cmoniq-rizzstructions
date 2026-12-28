/**
 * Zero-control read-only renderer for the `Rizzdecks` tab (`SRQ-RIZ-081`, `SRQ-RIZ-082`).
 *
 * Used whenever the studio runs in `view-only` mode (rendering zero `<input>`, `<textarea>`,
 * `<select>`, or `<button>` elements) or when a caller supplies only the compiled `{ tools }`
 * rizzplay report without editable deck sources.
 */
export const RIZZDECKS_READONLY_VIEW = `
/** A setting exactly as the rizzplay holds it: a text as it is, everything else as JSON. */
function rizzSetting(label, value) {
  if (value === undefined) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return '<div class="ro-row"><span class="lc-field-label">' + esc(label) + '</span><pre class="lc-text-well is-wrapped ro-pre">' + esc(text) + "</pre></div>";
}

function rizzLinks(label, names) {
  if (!names || !names.length) return "";
  return '<div class="ro-row"><span class="lc-field-label">' + esc(label) + '</span><span class="ro-value">' + esc(names.join(", ")) + "</span></div>";
}

/** The verified pairings of a tool: the arrow shows which tool names the other. */
function rizzPairings(tool, pairings) {
  if (!pairings || !pairings.length) return "";
  const arrows = { both: " ↔ ", to: " → ", from: " ← " };
  return '<details class="lc-disclosure prompt-forms" data-pairings="' + esc(tool) + '"><summary>Verified pairings (' + pairings.length + ')</summary><div class="lc-disclosure-body">'
    + pairings.map((pairing) =>
      '<div class="ro-row"><span class="lc-field-label">' + esc(tool + arrows[pairing.direction] + pairing.tool) + '</span><span class="ro-value">'
      + pairing.gains.map(({ from, gain }) => "<strong>" + esc(from) + ":</strong> " + esc(gain)).join("<br>")
      + "</span></div>").join("")
    + "</div></details>";
}

function deliveriesText(rizz) {
  if (!rizz || !rizz.deliveries) return "never";
  return rizz.deliveries + "×, last " + new Date(rizz.lastDeliveredAt).toLocaleString();
}

function renderRizzVariant(variant, several) {
  return '<div class="ro-form">'
    + (several ? rizzSetting("Surface", variant.surfaces.join(", ")) : "")
    + rizzSetting("Events", variant.events)
    + (variant.always ? rizzSetting("Trigger", "none: comes in every session") : rizzSetting("Trigger", variant.trigger))
    + rizzSetting("Conditions", variant.conditions)
    + rizzSetting("Follow-up action", variant.followUpAction)
    + rizzSetting("Until", variant.until)
    + rizzSetting("Priority", variant.priority)
    + rizzSetting("Priority when", variant.priorityWhen)
    + '<details class="lc-disclosure prompt-forms"><summary>Full, brief and nudge prompt</summary><div class="lc-disclosure-body">'
    + rizzSetting("Full", variant.forms.full)
    + rizzSetting("Brief", variant.forms.brief)
    + rizzSetting("Nudge", variant.forms.nudge)
    + "</div></details></div>";
}

function renderRizz(rizz) {
  return '<details class="lc-fold-card ro-card" data-rizz="' + esc(rizz.id) + '"><summary>'
    + "<strong>" + esc(rizz.title) + '</strong> <span class="lc-kind-badge is-quiet">' + esc(rizz.kind) + "</span> "
    + '<span class="lc-small-print">' + esc(deliveriesText(rizz)) + '</span></summary><div class="lc-fold-card-body">'
    + rizzSetting("Id", rizz.id)
    + rizzLinks("Reacts to", rizz.reactsTo)
    + rizzLinks("Mentions", rizz.mentions)
    + rizz.variants.map((variant) => renderRizzVariant(variant, rizz.variants.length > 1)).join("")
    + "</div></details>";
}

function renderReadOnlySourceDeck(deck) {
  const doc = deck.document || {};
  const skills = Array.isArray(doc.skills) ? doc.skills : [];
  const reminders = Array.isArray(doc.reminders) ? doc.reminders : [];
  const instructions = Array.isArray(doc.conditionalInstructions) ? doc.conditionalInstructions : [];
  const condEntries = Object.entries(doc.conditions || {});
  const summary = skills.length + " skills · " + reminders.length + " reminders · " + instructions.length + " instructions · " + condEntries.length + " conditions";
  const skillsHtml = skills.map((skill) => {
    const slices = (skill.sections || []).flatMap((sec) =>
      (sec.slices || []).map((sl) => ({ heading: sec.heading || sec.id, file: sl.file, text: (deck.files || {})[sl.file] || "" })),
    );
    return '<details class="lc-fold-card ro-card"><summary><strong>' + esc(skill.title || skill.id) + '</strong> <span class="lc-kind-badge is-quiet">skill</span> <span class="lc-small-print">' + esc((skill.rizzplay && skill.rizzplay.priority) || "normal") + " · " + slices.length + ' slices</span></summary><div class="lc-fold-card-body">'
      + rizzSetting("Id", skill.id)
      + rizzSetting("Description", skill.description && skill.description.base)
      + rizzSetting("Triggers", skill.rizzplay && skill.rizzplay.triggers)
      + slices.map((sl) => rizzSetting(sl.heading + " (" + sl.file + ")", sl.text)).join("")
      + "</div></details>";
  }).join("");
  const condHtml = condEntries.length
    ? '<details class="lc-disclosure prompt-forms"><summary>Conditions (' + condEntries.length + ')</summary><div class="lc-disclosure-body">'
      + condEntries.map(([name, pred]) => rizzSetting(name, pred)).join("")
      + "</div></details>"
    : "";
  return '<section class="ro-section" data-rizzdeck="' + esc(deck.tool) + '" data-deck-kind="' + esc(deck.kind) + '"><h2>' + esc(deck.tool)
    + ' <span class="lc-kind-badge is-quiet">' + esc(deck.kind) + ' deck</span> <span class="lc-small-print">' + esc(summary) + "</span></h2>"
    + condHtml
    + skillsHtml
    + "</section>";
}

function renderRizzdecksReadOnly() {
  const toolsHtml = (RIZZDECKS.tools || []).map((entry) =>
    '<section class="ro-section" data-rizzdeck="' + esc(entry.tool) + '"><h2>' + esc(entry.tool)
    + ' <span class="lc-small-print">' + (entry.rizzes.length ? entry.rizzes.length + " messages" : "no rizzdeck") + "</span></h2>"
    + rizzLinks("Reacted to by", entry.reactedToBy)
    + rizzLinks("Mentioned by", entry.mentionedBy)
    + rizzPairings(entry.tool, entry.pairings)
    + entry.rizzes.map(renderRizz).join("")
    + "</section>").join("");
  const sharedDecks = Array.isArray(RIZZDECKS.decks) ? RIZZDECKS.decks.filter((d) => d.kind === "shared") : [];
  const sharedHtml = sharedDecks.length
    ? '<div class="ro-section"><h3>Shared Rizzdecks (' + sharedDecks.length + ")</h3>" + sharedDecks.map(renderReadOnlySourceDeck).join("") + "</div>"
    : "";
  return '<p class="lc-small-print">The messages belong to the rizzdecks of the tools: change a message in its rizzdeck. '
    + 'The deliveries are counted in the kept histories; &quot;Mentions&quot; is only a name in the text.</p>'
    + toolsHtml + sharedHtml;
}
`
