/**
 * The tab "Rizzdecks" of the studio, as the browser sees it: every rizz of every rizzdeck with
 * the moment it comes, its deliveries and the Cmoniq tools it concerns. The tab only reads.
 */
export const RIZZDECKS_VIEW = `
const RIZZDECKS = { tools: null, error: "", loading: false };

/** Read the report; the tab is drawn again when the answer is there. */
async function loadRizzdecks() {
  if (RIZZDECKS.loading) return;
  RIZZDECKS.loading = true;
  try {
    const response = await fetch("/api/rizzdecks");
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.error || "The studio answered " + response.status + ".");
    RIZZDECKS.tools = answer.tools;
    RIZZDECKS.error = "";
  } catch (error) {
    RIZZDECKS.error = String(error && error.message ? error.message : error);
  }
  RIZZDECKS.loading = false;
  if (activeTab === "rizzdecks") render();
}

/** A setting exactly as the rizzplay holds it: a text as it is, everything else as JSON. */
function rizzSetting(label, value) {
  if (value === undefined) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return '<div class="ro-row"><span class="lc-field-label">' + esc(label) + '</span><pre class="lc-text-well is-wrapped ro-pre">' + esc(text) + "</pre></div>";
}

function rizzLinks(label, names) {
  if (!names.length) return "";
  return '<div class="ro-row"><span class="lc-field-label">' + esc(label) + '</span><span class="ro-value">' + esc(names.join(", ")) + "</span></div>";
}

/** The verified pairings of a tool: the arrow shows which tool names the other. */
function rizzPairings(tool, pairings) {
  if (!pairings.length) return "";
  const arrows = { both: " ↔ ", to: " → ", from: " ← " };
  return '<details class="lc-disclosure prompt-forms" data-pairings="' + esc(tool) + '"><summary>Verified pairings (' + pairings.length + ")</summary><div class=\\"lc-disclosure-body\\">"
    + pairings.map((pairing) =>
      '<div class="ro-row"><span class="lc-field-label">' + esc(tool + arrows[pairing.direction] + pairing.tool) + '</span><span class="ro-value">'
      + pairing.gains.map(({ from, gain }) => "<strong>" + esc(from) + ":</strong> " + esc(gain)).join("<br>")
      + "</span></div>").join("")
    + "</div></details>";
}

function deliveriesText(rizz) {
  if (!rizz.deliveries) return "never";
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
    + '<span class="lc-small-print">' + esc(deliveriesText(rizz)) + "</span></summary><div class=\\"lc-fold-card-body\\">"
    + rizzSetting("Id", rizz.id)
    + rizzLinks("Reacts to", rizz.reactsTo)
    + rizzLinks("Mentions", rizz.mentions)
    + rizz.variants.map((variant) => renderRizzVariant(variant, rizz.variants.length > 1)).join("")
    + "</div></details>";
}

function renderRizzdecks() {
  if (RIZZDECKS.error) return '<div class="lc-card studio-card">The rizzdecks could not be read: ' + esc(RIZZDECKS.error) + "</div>";
  if (!RIZZDECKS.tools) {
    loadRizzdecks();
    return '<div class="lc-card studio-card lc-small-print">Reading the rizzdecks and the deliveries…</div>';
  }
  return '<p class="lc-small-print">The messages belong to the rizzdecks of the tools: change a message in its rizzdeck. '
    + "The deliveries are counted in the kept histories; &quot;Mentions&quot; is only a name in the text.</p>"
    + RIZZDECKS.tools.map((entry) =>
      '<section class="ro-section" data-rizzdeck="' + esc(entry.tool) + '"><h2>' + esc(entry.tool)
      + ' <span class="lc-small-print">' + (entry.rizzes.length ? entry.rizzes.length + " messages" : "no rizzdeck") + "</span></h2>"
      + rizzLinks("Reacted to by", entry.reactedToBy)
      + rizzLinks("Mentioned by", entry.mentionedBy)
      + rizzPairings(entry.tool, entry.pairings)
      + entry.rizzes.map(renderRizz).join("")
      + "</section>").join("");
}
`
