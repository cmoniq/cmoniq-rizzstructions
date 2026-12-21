import { TELEMETRY_VIEW } from "./telemetry-palette.js"
import { MIX_MODEL } from "./mix-model.js"

/**
 * The live view of the mix: one circle per prompt of the session, in the column of its scope.
 *
 * | channel | property of the prompt                                                |
 * | ------- | --------------------------------------------------------------------- |
 * | colour  | the scope of the prompt — general, handbook, manual, domain          |
 * | area    | the weight of the prompt — the tokens of all its deliveries          |
 * | place   | the steps since its last delivery: a delivery lifts it to the top    |
 *
 * The circle has no glow and no pulse: only its place moves, so that the mix can be read
 * without animation. The labels of the scopes stand in the header of the view; the prompts
 * are named by the list beside it, so that no label has to share the space of a circle.
 */
export const MIX_LIVE_VIEW = `${TELEMETRY_VIEW}
${MIX_MODEL}
const MIX_LIVE = {
  context: null,
  canvas: null,
  width: 0,
  height: 0,
  header: 34,
  bound: false,
};

/** The gap two circles keep between them in a column. */
const MIX_GAP = 8;
/** The smallest radius a circle is drawn with, so that a prompt without tokens is still seen. */
const MIX_MIN_RADIUS = 3;
/** The steps a circle sinks before it rests at the bottom edge. */
const MIX_SINK_STEPS = 30;

/** The radius of a circle of a weight, at a scale: the area of the circle is the weight. */
function mixRadius(weight, scale) {
  return Math.max(MIX_MIN_RADIUS, Math.sqrt(Math.max(0, weight || 0)) * scale);
}

/**
 * The scale of the radii.
 *
 * One scale for every column, so that the same weight is the same size everywhere; small
 * enough that the circles of the widest column fit next to each other.
 */
function mixScale(prompts) {
  const columns = mixColumns();
  let scale = 1;
  for (const column of columns) {
    const inColumn = prompts.filter((prompt) => prompt.kind === column.kind);
    if (!inColumn.length) continue;
    let needed = 0;
    for (const prompt of inColumn) needed += 2 * mixRadius(prompt.weight, 1) + MIX_GAP;
    const room = Math.max(1, column.right - column.left - MIX_GAP);
    scale = Math.min(scale, room / needed);
  }
  return scale;
}

/** The columns of the view: one per scope, from left to right, with their place on the canvas. */
function mixColumns() {
  const count = SCOPE_COLUMNS.length;
  return SCOPE_COLUMNS.map((column, index) => ({
    kind: column.kind,
    label: column.label,
    left: (index * MIX_LIVE.width) / count,
    right: ((index + 1) * MIX_LIVE.width) / count,
  }));
}

/**
 * The place of a circle in the height of the view.
 *
 * A delivery lifts the circle of its prompt to the top edge; every step without a delivery
 * lowers it by a thirtieth of the height, until it rests at the bottom edge.
 */
function mixSinkY(prompt, radius) {
  const top = MIX_LIVE.header + radius;
  const bottom = MIX_LIVE.height - radius;
  const span = Math.max(1, MIX_LIVE.height - MIX_LIVE.header);
  const steps = Math.min(MIX_SINK_STEPS, mixStepsSince(prompt, mixVisibleCount()));
  return Math.min(bottom, top + (steps / MIX_SINK_STEPS) * span);
}

/**
 * The circles of the mix, placed in the column of their scope.
 *
 * The circles of one column stand next to each other, so that two prompts of one scope do
 * not hide each other; the place of a circle is the sink, which is the same in the live view
 * and in the replay of the timeline.
 */
function mixPlace() {
  const scale = mixScale(MIX.prompts);
  const columns = mixColumns();
  const placed = [];
  for (const column of columns) {
    const inColumn = MIX.prompts
      .filter((prompt) => prompt.kind === column.kind && prompt.weight > 0)
      .sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1));
    let left = column.left + MIX_GAP / 2;
    for (const prompt of inColumn) {
      const radius = mixRadius(prompt.weight, scale);
      const circle = {
        prompt,
        radius,
        x: left + radius,
        y: mixSinkY(prompt, radius),
      };
      placed.push(circle);
      left += 2 * radius + MIX_GAP;
    }
  }
  return placed;
}

/** The lines the label of a scope is written on, so that it fits in its column. */
function mixLabelLines(label, column) {
  const room = Math.max(24, column.right - column.left - 6);
  const words = String(label).split(" ");
  const lines = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? current + " " + word : word;
    if (current && mixTextWidth(candidate) > room) {
      lines.push(current);
      current = word;
      continue;
    }
    current = candidate;
  }
  if (current) lines.push(current);
  if (lines.length > 2) {
    lines.length = 2;
    lines[1] = mixShorten(lines[1], room);
  }
  return lines;
}

/** The width of a text, as the canvas would draw it. */
function mixTextWidth(text) {
  return String(text).length * 6.2;
}

/** A text that is short enough for a width. */
function mixShorten(text, room) {
  const max = Math.max(1, Math.floor(room / 6.2));
  return text.length <= max ? text : text.slice(0, max - 1) + "…";
}

/** Draw the header of the view: the name of every scope, above its column. */
function mixDrawHeaders(context) {
  for (const column of mixColumns()) {
    const colour = scopeColourOf(column.kind);
    context.fillStyle = "hsla(" + colour.hue + ", 70%, 78%, 0.95)";
    context.font = "600 12px system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    const lines = mixLabelLines(column.label, column);
    const first = MIX_LIVE.header / 2 - ((lines.length - 1) * 13) / 2;
    for (let index = 0; index < lines.length; index++) {
      context.fillText(lines[index], (column.left + column.right) / 2, first + index * 13);
    }
  }
}

/** Draw the circles of the mix. */
function mixDraw() {
  const context = MIX_LIVE.context;
  if (!context) return;
  context.clearRect(0, 0, MIX_LIVE.width, MIX_LIVE.height);
  mixDrawHeaders(context);
  for (const circle of mixPlace()) {
    const colour = scopeColourOf(circle.prompt.kind);
    context.beginPath();
    context.arc(circle.x, circle.y, circle.radius, 0, Math.PI * 2);
    context.fillStyle = "hsl(" + colour.hue + " " + colour.saturation + "% " + colour.lightness + "%)";
    context.fill();
    if (MIX.selected === circle.prompt.id) {
      context.strokeStyle = "rgba(255,255,255,0.95)";
      context.lineWidth = 2;
      context.stroke();
    }
  }
}

/** The circle under a point of the canvas. */
function mixCircleAt(x, y) {
  for (const circle of mixPlace()) {
    if (Math.hypot(circle.x - x, circle.y - y) <= circle.radius) return circle;
  }
  return null;
}

/** The canvas of the live view. */
function mixLiveInit(canvas) {
  MIX_LIVE.canvas = canvas;
  MIX_LIVE.context = canvas.getContext("2d");
  mixLiveResize();
  canvas.addEventListener("click", mixLiveOnClick);
  // The page draws the tab again whenever it renders; the listener of the window is bound
  // once, so that the drawing does not happen twice for one resize.
  if (!MIX_LIVE.bound && typeof window.addEventListener === "function") {
    window.addEventListener("resize", mixLiveResize);
    MIX_LIVE.bound = true;
  }
}

/** The size of the canvas follows the place it has on the page. */
function mixLiveResize() {
  const canvas = MIX_LIVE.canvas;
  if (!canvas) return;
  const width = canvas.clientWidth || canvas.width || 960;
  const height = canvas.clientHeight || canvas.height || 420;
  canvas.width = width;
  canvas.height = height;
  MIX_LIVE.width = width;
  MIX_LIVE.height = height;
  mixDraw();
}

/** A click selects the prompt of the circle that was clicked. */
function mixLiveOnClick(event) {
  const canvas = MIX_LIVE.canvas;
  if (!canvas) return;
  const box = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
  const circle = mixCircleAt(event.clientX - box.left, event.clientY - box.top);
  if (circle) mixSelect(circle.prompt.id);
}

window.STUDIO_MIX = {
  draw: mixDraw,
  init: mixLiveInit,
  resize: mixLiveResize,
  place: mixPlace,
  circleAt: mixCircleAt,
  select: mixSelect,
};
`
