/**
 * The list of the prompts and the detail panel they share with the live view and the timeline.
 *
 * The list stands beside the live view and names every prompt of the session, so that the
 * mix can be read without the colour and without a pointer. The detail panel is one panel:
 * the list, the circles and the lanes of the timeline all select in it.
 *
 * The text of a delivery is fetched when the delivery is picked: the steps of a session
 * travel without their text, and only the picked delivery asks for its own.
 *
 * The model of the mix and the palette of the telemetry are in the script already — the
 * sessions panel puts the live view, which carries both, before this code.
 */
export const MIX_PANEL_VIEW = `
const MIX_PANEL = {
  picked: null,
  pickedSeq: null,
  body: null,
  prompt: null,
  limit: 50,
};

/** How many deliveries of a prompt are shown before the list asks for more. */
const MIX_DELIVERY_WINDOW = 50;

/** The markup of the tab: the live view, the list of the prompts and the detail panel. */
function renderMixPanel() {
  return [
    '<div class="mix-body">',
    '  <div class="lc-panel mix-canvas-frame">',
    '    <canvas id="mixCanvas" width="960" height="420"></canvas>',
    '  </div>',
    '  <div class="lc-panel mix-side">',
    '    <h3 class="lc-group-label mix-heading">Prompts of the session</h3>',
    '    <ul id="mixList" class="mix-list" aria-label="Prompts of the session"></ul>',
    '  </div>',
    '</div>',
    '<div id="mixDetail" class="lc-text-well mix-detail" aria-live="polite">No prompt chosen yet.</div>',
  ].join("\\n");
}

/**
 * Draw the list of the prompts.
 *
 * Every line names a prompt, its scope, its weight, its share of the weight of the session
 * and the steps that passed since its last delivery. The lines are buttons, so that the
 * list is reached with the keyboard.
 */
function mixDrawList() {
  const list = document.getElementById("mixList");
  if (!list) return;
  list.innerHTML = "";
  const prompts = MIX.prompts;
  const total = mixTotalWeight(prompts);
  const visible = mixVisibleCount();
  for (const prompt of prompts) {
    const steps = mixStepsSince(prompt, visible);
    const share = total > 0 ? Math.round((prompt.weight / total) * 1000) / 10 : 0;
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lc-row mix-line" + (MIX.selected === prompt.id ? " selected" : "");
    button.dataset.prompt = prompt.id;
    button.setAttribute("aria-pressed", MIX.selected === prompt.id ? "true" : "false");
    button.textContent =
      prompt.id +
      " · " + (prompt.scopeId || scopeColourOf(prompt.kind).label) +
      " · " + prompt.weight + " tokens" +
      " · " + share + "%" +
      " · " + steps + " steps since the last delivery";
    button.addEventListener("click", () => mixSelect(prompt.id));
    item.appendChild(button);
    list.appendChild(item);
  }
}

/**
 * Mark the selected prompt in the list, without drawing the list again.
 *
 * The list is the one view that follows every selection: drawing it again would take the
 * time of a redraw of the whole session for a click on one line.
 */
function mixUpdateListSelection() {
  const list = document.getElementById("mixList");
  if (!list) return;
  for (const item of list.children || []) {
    const button = item.children && item.children[0];
    if (!button) continue;
    const selected = button.dataset.prompt === MIX.selected;
    button.className = "lc-row mix-line" + (selected ? " selected" : "");
    button.setAttribute("aria-pressed", selected ? "true" : "false");
  }
}

/**
 * Draw the detail panel of the selected prompt.
 *
 * The panel shows the deliveries of the prompt — the step, the moment, the form, the
 * reason and the tokens — and the text, the follow up action and the work of the delivery
 * that was picked. A prompt with many deliveries shows a window of them; the rest stays
 * reachable through the control that follows the window.
 */
function mixDrawDetail() {
  const detail = document.getElementById("mixDetail");
  if (!detail) return;
  detail.innerHTML = "";
  MIX_PANEL.body = null;
  const prompt = MIX.allPrompts.find((entry) => entry.id === MIX.selected);
  if (!prompt) {
    detail.textContent = "No prompt chosen yet.";
    return;
  }
  if (MIX_PANEL.prompt !== prompt.id) {
    MIX_PANEL.prompt = prompt.id;
    MIX_PANEL.limit = MIX_DELIVERY_WINDOW;
  }
  const heading = document.createElement("div");
  heading.className = "lc-group-label mix-detail-heading";
  const evidenceNote = prompt.evidence === "selection-only"
    ? " · selection only (legacy)"
    : prompt.evidence === "mixed"
      ? " · mixed evidence (includes legacy selection-only)"
      : prompt.evidence === "unconfirmed-legacy"
        ? " · unconfirmed legacy"
        : "";
  heading.textContent = prompt.id + " · " + (prompt.scopeId || scopeColourOf(prompt.kind).label) + evidenceNote;
  detail.appendChild(heading);
  const deliveries = document.createElement("ul");
  deliveries.className = "mix-deliveries";
  const shown = prompt.deliveries.slice(0, MIX_PANEL.limit);
  for (const delivery of shown) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const picked = MIX_PANEL.picked === delivery.id && (MIX_PANEL.pickedSeq === null || MIX_PANEL.pickedSeq === delivery.seq);
    button.className = "lc-row mix-delivery" + (picked ? " selected" : "");
    button.setAttribute("aria-pressed", picked ? "true" : "false");
    button.dataset.delivery = delivery.id;
    button.dataset.seq = String(delivery.seq);
    if (delivery.evidence) button.dataset.evidence = delivery.evidence;
    const bytesPart = delivery.bytes > 0 ? " · " + delivery.bytes + " B" : "";
    const evPart = delivery.evidence && delivery.evidence !== "confirmed"
      ? " · " + mixEvidenceLabel(delivery.evidence)
      : delivery.evidence === "confirmed"
        ? " · confirmed"
        : "";
    button.textContent =
      "step " + delivery.step +
      " · " + (delivery.moment || "step") +
      " · " + delivery.form +
      " · " + delivery.reason +
      " · " + delivery.tokens + " tokens" +
      bytesPart +
      evPart;
    button.addEventListener("click", () => mixPickDelivery(delivery));
    item.appendChild(button);
    deliveries.appendChild(item);
  }
  const remaining = prompt.deliveries.length - shown.length;
  if (remaining > 0) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lc-button lc-button-small mix-deliveries-more";
    button.textContent = remaining > MIX_DELIVERY_WINDOW
      ? "Show more (" + remaining + " remaining)"
      : "Show all (" + remaining + " remaining)";
    button.addEventListener("click", () => {
      MIX_PANEL.limit = remaining > MIX_DELIVERY_WINDOW
        ? MIX_PANEL.limit + MIX_DELIVERY_WINDOW
        : prompt.deliveries.length;
      mixDrawDetail();
    });
    item.appendChild(button);
    deliveries.appendChild(item);
  }
  detail.appendChild(deliveries);
  const body = document.createElement("div");
  body.className = "mix-delivery-body";
  if (MIX_PANEL.picked) body.appendChild(mixLoadingNode("Loading delivery…"));
  else body.textContent = "Pick a delivery to read its text.";
  detail.appendChild(body);
  MIX_PANEL.body = body;
}

function mixLoadingNode(label) {
  const wrap = document.createElement("div");
  wrap.className = "lc-loading is-inline";
  wrap.setAttribute("role", "status");
  wrap.setAttribute("aria-live", "polite");
  const icon = document.createElement("span");
  icon.className = "lc-loading-icon";
  icon.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.className = "lc-loading-label";
  text.textContent = label || "Loading…";
  wrap.appendChild(icon);
  wrap.appendChild(text);
  return wrap;
}

/**
 * Bring a delivery of the selected prompt into the window of the list.
 *
 * The timeline picks a delivery of a lane; that delivery can lie behind the window of a
 * prompt with many deliveries, and a pick that shows nothing is a pick that is lost.
 */
function mixRevealDelivery(id, seq) {
  const prompt = MIX.allPrompts.find((entry) => entry.id === MIX.selected);
  if (!prompt) return;
  const index = prompt.deliveries.findIndex((delivery) =>
    delivery.id === id && (seq === undefined || seq === null || delivery.seq === seq),
  );
  if (index < 0 || index < MIX_PANEL.limit) return;
  MIX_PANEL.limit = index + 1;
  mixDrawDetail();
}

/**
 * Pick a delivery of the selected prompt.
 *
 * The steps of the session travel without their text; the text of the picked delivery is
 * fetched with it, and the record that carries it also carries the follow up action and
 * the work of the step.
 */
let mixDeliverySeq = 0;
async function mixPickDelivery(delivery) {
  const seq = ++mixDeliverySeq;
  MIX_PANEL.picked = delivery.id;
  MIX_PANEL.pickedSeq = delivery.seq;
  mixRevealDelivery(delivery.id, delivery.seq);
  mixDrawDetail();
  const body = MIX_PANEL.body;
  if (!body) return;
  body.setAttribute("aria-busy", "true");
  body.textContent = "";
  body.appendChild(mixLoadingNode("Loading delivery…"));
  try {
    const response = await fetch(
      "/api/steps?program=" + encodeURIComponent(MIX.program) +
      "&session=" + encodeURIComponent(MIX.session) +
      "&after=" + encodeURIComponent(String(delivery.seq - 1)) +
      "&includeText=true",
    );
    const records = await response.json();
    if (seq !== mixDeliverySeq) return;
    if (typeof body.removeAttribute === "function") body.removeAttribute("aria-busy");
    else body.setAttribute("aria-busy", "false");
    const record = (Array.isArray(records) ? records : []).find((entry) => entry.seq === delivery.seq);
    const found = record ? (record.deliveries || []).find((entry) => entry.id === delivery.id) : null;
    const transition = record ? (record.transitions || []).find((entry) => entry.id === delivery.id) : null;
    const lines = [];
    lines.push(found && found.text ? found.text : "(no text)");
    const recEvidence = record ? mixEvidenceOf(record) : (delivery.evidence || "selection-only");
    const meta = ["evidence: " + mixEvidenceLabel(recEvidence)];
    if (found && typeof found.bytes === "number") meta.push("bytes: " + found.bytes);
    if (found && found.boundary) meta.push("boundary: " + found.boundary);
    lines.push(meta.join(" · "));
    if (transition && transition.followUpAction) lines.push("follow up: " + transition.followUpAction);
    if (record && record.work) {
      const work = [];
      if (record.work.tool) work.push("tool: " + record.work.tool);
      if (record.work.path) work.push("path: " + record.work.path);
      if (record.work.command) work.push("command: " + record.work.command);
      if (work.length) lines.push(work.join(" · "));
    }
    body.textContent = lines.join("\\n");
  } catch (error) {
    if (seq !== mixDeliverySeq) return;
    if (typeof body.removeAttribute === "function") body.removeAttribute("aria-busy");
    else body.setAttribute("aria-busy", "false");
    body.textContent = "the delivery is not readable: " + error;
  }
}

/**
 * The views of the mix follow the mix: the list, the panel and the circles.
 *
 * The mix says what changed: a new record grows the list, a playhead moves it, a
 * selection marks one line of it and opens the detail panel.
 */
function mixBindViews() {
  mixOnChange("list", (kind) => {
    if (kind === "selection") {
      mixUpdateListSelection();
      mixDrawDetail();
      return;
    }
    if (kind === "playhead") {
      mixDrawList();
      return;
    }
    mixDrawList();
    mixDrawDetail();
  });
  mixOnChange("live", () => {
    if (window.STUDIO_MIX) window.STUDIO_MIX.draw();
  });
  mixDrawList();
  mixDrawDetail();
}
`
