/**
 * The model of the mix: the prompts of a session and the deliveries they got.
 *
 * The live view, the list beside it and the detail panel read one model, so that one
 * selection speaks for all three. The model knows the weight of a prompt (the tokens of all
 * its deliveries, every form counted) and the steps that passed since its last delivery.
 *
 * The view assumes that the palette of the telemetry is already in the script — the studio
 * puts the palette before the mix.
 */
export const MIX_MODEL = `
const MIX = {
  records: [],
  seenKeys: new Set(),
  prompts: [],
  allPrompts: [],
  evidence: { kind: "confirmed", confirmed: 0, unconfirmedLegacy: 0, selectionOnly: 0, unknown: 0 },
  selected: null,
  program: "",
  session: "",
  playhead: null,
  listeners: {},
};

/** Delivery evidence quality of a history record (older records without 'evidence' establish selection only). */
function mixEvidenceOf(record) {
  return (record && record.evidence) || "selection-only";
}

/** Human-readable label for a delivery evidence quality value. */
function mixEvidenceLabel(evidence) {
  if (evidence === "selection-only") return "selection only (legacy)";
  if (evidence === "unconfirmed-legacy") return "unconfirmed legacy";
  if (evidence === "unknown") return "unknown handoff";
  return "confirmed delivery";
}

/** Canonical step identity used to deduplicate records across live replay and reconnects. */
function mixStepKey(record) {
  if (!record) return "";
  const base = String(record.program || "") + "/" + String(record.session || "");
  if (record.eventId) {
    const slot = record.momentIndex !== undefined && record.momentIndex !== null ? String(record.momentIndex) : String(record.moment || "");
    return base + "#ev:" + String(record.eventId) + ":" + slot;
  }
  if (typeof record.seq === "number" && record.seq > 0) return base + "#seq:" + String(record.seq) + ":" + String(record.at || 0) + ":" + String(record.moment || "");
  return base + "#step:" + String(record.step || 0) + ":" + String(record.at || 0) + ":" + String(record.moment || "");
}

/** Summarize evidence quality across a slice of records. */
function mixSummarizeEvidence(records) {
  let confirmed = 0, unconfirmedLegacy = 0, selectionOnly = 0, unknown = 0;
  for (const record of records || []) {
    const ev = mixEvidenceOf(record);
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

/** Filter out duplicate records by canonical step identity in order. */
function mixDeduplicate(records, seen) {
  const unique = [];
  for (const record of records || []) {
    const key = mixStepKey(record);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    unique.push(record);
  }
  return unique;
}

/** The id of the prompt behind a delivery: a skill is one prompt in many forms. */
function mixPromptId(deliveryId) {
  const id = String(deliveryId || "");
  if (id.indexOf("skill:") !== 0) return id;
  return id.split(":").slice(0, 2).join(":");
}

/**
 * The prompts of the visible part of the session.
 *
 * The visible part is a count of records, not a copy of them: a copy for every prompt of the
 * list made the cost of a draw grow with the size of the session.
 */
function mixBuildVisible(limit) {
  return mixSorted(mixExtend(new Map(), MIX.records, 0, limit));
}

/**
 * How many records the mix shows.
 *
 * The count answers what the list beside the live view needs — the steps since the last
 * delivery — without cutting a copy of the records for every prompt: the copy made the
 * cost of a draw grow with the size of the session.
 */
function mixVisibleCount() {
  if (MIX.playhead === null || MIX.playhead === undefined) return MIX.records.length;
  return Math.min(MIX.playhead + 1, MIX.records.length);
}

/**
 * The prompts of a list of records, ordered by their weight.
 *
 * A prompt is a rule id, or a skill id without the form it was delivered in: the forms of
 * one prompt are one prompt.
 */
function mixBuild(records) {
  const prompts = mixExtend(new Map(), records, 0);
  return mixSorted(prompts);
}

/**
 * Add the records of a session to the prompts that are known already.
 *
 * The map holds the prompts, the records from the given index on are read, and the kinds of the
 * prompts are set from the scopes of the last record: a scope that arrives late changes
 * the kind of the prompt it belongs to.
 */
function mixExtend(prompts, records, from, limit) {
  const list = records || [];
  const end = typeof limit === "number" ? Math.min(list.length, limit) : list.length;
  const last = end > 0 ? list[end - 1] : null;
  const scopes = (last && last.scopes) || {};
  const ensure = (id, scopeId) => {
    let prompt = prompts.get(id);
    if (!prompt) {
      prompt = { id, scopeId: scopeId || "", kind: scopeKindOf(scopeId || "", scopes), weight: 0, bytes: 0, evidence: "", deliveries: [], lastIndex: -1 };
      prompts.set(id, prompt);
    }
    if (scopeId && !prompt.scopeId) {
      prompt.scopeId = scopeId;
    }
    return prompt;
  };
  for (let index = from; index < end; index += 1) {
    const record = list[index];
    const evidence = mixEvidenceOf(record);
    if (evidence !== "unknown") {
      for (const delivery of record.deliveries || []) {
        const prompt = ensure(mixPromptId(delivery.id), delivery.scope || "");
        prompt.weight += delivery.tokens || 0;
        prompt.bytes += delivery.bytes || 0;
        prompt.evidence = !prompt.evidence ? evidence : (prompt.evidence === evidence ? evidence : "mixed");
        prompt.lastIndex = index;
        prompt.deliveries.push({
          id: delivery.id,
          promptId: prompt.id,
          form: delivery.form || "full",
          reason: delivery.reason || "activation",
          tokens: delivery.tokens || 0,
          bytes: delivery.bytes || 0,
          evidence,
          downgradedFromFull: Boolean(delivery.downgradedFromFull),
          boundary: delivery.boundary || "",
          step: index + 1,
          moment: record.moment || "",
          seq: record.seq,
          at: delivery.emittedAt || record.emittedAt || record.at,
        });
      }
    }
    for (const prompt of record.activePrompts || []) {
      ensure(prompt.id, prompt.scope || "");
    }
  }
  for (const prompt of prompts.values()) {
    prompt.kind = scopeKindOf(prompt.scopeId, scopes);
  }
  return prompts;
}

/** The prompts of a map, heaviest first. */
function mixSorted(prompts) {
  const result = [...prompts.values()];
  result.sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1));
  return result;
}

/** The weight of all prompts of the session together. */
function mixTotalWeight(prompts) {
  let total = 0;
  for (const prompt of prompts || []) total += prompt.weight;
  return total;
}

/**
 * The steps that passed since the last delivery of a prompt.
 *
 * The second argument is the number of the visible records — or the records themselves,
 * for a caller that has them at hand.
 */
function mixStepsSince(prompt, countOrRecords) {
  const count = typeof countOrRecords === "number" ? countOrRecords : (countOrRecords || []).length;
  if (!prompt || prompt.lastIndex < 0) return count;
  return Math.max(0, count - 1 - prompt.lastIndex);
}

/** The share of the weight of a prompt among all prompts of the session. */
function mixShare(prompt, prompts) {
  const total = mixTotalWeight(prompts);
  return total > 0 ? prompt.weight / total : 0;
}

/** Take the records of a session and build its prompts. */
function mixSetRecords(records) {
  MIX.seenKeys = new Set();
  MIX.records = mixDeduplicate(Array.isArray(records) ? records : [], MIX.seenKeys);
  MIX.evidence = mixSummarizeEvidence(MIX.records);
  MIX.playhead = null;
  mixRebuild();
}

/**
 * Take a session: the names it is fetched under and the records it has.
 *
 * The names are needed when a delivery asks for its own text: the text is fetched under the
 * session the delivery belongs to.
 */
function mixSetSession(program, session, records) {
  MIX.program = program || "";
  MIX.session = session || "";
  mixSetRecords(records);
}

/**
 * Add the records that arrived while the session is watched.
 *
 * The prompts of the whole session grow with them; the visible prompts only grow when the
 * mix shows the whole session — under a playhead the visible part of the session stands
 * still.
 */
function mixAppendRecords(added) {
  const list = mixDeduplicate(Array.isArray(added) ? added : [], MIX.seenKeys);
  if (!list.length) return;
  const from = MIX.records.length;
  MIX.records = MIX.records.concat(list);
  MIX.evidence = mixSummarizeEvidence(MIX.records);
  const prompts = new Map(MIX.allPrompts.map((prompt) => [prompt.id, prompt]));
  mixExtend(prompts, MIX.records, from);
  MIX.allPrompts = mixSorted(prompts);
  if (MIX.playhead === null || MIX.playhead === undefined) MIX.prompts = MIX.allPrompts;
  mixNotify("records");
}

/** Put the playhead on a step of the session: the mix shows the session as it stood. */
function mixSetPlayhead(index) {
  MIX.playhead = index === null || index === undefined ? null : index;
  MIX.prompts = mixBuildVisible(mixVisibleCount());
  mixNotify("playhead");
}

/** Build the prompts of the visible records and of the whole session again. */
function mixRebuild() {
  MIX.prompts = mixBuildVisible(mixVisibleCount());
  MIX.allPrompts = mixBuild(MIX.records);
  mixNotify("records");
}

/** The prompt of an id, if the session has it. */
function mixPromptOf(id) {
  return MIX.prompts.find((prompt) => prompt.id === id) || null;
}

/** The deliveries of the selected prompt in the whole session. */
function mixDeliveriesOfSelected() {
  const prompt = MIX.allPrompts.find((entry) => entry.id === MIX.selected);
  return prompt ? prompt.deliveries : [];
}

/** Select a prompt: the list, the live view and the detail panel follow. */
function mixSelect(id) {
  MIX.selected = id;
  mixNotify("selection");
}

/**
 * A view of the mix tells the mix when it changed.
 *
 * The views are named, because the page draws the tab again whenever it renders: the view
 * of this drawing replaces the view of the last one, and it does not listen twice.
 */
function mixOnChange(name, listener) {
  MIX.listeners[name] = listener;
}

/** Tell every view of the mix that something changed, and what changed. */
function mixNotify(kind) {
  for (const listener of Object.values(MIX.listeners)) listener(kind || "records");
}
`
