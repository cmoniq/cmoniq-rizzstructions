/**
 * The hot paths of the swimlane canvas: the columns of the overview and the pointer.
 *
 * Both run on every frame of a mouse over the timeline, so both keep their work small:
 * the overview draws the columns that carry a marker instead of the markers themselves,
 * and the pointer answers one move per frame.
 *
 * The chunk lives in its own module because the canvas of the timeline is at its budget
 * of lines; the state it needs (the canvas, the model) is in the script already.
 */
export const SWIMLANE_HOT_PATH = `
/** The pointer of the canvas: the last move, and whether a frame is already scheduled for it. */
const SWIMLANE_POINTER = { scheduled: false, event: null };

/**
 * The columns of the overview that carry a marker.
 *
 * The overview is as wide as its canvas, so two markers of the same column are one mark:
 * the columns are found once per session and kept until the session or the axis changes.
 */
function swimlaneOverviewColumns() {
  const overview = SWIMLANE_CANVAS.overview;
  const key = SWIMLANE.records.length + "|" + SWIMLANE.axis + "|" + overview.width;
  if (overview.columns && overview.columnsKey === key) return overview.columns;
  const full = swimlaneFullRange();
  const span = Math.max(1, full.to - full.from);
  const seen = new Set();
  for (const marker of SWIMLANE.markers) {
    const record = SWIMLANE.records[marker.index];
    if (!record) continue;
    const x = Math.round(((swimlaneValue(record, marker.index) - full.from) / span) * (overview.width - 4) + 2);
    if (x < 2 || x > overview.width - 2) continue;
    seen.add(x);
  }
  const columns = Array.from(seen).sort((a, b) => a - b);
  overview.columns = columns;
  overview.columnsKey = key;
  return columns;
}

/**
 * The tooltip of the pointer: the marker under it, or nothing.
 *
 * The move is throttled to one frame: a mouse over a canvas of many markers must not
 * run a hit test per event.
 */
function swimlaneShowTooltip(event) {
  const canvas = SWIMLANE_CANVAS.canvas;
  const tooltip = SWIMLANE_CANVAS.tooltip;
  if (!canvas || !tooltip) return;
  const box = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0 };
  const marker = swimlaneMarkerAt(event.clientX - box.left, event.clientY - box.top);
  if (!marker) {
    tooltip.hidden = true;
    return;
  }
  tooltip.textContent = swimlaneDescribe(marker);
  tooltip.hidden = false;
  tooltip.style.left = event.clientX + 12 + "px";
  tooltip.style.top = event.clientY + 12 + "px";
}

/** The move of the pointer: the last one of a frame is the one that is answered. */
function swimlaneOnMouseMove(event) {
  SWIMLANE_POINTER.event = event;
  if (SWIMLANE_POINTER.scheduled) return;
  if (typeof requestAnimationFrame !== "function") {
    swimlaneShowTooltip(event);
    return;
  }
  SWIMLANE_POINTER.scheduled = true;
  requestAnimationFrame(() => {
    SWIMLANE_POINTER.scheduled = false;
    if (SWIMLANE_POINTER.event) swimlaneShowTooltip(SWIMLANE_POINTER.event);
  });
}
`
