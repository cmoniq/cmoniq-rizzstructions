import { SWIMLANE_HOT_PATH } from "./swimlane-hot-path.js"
import { SWIMLANE_MODEL } from "./swimlane-model.js"

/**
 * The canvas of the historic swimlane timeline.
 *
 * The view draws the lanes of the model: the band of a lane is the time its prompt was
 * active, a marker is an injection, and the dashed lines are the compactions of the
 * session. The axis is the wall clock of the machine by default; the step axis takes the
 * idle gaps out of the picture, and the brush over the overview narrows the window.
 */
export const SWIMLANE_VIEW = `${SWIMLANE_MODEL}
const SWIMLANE_CANVAS = {
  context: null,
  canvas: null,
  tooltip: null,
  onMarker: null,
  width: 960,
  height: 320,
  gutter: 150,
  top: 22,
  axisHeight: 30,
  overview: { context: null, canvas: null, width: 960, height: 44, brush: null, dragging: false, anchor: 0, columns: null, columnsKey: "" },
};
${SWIMLANE_HOT_PATH}

/**
 * The height the canvas needs for the lanes it has.
 *
 * Every lane keeps its own row, so that no lane is cut off at the bottom; the axis stands
 * below the lanes and has its own room.
 */
function swimlaneHeight() {
  const rows = SWIMLANE.contentHeight || SWIMLANE.lanes.length * SWIMLANE_LANE_HEIGHT;
  return Math.max(200, SWIMLANE_CANVAS.top + rows + SWIMLANE_CANVAS.axisHeight);
}

/** A lane name that fits in the gutter: the full name stands in the list of the lanes. */
function swimlaneShorten(text, room) {
  const max = Math.max(3, Math.floor(room / 6.2));
  return text.length <= max ? text : text.slice(0, max - 1) + "…";
}

/** The x of a value on the axis, in the pixels of the canvas. */
function swimlaneX(value) {
  const range = SWIMLANE.window || swimlaneFullRange();
  const span = Math.max(1, range.to - range.from);
  const left = SWIMLANE_CANVAS.gutter;
  const right = Math.max(left + 1, SWIMLANE_CANVAS.width - 12);
  return left + ((value - range.from) / span) * (right - left);
}

/** The label of a value on the axis. */
function swimlaneLabel(value) {
  if (SWIMLANE.axis === "step") return "step " + Math.round(value);
  const date = new Date(value);
  const pad = (number) => String(number).padStart(2, "0");
  return pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
}

/** The colour of a lane, as the CSS colour of its scope. */
function swimlaneColour(kind) {
  const colour = scopeColourOf(kind);
  return "hsla(" + colour.hue + ", " + colour.saturation + "%, " + colour.lightness + "%, ";
}

/** Draw the lanes, their bands, their markers and the compactions. */
function swimlaneDraw() {
  const context = SWIMLANE_CANVAS.context;
  if (!context) return;
  if (!SWIMLANE.window) SWIMLANE.window = swimlaneFullRange();
  const width = SWIMLANE_CANVAS.width;
  const height = SWIMLANE_CANVAS.height;
  const top = SWIMLANE_CANVAS.top;
  // The lanes and their scope/handbook group headers own their rows; the axis stands below them.
  const bottom = top + (SWIMLANE.contentHeight || SWIMLANE.lanes.length * SWIMLANE_LANE_HEIGHT);
  context.clearRect(0, 0, width, height);

  for (const group of SWIMLANE.groups) {
    const gy = top + group.yOffset;
    context.fillStyle = swimlaneColour(group.kind) + "0.08)";
    context.fillRect(0, gy, width, SWIMLANE_GROUP_HEIGHT);
    context.font = "600 10px system-ui, sans-serif";
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillStyle = swimlaneColour(group.kind) + "0.9)";
    context.fillText(swimlaneShorten(group.label, width - 16), 8, gy + SWIMLANE_GROUP_HEIGHT / 2);
  }

  for (let i = 0; i < SWIMLANE.lanes.length; i++) {
    const lane = SWIMLANE.lanes[i];
    const y = top + (typeof lane.yOffset === "number" ? lane.yOffset : i * SWIMLANE_LANE_HEIGHT);
    context.font = "11px system-ui, sans-serif";
    context.textAlign = "right";
    context.textBaseline = "middle";
    context.fillStyle = "rgba(235,240,248,0.92)";
    context.fillText(swimlaneShorten(lane.id, SWIMLANE_CANVAS.gutter - 12), SWIMLANE_CANVAS.gutter - 8, y + SWIMLANE_LANE_HEIGHT / 2);
    for (const segment of lane.segments) {
      const fromRecord = SWIMLANE.records[segment.from];
      const toRecord = SWIMLANE.records[segment.to] || fromRecord;
      if (!fromRecord || !toRecord) continue;
      const from = swimlaneX(swimlaneValue(fromRecord, segment.from));
      const to = swimlaneX(swimlaneValue(toRecord, segment.to));
      // A band outside the canvas is not drawn: the window of a long session leaves most of it out.
      if (to < 0 || from > width) continue;
      context.fillStyle = swimlaneColour(lane.kind) + "0.18)";
      context.fillRect(Math.max(0, Math.min(from, to)), y + 4, Math.max(2, Math.min(Math.abs(to - from), width)), SWIMLANE_LANE_HEIGHT - 8);
    }
  }

  for (const marker of SWIMLANE.markers) {
    const record = SWIMLANE.records[marker.index];
    if (!record) continue;
    // The lane of a marker knows its place: looking it up would cost a scan per marker.
    const laneIndex = marker.lane && typeof marker.lane.index === "number" ? marker.lane.index : -1;
    if (laneIndex < 0) continue;
    const heat = formHeatOf(marker.form);
    const w = 4 + 6 * heat;
    const h = 6 + 8 * heat;
    const x = swimlaneX(swimlaneValue(record, marker.index));
    const laneY = typeof marker.lane.yOffset === "number" ? marker.lane.yOffset : laneIndex * SWIMLANE_LANE_HEIGHT;
    const y = top + laneY + SWIMLANE_LANE_HEIGHT / 2;
    marker.w = w;
    marker.h = h;
    if (x < 0 || x > width) {
      // A marker outside the canvas keeps no place: a stale place would be hit by the pointer.
      marker.x = -1000000;
      marker.y = -1000000;
      continue;
    }
    marker.x = x;
    marker.y = y;
    if (marker.form === "notice") {
      context.strokeStyle = swimlaneColour(marker.lane.kind) + "0.95)";
      context.lineWidth = 1.5;
      context.strokeRect(x - w / 2, y - h / 2, w, h);
      continue;
    }
    context.fillStyle = swimlaneColour(marker.lane.kind) + Math.min(1, 0.35 + heat * 0.65) + ")";
    context.fillRect(x - w / 2, y - h / 2, w, h);
  }

  context.setLineDash([4, 4]);
  context.strokeStyle = "rgba(178,190,212,0.6)";
  context.lineWidth = 1;
  for (const compaction of SWIMLANE.compactions) {
    const record = SWIMLANE.records[compaction.index];
    if (!record) continue;
    const x = swimlaneX(swimlaneValue(record, compaction.index));
    context.beginPath();
    context.moveTo(x, top - 8);
    context.lineTo(x, bottom);
    context.stroke();
  }
  context.setLineDash([]);

  if (SWIMLANE.playhead !== null && SWIMLANE.records[SWIMLANE.playhead]) {
    const record = SWIMLANE.records[SWIMLANE.playhead];
    const x = swimlaneX(swimlaneValue(record, SWIMLANE.playhead));
    context.strokeStyle = "rgba(255,255,255,0.85)";
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(x, top - 12);
    context.lineTo(x, bottom);
    context.stroke();
  }

  const range = SWIMLANE.window;
  context.font = "10px system-ui, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "top";
  context.fillStyle = "rgba(200,210,228,0.8)";
  for (let i = 0; i <= 4; i++) {
    const value = range.from + ((range.to - range.from) * i) / 4;
    context.fillText(swimlaneLabel(value), swimlaneX(value), bottom + 6);
  }
}

/** Draw the overview: the whole session, with the window that is shown in it. */
function swimlaneDrawOverview() {
  const overview = SWIMLANE_CANVAS.overview;
  const context = overview.context;
  if (!context) return;
  context.clearRect(0, 0, overview.width, overview.height);
  const full = swimlaneFullRange();
  const span = Math.max(1, full.to - full.from);
  const xOf = (value) => ((value - full.from) / span) * (overview.width - 4) + 2;
  context.fillStyle = "rgba(150,165,195,0.5)";
  for (const x of swimlaneOverviewColumns()) {
    context.fillRect(x - 1, 6, 2, overview.height - 14);
  }
  const window = SWIMLANE.window || full;
  context.strokeStyle = "rgba(255,255,255,0.75)";
  context.lineWidth = 1;
  context.strokeRect(xOf(window.from), 3, Math.max(2, xOf(window.to) - xOf(window.from)), overview.height - 8);
}

/**
 * The marker under a point of the canvas.
 *
 * The point names its lane, and only the markers of that lane are asked: a scan of every
 * marker of the session costs a step of the pointer on a long session.
 */
function swimlaneMarkerAt(x, y) {
  const localY = y - SWIMLANE_CANVAS.top;
  let lane = null;
  for (const entry of SWIMLANE.lanes) {
    const laneY = typeof entry.yOffset === "number" ? entry.yOffset : entry.index * SWIMLANE_LANE_HEIGHT;
    if (localY >= laneY && localY < laneY + SWIMLANE_LANE_HEIGHT) {
      lane = entry;
      break;
    }
  }
  if (!lane) return null;
  for (const marker of lane.markers) {
    if (Math.abs(marker.x - x) <= marker.w / 2 + 2 && Math.abs(marker.y - y) <= marker.h / 2 + 2) return marker;
  }
  return null;
}

/** The value of the axis under a point of the overview. */
function swimlaneOverviewValue(x) {
  const full = swimlaneFullRange();
  const span = Math.max(1, full.to - full.from);
  const width = SWIMLANE_CANVAS.overview.width;
  const clamped = Math.max(0, Math.min(width, x));
  return full.from + ((clamped - 2) / Math.max(1, width - 4)) * span;
}

/** Draw a brush over the overview: the window of the session that is shown. */
function swimlaneBrushFrom(x) {
  const overview = SWIMLANE_CANVAS.overview;
  overview.anchor = x;
  overview.dragging = true;
  overview.brush = { from: x, to: x };
  swimlaneDrawOverview();
}

function swimlaneBrushTo(x) {
  const overview = SWIMLANE_CANVAS.overview;
  if (!overview.dragging) return;
  overview.brush = { from: overview.anchor, to: x };
  swimlaneDrawOverview();
}

function swimlaneBrushEnd(x) {
  const overview = SWIMLANE_CANVAS.overview;
  if (!overview.dragging) return;
  overview.dragging = false;
  swimlaneSetWindow(
    swimlaneOverviewValue(Math.min(overview.anchor, x)),
    swimlaneOverviewValue(Math.max(overview.anchor, x)),
  );
  overview.brush = null;
  swimlaneDraw();
  swimlaneDrawOverview();
}

/** The canvas of the view, the tooltip and the marker that was clicked. */
function swimlaneInit(canvas, tooltip, onMarker) {
  SWIMLANE_CANVAS.canvas = canvas;
  SWIMLANE_CANVAS.context = canvas.getContext("2d");
  SWIMLANE_CANVAS.tooltip = tooltip;
  SWIMLANE_CANVAS.onMarker = onMarker || null;
  swimlaneResize();
  canvas.addEventListener("mousemove", swimlaneOnMouseMove);
  canvas.addEventListener("mouseleave", swimlaneOnMouseLeave);
  canvas.addEventListener("click", swimlaneOnClick);
}

/** The overview canvas and the brush over it. */
function swimlaneInitOverview(canvas) {
  SWIMLANE_CANVAS.overview.canvas = canvas;
  SWIMLANE_CANVAS.overview.context = canvas.getContext("2d");
  canvas.addEventListener("mousedown", swimlaneOnBrushStart);
  canvas.addEventListener("mousemove", swimlaneOnBrushMove);
  canvas.addEventListener("mouseup", swimlaneOnBrushEnd);
}

/** The size of the canvas follows the place it has on the page. */
function swimlaneResize() {
  const canvas = SWIMLANE_CANVAS.canvas;
  if (!canvas) return;
  const width = canvas.clientWidth || canvas.width || 960;
  const height = swimlaneHeight();
  canvas.width = width;
  canvas.height = height;
  // The canvas carries its own height, so that the lanes are never cut off at the bottom.
  canvas.style.height = height + "px";
  SWIMLANE_CANVAS.width = width;
  SWIMLANE_CANVAS.height = height;
  swimlaneDraw();
}

function swimlaneOnMouseLeave() {
  if (SWIMLANE_CANVAS.tooltip) SWIMLANE_CANVAS.tooltip.hidden = true;
}

/** A click on a marker asks for its text. */
function swimlaneOnClick(event) {
  const canvas = SWIMLANE_CANVAS.canvas;
  if (!canvas) return;
  const box = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
  const marker = swimlaneMarkerAt(event.clientX - box.left, event.clientY - box.top);
  if (!marker) return;
  if (typeof SWIMLANE_CANVAS.onMarker === "function") SWIMLANE_CANVAS.onMarker(marker);
}

function swimlaneOnBrushStart(event) {
  const canvas = SWIMLANE_CANVAS.overview.canvas;
  if (!canvas) return;
  const box = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
  swimlaneBrushFrom(event.clientX - box.left);
}

function swimlaneOnBrushMove(event) {
  const canvas = SWIMLANE_CANVAS.overview.canvas;
  if (!canvas) return;
  const box = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
  swimlaneBrushTo(event.clientX - box.left);
}

function swimlaneOnBrushEnd(event) {
  const canvas = SWIMLANE_CANVAS.overview.canvas;
  if (!canvas) return;
  const box = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
  swimlaneBrushEnd(event.clientX - box.left);
}

window.STUDIO_SWIMLANE = {
  setRecords: (records) => {
    swimlaneSetRecords(records);
    // The canvas follows the lanes: they are known only now, and the resize draws them.
    swimlaneResize();
    swimlaneDrawOverview();
  },
  draw: swimlaneDraw,
  drawOverview: swimlaneDrawOverview,
  init: swimlaneInit,
  initOverview: swimlaneInitOverview,
  setAxis: (axis) => {
    swimlaneSetAxis(axis);
    swimlaneDraw();
    swimlaneDrawOverview();
  },
  setWindow: (from, to) => {
    swimlaneSetWindow(from, to);
    swimlaneDraw();
    swimlaneDrawOverview();
  },
  resetWindow: () => {
    swimlaneResetWindow();
    swimlaneDraw();
    swimlaneDrawOverview();
  },
  setPlayhead: (index) => {
    const value = swimlaneSetPlayhead(index);
    swimlaneDraw();
    return value;
  },
  markerAt: swimlaneMarkerAt,
  describe: swimlaneDescribe,
  build: swimlaneBuild,
  lanes: () => SWIMLANE.lanes,
  groups: () => SWIMLANE.groups,
  markers: () => SWIMLANE.markers,
  compactions: () => SWIMLANE.compactions,
  evidence: () => SWIMLANE.evidence,
  records: () => SWIMLANE.records,
  axis: () => SWIMLANE.axis,
  windowRange: () => SWIMLANE.window,
  playhead: () => SWIMLANE.playhead,
  append: (added) => {
    swimlaneAppendRecords(added);
    swimlaneResize();
    swimlaneDrawOverview();
  },
};
`
