import { SWIMLANE_VIEW } from "./swimlane-view.js"

/**
 * The panel of the historic swimlane timeline.
 *
 * The panel lives in the tab of the sessions, next to the live view of the mix, and shares
 * its session. The steps of the session travel without their text; the text of a delivery
 * is fetched when the delivery is picked in the shared detail panel.
 *
 * The playhead of the timeline is a replay of the session: the live view shows the session
 * as it stood at that step, with the same circles as the live mix.
 */
export const SWIMLANE_PANEL_VIEW = `${SWIMLANE_VIEW}
const SWIMLANE_PANEL = {
  program: "",
  session: "",
  records: [],
};

/** The replay of the playhead: the last step asked for, and whether a frame is booked. */
const SWIMLANE_REPLAY = { value: 0, scheduled: false };

/** The historic timeline, as the browser sees it. */
function renderSwimlanePanel() {
  return [
    '<div class="swimlane-panel">',
    '  <div class="row swimlane-row">',
    '    <button class="lc-button lc-button-small" id="swimlaneAxis" type="button">Time axis</button>',
    '    <label class="lc-field-label" for="swimlanePlayhead">Replay</label>',
    '    <input class="lc-slider" id="swimlanePlayhead" type="range" min="0" max="0" value="0" />',
    '    <button class="lc-button lc-button-small" id="swimlaneLive" type="button">Live</button>',
    '  </div>',
    '  <div class="lc-panel mix-canvas-frame"><canvas id="swimlaneCanvas" width="960" height="280"></canvas></div>',
    '  <ul id="swimlaneLanes" class="lane-list" aria-label="Lanes of the timeline"></ul>',
    '  <p class="lc-small-print swimlane-hint">Drag over the bar below to zoom into the session.</p>',
    '  <div class="lc-panel swimlane-overview-wrap"><canvas id="swimlaneOverview" width="960" height="44"></canvas></div>',
    '  <div id="swimlaneTooltip" class="lc-tooltip session-tooltip" hidden></div>',
    '</div>',
  ].join("\\n");
}

/**
 * The names of the lanes, in the order of the timeline.
 *
 * The canvas shortens a name that does not fit its gutter; this list carries the full name
 * of every lane, and its buttons select the prompt in the shared detail panel.
 */
function renderSwimlaneLanes() {
  const list = document.getElementById("swimlaneLanes");
  if (!list) return;
  list.innerHTML = "";
  for (const lane of window.STUDIO_SWIMLANE.lanes()) {
    const item = document.createElement("li");
    item.dataset.group = lane.groupKey || lane.kind;
    if (lane.handbook) item.dataset.handbook = lane.handbook;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lc-item-chip is-compact lane-name";
    button.dataset.prompt = lane.id;
    button.dataset.group = lane.groupKey || lane.kind;
    if (lane.handbook) button.dataset.handbook = lane.handbook;
    const colour = scopeColourOf(lane.kind);
    button.style.borderLeft = "3px solid hsl(" + colour.hue + ", " + colour.saturation + "%, " + colour.lightness + "%)";
    button.textContent = lane.id;
    button.title = lane.id;
    button.addEventListener("click", () => mixSelect(lane.id));
    item.appendChild(button);
    list.appendChild(item);
  }
}

/** Take the session of the timeline: its names and its records. */
function swimlaneSetSession(program, session, records) {
  SWIMLANE_PANEL.program = program;
  SWIMLANE_PANEL.session = session;
  SWIMLANE_PANEL.records = Array.isArray(records) ? records : [];
  window.STUDIO_SWIMLANE.setRecords(SWIMLANE_PANEL.records);
  renderSwimlaneLanes();
  const playhead = document.getElementById("swimlanePlayhead");
  if (playhead) {
    playhead.max = String(Math.max(0, SWIMLANE_PANEL.records.length - 1));
    playhead.value = "0";
  }
}

/**
 * A marker of the timeline selects its prompt in the shared detail panel.
 *
 * The panel shows every delivery of the prompt; the delivery of the marker is picked, so
 * that its text, its follow up action and its work are read there.
 */
function swimlaneOpenMarker(marker) {
  const promptId = marker.promptId || (marker.lane && marker.lane.id) || "";
  mixSelect(promptId);
  const prompt = MIX.allPrompts.find((entry) => entry.id === promptId);
  if (!prompt) return;
  const delivery =
    prompt.deliveries.find((entry) => entry.id === marker.id && entry.seq === marker.seq) ||
    prompt.deliveries.find((entry) => entry.id === marker.id);
  if (delivery) mixPickDelivery(delivery);
}

/**
 * The timeline grows with the session that is followed.
 *
 * The lanes are drawn again only when a lane is new: a session of many steps does not
 * redraw its list with every step.
 */
function swimlaneGrow(added) {
  const fresh = Array.isArray(added) ? added : [];
  if (!fresh.length) return;
  const before = window.STUDIO_SWIMLANE.lanes().map((lane) => lane.id + "@" + (lane.groupKey || lane.kind)).join("|");
  SWIMLANE_PANEL.records = SWIMLANE_PANEL.records.concat(fresh);
  window.STUDIO_SWIMLANE.append(fresh);
  const after = window.STUDIO_SWIMLANE.lanes().map((lane) => lane.id + "@" + (lane.groupKey || lane.kind)).join("|");
  if (before !== after) renderSwimlaneLanes();
  const playhead = document.getElementById("swimlanePlayhead");
  if (playhead) playhead.max = String(Math.max(0, SWIMLANE_PANEL.records.length - 1));
}

/** The playhead of the timeline replays the session in the live view of the mix. */
function swimlaneReplayTo(index) {
  window.STUDIO_SWIMLANE.setPlayhead(index);
  mixSetPlayhead(index);
}

/**
 * Leave the replay: the live view follows the session again.
 *
 * Under a playhead the live view shows the session as it stood, so the records that arrive
 * after it do not change it. The replay is a mode of the view, and one click leaves it.
 */
function swimlaneLive() {
  swimlaneReplayTo(null);
  const playhead = document.getElementById("swimlanePlayhead");
  if (playhead) playhead.value = playhead.max;
}

/**
 * The drag of the playhead replays the session once per frame.
 *
 * A drag sends an input event per pixel, and every one of them would rebuild the mix of the
 * session. Without a frame to wait for — a headless run — the replay happens at once.
 */
function swimlaneReplayThrottled(index) {
  SWIMLANE_REPLAY.value = index;
  if (SWIMLANE_REPLAY.scheduled) return;
  if (typeof requestAnimationFrame !== "function") {
    swimlaneReplayTo(index);
    return;
  }
  SWIMLANE_REPLAY.scheduled = true;
  requestAnimationFrame(() => {
    SWIMLANE_REPLAY.scheduled = false;
    swimlaneReplayTo(SWIMLANE_REPLAY.value);
  });
}

/** The panel of the historic timeline listens to the page. */
function bindSwimlaneEvents() {
  const canvas = document.getElementById("swimlaneCanvas");
  const overview = document.getElementById("swimlaneOverview");
  if (!canvas || !overview) return;
  window.STUDIO_SWIMLANE.init(canvas, document.getElementById("swimlaneTooltip"), swimlaneOpenMarker);
  window.STUDIO_SWIMLANE.initOverview(overview);
  document.getElementById("swimlaneAxis")?.addEventListener("click", (event) => {
    const next = window.STUDIO_SWIMLANE.axis() === "time" ? "step" : "time";
    window.STUDIO_SWIMLANE.setAxis(next);
    if (event.target) event.target.textContent = next === "time" ? "Time axis" : "Step axis";
  });
  document.getElementById("swimlanePlayhead")?.addEventListener("input", (event) => {
    const value = Number(event.target.value);
    if (Number.isFinite(value)) swimlaneReplayThrottled(value);
  });
  document.getElementById("swimlaneLive")?.addEventListener("click", () => swimlaneLive());
}
`
