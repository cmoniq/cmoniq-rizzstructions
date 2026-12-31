/**
 * The model of the historic swimlane timeline: the lanes of a session, without a canvas.
 *
 * A lane is a prompt. It carries the scope of its prompt, the intervals in which the
 * prompt was active, and the markers of the injections it got. The scopes decide the order
 * of the lanes and their colour, so that the timeline reads like the circle packing of the
 * same session.
 *
 * The view assumes that the palette of the telemetry is already in the script — the
 * sessions panel puts the live view, which carries the palette, before it.
 */
export const SWIMLANE_MODEL = `
const SWIMLANE = {
  records: [],
  seenKeys: new Set(),
  lanes: [],
  groups: [],
  contentHeight: 0,
  markers: [],
  compactions: [],
  evidence: { kind: "confirmed", confirmed: 0, unconfirmedLegacy: 0, selectionOnly: 0, unknown: 0 },
  axis: "time",
  window: null,
  playhead: null,
};

function swimlaneEvidenceOf(record) {
  return (record && record.evidence) || "selection-only";
}

function swimlaneEvidenceLabel(evidence) {
  if (evidence === "selection-only") return "selection only (legacy)";
  if (evidence === "unconfirmed-legacy") return "unconfirmed legacy";
  if (evidence === "unknown") return "unknown handoff";
  return "confirmed delivery";
}

function swimlaneStepKey(record) {
  if (!record) return "";
  const base = String(record.program || "") + "/" + String(record.session || "");
  if (record.eventId) {
    const slot = record.momentIndex !== undefined && record.momentIndex !== null ? String(record.momentIndex) : String(record.moment || "");
    return base + "#ev:" + String(record.eventId) + ":" + slot;
  }
  if (typeof record.seq === "number" && record.seq > 0) return base + "#seq:" + String(record.seq) + ":" + String(record.at || 0) + ":" + String(record.moment || "");
  return base + "#step:" + String(record.step || 0) + ":" + String(record.at || 0) + ":" + String(record.moment || "");
}

function swimlaneSummarizeEvidence(records) {
  let confirmed = 0, unconfirmedLegacy = 0, selectionOnly = 0, unknown = 0;
  for (const record of records || []) {
    const ev = swimlaneEvidenceOf(record);
    if (ev === "confirmed") confirmed += 1;
    else if (ev === "unconfirmed-legacy") unconfirmedLegacy += 1;
    else if (ev === "unknown") unknown += 1;
    else selectionOnly += 1;
  }
  const kinds = [];
  if (confirmed > 0) kinds.push("confirmed");
  if (unconfirmedLegacy > 0) kinds.push("unconfirmed-legacy");
  if (selectionOnly > 0) kinds.push("selection-only");
  if (unknown > 0) kinds.push("unknown");
  const kind = kinds.length === 0 ? "confirmed" : kinds.length === 1 ? kinds[0] : "mixed";
  return { kind, confirmed, unconfirmedLegacy, selectionOnly, unknown };
}

function swimlaneDeduplicate(records, seen) {
  const unique = [];
  for (const record of records || []) {
    const key = swimlaneStepKey(record);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    unique.push(record);
  }
  return unique;
}

/**
 * The lanes that are built so far.
 *
 * A build that continues the lanes of the last one costs the records that came since —
 * a session that is watched grows its timeline step by step, not from the beginning.
 */
const SWIMLANE_BUILD = {
  lanes: new Map(),
  markers: [],
  compactions: [],
  count: 0,
};

const SWIMLANE_LANE_HEIGHT = 22;
const SWIMLANE_GROUP_HEIGHT = 18;
const SWIMLANE_KINDS = ["general", "projectHandbook", "usageManual", "craftDomain"];

/** The canonical handbook id of a project-handbook lane, or "" for other scopes. */
function swimlaneHandbookOf(kind, scopeId) {
  if (kind !== "projectHandbook") return "";
  const text = String(scopeId || "");
  return text.indexOf("target:") === 0 ? text.slice("target:".length) : text;
}

/** The group identity and label of a lane: by scope, and by handbook for project handbooks. */
function swimlaneGroupOf(lane) {
  const colour = scopeColourOf(lane.kind);
  if (lane.kind === "projectHandbook" && lane.handbook) {
    return {
      key: "projectHandbook:" + lane.handbook,
      label: colour.label + " · " + lane.handbook,
    };
  }
  return { key: lane.kind, label: colour.label };
}

/** The value of a record on the axis of the view: the wall clock or the step number. */
function swimlaneValue(record, index) {
  return SWIMLANE.axis === "step" ? index + 1 : record.at;
}

/** The whole range of the session, on the axis of the view. */
function swimlaneFullRange() {
  if (!SWIMLANE.records.length) return { from: 0, to: 1 };
  let from = Infinity;
  let to = -Infinity;
  for (let index = 0; index < SWIMLANE.records.length; index++) {
    const value = swimlaneValue(SWIMLANE.records[index], index);
    if (value < from) from = value;
    if (value > to) to = value;
  }
  if (from === to) to = from + 1;
  return { from, to };
}

/**
 * The id of the prompt behind an id.
 *
 * A skill is delivered in many forms and each form has its own id; the forms are one prompt,
 * and a prompt keeps one lane.
 */
function swimlanePromptId(id) {
  const text = String(id || "");
  if (text.indexOf("skill:") !== 0) return text;
  return text.split(":").slice(0, 2).join(":");
}

/** The lane of a prompt, made when the prompt is seen the first time. */
function swimlaneLane(lanes, id, scopeId, scopes, index) {
  let lane = lanes.get(id);
  if (!lane) {
    const kind = scopeKindOf(scopeId, scopes);
    const handbook = swimlaneHandbookOf(kind, scopeId);
    lane = {
      id,
      scopeId: scopeId || "",
      kind,
      handbook,
      groupKey: "",
      groupLabel: "",
      segments: [],
      markers: [],
      first: index,
      index: 0,
      yOffset: 0,
    };
    lanes.set(id, lane);
    return lane;
  }
  if ((!lane.scopeId && scopeId) || (lane.kind === "general" && scopeId)) {
    const nextKind = scopeKindOf(scopeId, scopes);
    if (!lane.scopeId || nextKind !== "general") {
      lane.scopeId = scopeId;
      lane.kind = nextKind;
      lane.handbook = swimlaneHandbookOf(lane.kind, lane.scopeId);
    }
  }
  return lane;
}

/** A prompt is active in a step: its band runs on. */
function swimlaneHold(lane, index) {
  const last = lane.segments[lane.segments.length - 1];
  if (!last) {
    lane.segments.push({ from: index, to: index, open: true });
    return;
  }
  if (last.open) {
    last.to = index;
    return;
  }
  if (index === last.to) return;
  if (index === last.to + 1) {
    last.to = index;
    return;
  }
  lane.segments.push({ from: index, to: index, open: true });
}

/** A prompt came into the session. */
function swimlaneOpen(lane, index) {
  const last = lane.segments[lane.segments.length - 1];
  if (last && last.open) return;
  lane.segments.push({ from: index, to: index, open: true });
}

/** A prompt left the session. */
function swimlaneClose(lane, index) {
  const last = lane.segments[lane.segments.length - 1];
  if (last && last.open) {
    last.to = index;
    last.open = false;
    return;
  }
  lane.segments.push({ from: index, to: index, open: false });
}

/**
 * Build the lanes of the session out of its records.
 *
 * A record knows three things about the prompts of its step: which are active, which came
 * in and which left, and which injections they got. The three together are the band of a
 * lane and the markers on it.
 */
function swimlaneBuild(from) {
  const start = typeof from === "number" ? from : 0;
  const lanes = SWIMLANE_BUILD.lanes;
  const markers = SWIMLANE_BUILD.markers;
  const compactions = SWIMLANE_BUILD.compactions;
  const records = SWIMLANE.records;
  for (let index = start; index < records.length; index++) {
    const record = records[index];
    const scopes = record.scopes || {};
    if (record.moment === "compaction") compactions.push({ index, at: record.at });
    for (const transition of record.transitions || []) {
      const lane = swimlaneLane(lanes, swimlanePromptId(transition.id), "", scopes, index);
      if (transition.kind === "activated") swimlaneOpen(lane, index);
      else swimlaneClose(lane, index);
    }
    for (const prompt of record.activePrompts || []) {
      const lane = swimlaneLane(lanes, swimlanePromptId(prompt.id), prompt.scope || "", scopes, index);
      swimlaneHold(lane, index);
    }
    const evidence = swimlaneEvidenceOf(record);
    if (evidence !== "unknown") {
      for (const delivery of record.deliveries || []) {
        const lane = swimlaneLane(lanes, swimlanePromptId(delivery.id), delivery.scope || "", scopes, index);
        swimlaneHold(lane, index);
        const marker = {
          id: delivery.id,
          promptId: lane.id,
          form: delivery.form || "full",
          reason: delivery.reason || "activation",
          tokens: delivery.tokens || 0,
          bytes: delivery.bytes || 0,
          evidence,
          downgradedFromFull: Boolean(delivery.downgradedFromFull),
          boundary: delivery.boundary || "",
          index,
          seq: record.seq,
          at: delivery.emittedAt || record.emittedAt || record.at,
          lane,
          x: 0,
          y: 0,
          w: 0,
          h: 0,
        };
        lane.markers.push(marker);
        markers.push(marker);
      }
    }
  }
  SWIMLANE_BUILD.count = records.length;
  const list = [...lanes.values()];
  const handbookFirst = new Map();
  for (const lane of list) {
    if (lane.kind !== "projectHandbook") continue;
    const known = handbookFirst.get(lane.handbook);
    if (known === undefined || lane.first < known) handbookFirst.set(lane.handbook, lane.first);
  }
  list.sort((a, b) => {
    const kindA = SWIMLANE_KINDS.indexOf(a.kind);
    const kindB = SWIMLANE_KINDS.indexOf(b.kind);
    if (kindA !== kindB) return kindA - kindB;
    if (a.kind === "projectHandbook" && a.handbook !== b.handbook) {
      const firstA = handbookFirst.get(a.handbook);
      const firstB = handbookFirst.get(b.handbook);
      if (firstA !== firstB) return firstA - firstB;
      return a.handbook.localeCompare(b.handbook);
    }
    return a.first - b.first;
  });
  // Group lanes by scope (and by handbook for project handbooks) and compute each row's
  // vertical offset once so the canvas and hit-test never rescan for group positions.
  const groups = [];
  let cursorY = 0;
  list.forEach((lane, index) => {
    const info = swimlaneGroupOf(lane);
    lane.groupKey = info.key;
    lane.groupLabel = info.label;
    lane.index = index;
    let group = groups[groups.length - 1];
    if (!group || group.key !== info.key) {
      group = {
        key: info.key,
        kind: lane.kind,
        handbook: lane.handbook,
        label: info.label,
        startIndex: index,
        count: 0,
        lanes: [],
        yOffset: cursorY,
      };
      groups.push(group);
      cursorY += SWIMLANE_GROUP_HEIGHT;
    }
    lane.yOffset = cursorY;
    cursorY += SWIMLANE_LANE_HEIGHT;
    group.count += 1;
    group.lanes.push(lane);
  });
  SWIMLANE.lanes = list;
  SWIMLANE.groups = groups;
  SWIMLANE.contentHeight = cursorY;
  SWIMLANE.markers = markers;
  SWIMLANE.compactions = compactions;
}

/** Take the records of a session and build its lanes. */
function swimlaneSetRecords(records) {
  SWIMLANE.seenKeys = new Set();
  SWIMLANE.records = swimlaneDeduplicate(Array.isArray(records) ? records : [], SWIMLANE.seenKeys);
  SWIMLANE.evidence = swimlaneSummarizeEvidence(SWIMLANE.records);
  SWIMLANE_BUILD.lanes = new Map();
  SWIMLANE_BUILD.markers = [];
  SWIMLANE_BUILD.compactions = [];
  SWIMLANE_BUILD.count = 0;
  swimlaneBuild(0);
  SWIMLANE.window = swimlaneFullRange();
  SWIMLANE.playhead = null;
}

/**
 * Add the records that came while the session is watched.
 *
 * The lanes grow with the records; a window that showed the whole session shows the whole
 * session again.
 */
function swimlaneAppendRecords(added) {
  const list = swimlaneDeduplicate(Array.isArray(added) ? added : [], SWIMLANE.seenKeys);
  if (!list.length) return;
  const full = swimlaneFullRange();
  const wasFull = SWIMLANE.window && SWIMLANE.window.from === full.from && SWIMLANE.window.to === full.to;
  SWIMLANE.records = SWIMLANE.records.concat(list);
  SWIMLANE.evidence = swimlaneSummarizeEvidence(SWIMLANE.records);
  swimlaneBuild(SWIMLANE_BUILD.count);
  if (wasFull) SWIMLANE.window = swimlaneFullRange();
}

/** The axis of the view: the wall clock or the step number. */
function swimlaneSetAxis(axis) {
  SWIMLANE.axis = axis === "step" ? "step" : "time";
  SWIMLANE.window = swimlaneFullRange();
}

/** Show only the part of the session between two values of the axis. */
function swimlaneSetWindow(from, to) {
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  SWIMLANE.window = high > low ? { from: low, to: high } : swimlaneFullRange();
}

/** The whole session is shown again. */
function swimlaneResetWindow() {
  SWIMLANE.window = swimlaneFullRange();
}

/** Put the playhead on a step of the session. */
function swimlaneSetPlayhead(index) {
  SWIMLANE.playhead = index === null || index === undefined ? null : index;
  return SWIMLANE.playhead;
}

/** The text the tooltip of a marker shows. */
function swimlaneDescribe(marker) {
  const colour = scopeColourOf(marker.lane.kind);
  const lines = [
    marker.id,
    colour.label + (marker.lane.scopeId ? " · " + marker.lane.scopeId : ""),
    marker.form + " · " + marker.reason,
    marker.tokens + " tokens" + (marker.bytes > 0 ? " · " + marker.bytes + " B" : ""),
    swimlaneEvidenceLabel(marker.evidence || "selection-only"),
  ];
  return lines.join("\\n");
}
`
