import { MIX_LIVE_VIEW } from "./mix-live-view.js"
import { MIX_PANEL_VIEW } from "./mix-panel.js"
import { SWIMLANE_PANEL_VIEW } from "./swimlane-panel.js"

/**
 * The tab of the live context mix: the sessions, the mix of their instructions and the
 * timeline of the session.
 *
 * The tab reads the two neutral routes of the service through the studio: the summaries of
 * the sessions and their steps. The steps travel without their text — the text of a delivery
 * is fetched when the delivery is picked in the shared detail panel.
 *
 * A session that is live is followed with a stream, a session that is gone is replayed from
 * its records — the same records, read the same way.
 */
export const SESSIONS_PANEL_VIEW = `${MIX_LIVE_VIEW}
${MIX_PANEL_VIEW}
${SWIMLANE_PANEL_VIEW}
const SESSIONS_PANEL = {
  summaries: [],
  selected: null,
  requested: null,
  source: null,
  records: [],
  lastSeq: 0,
  pending: [],
  flushScheduled: false,
};

function parseSessionRequest(raw) {
  const text = String(raw || "").trim();
  if (!text) return null;
  const sep = text.indexOf("|");
  if (sep > 0 && sep < text.length - 1) {
    return { program: text.slice(0, sep), session: text.slice(sep + 1) };
  }
  return { program: "", session: text };
}

function findMatchingSession(summaries, target) {
  if (!target || !target.session) return null;
  const matches = (summaries || []).filter((summary) =>
    target.program
      ? summary.program === target.program && summary.session === target.session
      : summary.session === target.session,
  );
  if (matches.length === 0) return null;
  return matches.find((summary) => summary.live) || matches[0];
}

function setHashSession(session) {
  if (!session) return;
  try {
    history.replaceState(null, "", "#session=" + encodeURIComponent(session));
  } catch {
    // Hash mirroring is optional.
  }
}

function syncRattorneySessionLink() {
  const link = document.getElementById("sessionRattorneyLink");
  const taskLink = document.getElementById("sessionClaimedTaskLink");
  const base = typeof COCKPITS === "object" && COCKPITS && typeof COCKPITS.rattorney === "string"
    ? COCKPITS.rattorney.replace(/\\/+$/, "")
    : "";
  const selected = SESSIONS_PANEL.selected;
  const sessionId = selected?.session || SESSIONS_PANEL.requested?.session || "";
  if (link) {
    if (!base || !sessionId) {
      link.hidden = true;
      if (typeof link.removeAttribute === "function") link.removeAttribute("href");
      else link.href = "";
    } else {
      link.href = base + "/?q=" + encodeURIComponent(sessionId);
      link.hidden = false;
    }
  }
  if (taskLink) {
    const claimedId = selected?.claimedTask && typeof selected.claimedTask.id === "string" ? selected.claimedTask.id : "";
    if (!base || !claimedId) {
      taskLink.hidden = true;
      if (typeof taskLink.removeAttribute === "function") taskLink.removeAttribute("href");
      else taskLink.href = "";
    } else {
      taskLink.href = base + "/?task=" + encodeURIComponent(claimedId);
      taskLink.hidden = false;
    }
  }
}

/** The tab of the live context mix, as the browser sees it. */
function renderSessionsTab() {
  return [
    '<div class="sessions-panel">',
    '  <div class="row sessions-row">',
    '    <label class="lc-field-label" for="sessionSelect">Session</label>',
    '    <select class="lc-input" id="sessionSelect"></select>',
    '    <button class="lc-button lc-button-small" id="sessionRefresh" type="button">Refresh</button>',
    '    <a id="sessionClaimedTaskLink" class="lc-docs-link" target="_blank" rel="noopener noreferrer" hidden>Claimed task</a>',
    '    <a id="sessionRattorneyLink" class="lc-docs-link" target="_blank" rel="noopener noreferrer" hidden>Tasks in rattorney</a>',
    '    <span id="sessionStatus" class="lc-small-print"></span>',
    '  </div>',
    renderMixPanel(),
    renderSwimlanePanel(),
    '</div>',
  ].join("\\n");
}

/** The sessions of the machine, read from the studio. */
async function loadSessions(force) {
  if (SESSIONS_PANEL.summaries.length && !force && !SESSIONS_PANEL.requested) {
    renderSessionOptions();
    syncRattorneySessionLink();
    followSelectedSession();
    return;
  }
  const status = document.getElementById("sessionStatus");
  try {
    const response = await fetch("/api/sessions");
    const summaries = await response.json();
    SESSIONS_PANEL.summaries = Array.isArray(summaries) ? summaries : [];
    renderSessionOptions();
    if (SESSIONS_PANEL.requested) {
      const requested = SESSIONS_PANEL.requested;
      const match = findMatchingSession(SESSIONS_PANEL.summaries, requested);
      if (match) {
        SESSIONS_PANEL.requested = null;
        selectSession(match.program, match.session);
        return;
      }
      closeSessionStream();
      SESSIONS_PANEL.selected = null;
      SESSIONS_PANEL.records = [];
      SESSIONS_PANEL.lastSeq = 0;
      syncRattorneySessionLink();
      if (status) {
        status.textContent =
          'Session "' + requested.session + '" was not found in local rizzstructions history.';
      }
      return;
    }
    if (!SESSIONS_PANEL.selected && SESSIONS_PANEL.summaries.length) {
      const live = SESSIONS_PANEL.summaries.find((summary) => summary.live) || SESSIONS_PANEL.summaries[0];
      selectSession(live.program, live.session);
      return;
    }
    syncRattorneySessionLink();
    followSelectedSession();
  } catch (error) {
    if (status) status.textContent = "the sessions are not readable: " + error;
  }
}

/** The time of the day a session started, as the picker shows it. */
function sessionTime(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return "";
  const pad = (number) => String(number).padStart(2, "0");
  return pad(date.getHours()) + ":" + pad(date.getMinutes());
}

/**
 * The list of the sessions, live ones first.
 *
 * Every option names the program, the start time and the number of steps; the ids of the
 * session stay in the value of the option, where they are read and not shown.
 */
function renderSessionOptions() {
  const select = document.getElementById("sessionSelect");
  if (!select) return;
  select.innerHTML = "";
  for (const summary of SESSIONS_PANEL.summaries) {
    const option = document.createElement("option");
    option.value = summary.program + "|" + summary.session;
    const evSuffix =
      summary.evidence === "selection-only"
        ? " · selection only (legacy)"
        : summary.evidence === "mixed"
          ? " · mixed evidence"
          : summary.evidence === "unconfirmed-legacy"
            ? " · unconfirmed legacy"
            : "";
    option.textContent =
      summary.program +
      " · " + sessionTime(summary.startedAt) +
      " · " + summary.steps + " steps" +
      (summary.live ? " · live" : "") +
      evSuffix;
    select.appendChild(option);
  }
  if (SESSIONS_PANEL.selected) {
    select.value = SESSIONS_PANEL.selected.program + "|" + SESSIONS_PANEL.selected.session;
  }
}

/** The number of the last record of a session: the sequence grows with every record. */
function sessionLastSeq(records) {
  let last = 0;
  for (const record of records || []) {
    if (typeof record.seq === "number" && record.seq > last) last = record.seq;
  }
  return last;
}

/** Show one session: its records, and then the steps that come. */
async function selectSession(program, session) {
  SESSIONS_PANEL.selected = { program, session };
  SESSIONS_PANEL.requested = null;
  renderSessionOptions();
  syncRattorneySessionLink();
  setHashSession(session);
  const status = document.getElementById("sessionStatus");
  if (status) status.textContent = "loading…";
  try {
    const response = await fetch(
      "/api/steps?program=" + encodeURIComponent(program) + "&session=" + encodeURIComponent(session),
    );
    const records = await response.json();
    SESSIONS_PANEL.records = Array.isArray(records) ? records : [];
    SESSIONS_PANEL.lastSeq = sessionLastSeq(SESSIONS_PANEL.records);
    SESSIONS_PANEL.pending = [];
    mixSetSession(program, session, SESSIONS_PANEL.records.slice());
    swimlaneSetSession(program, session, SESSIONS_PANEL.records.slice());
  } catch (error) {
    if (status) status.textContent = "the steps are not readable: " + error;
    return;
  }
  followSession(program, session, SESSIONS_PANEL.lastSeq);
}

/** Close the stream of the session that is watched: a stream nobody reads is a leak. */
function closeSessionStream() {
  if (SESSIONS_PANEL.source) {
    SESSIONS_PANEL.source.close();
    SESSIONS_PANEL.source = null;
  }
}

/**
 * Follow the steps of a session as they come.
 *
 * The stream starts behind the last record that is known: the service would otherwise send
 * the whole session again, and the panel would hold every record twice.
 */
function followSession(program, session, after) {
  closeSessionStream();
  const status = document.getElementById("sessionStatus");
  if (typeof EventSource === "undefined") {
    if (status) status.textContent = "the browser cannot follow a stream: the session is shown as it was recorded.";
    return;
  }
  const url =
    "/api/steps?program=" + encodeURIComponent(program) +
    "&session=" + encodeURIComponent(session) +
    "&follow=true&after=" + encodeURIComponent(String(after || 0));
  const source = new EventSource(url);
  SESSIONS_PANEL.source = source;
  const evidenceHint = () => {
    const ev = MIX.evidence && MIX.evidence.kind;
    if (ev === "selection-only") return " · selection only (legacy)";
    if (ev === "mixed") return " · mixed evidence (includes legacy selection-only)";
    if (ev === "unconfirmed-legacy") return " · unconfirmed legacy";
    return "";
  };
  source.onopen = () => {
    if (status) status.textContent = "live" + evidenceHint();
  };
  source.onmessage = (event) => {
    try {
      const record = JSON.parse(event.data);
      if (!record || typeof record.seq !== "number") return;
      if (record.seq <= SESSIONS_PANEL.lastSeq) return;
      const key = mixStepKey(record);
      if (key && MIX.seenKeys.has(key)) return;
      SESSIONS_PANEL.lastSeq = record.seq;
      SESSIONS_PANEL.pending.push(record);
      scheduleFlush();
    } catch {
      // A record that cannot be read is skipped: the stream itself stays alive.
    }
  };
  source.onerror = () => {
    if (status) status.textContent = "the service is offline: the session is shown as it was recorded." + evidenceHint();
  };
}

/**
 * Follow the session that is shown.
 *
 * The page draws the tab again whenever it renders, and the stream of a tab belongs to its
 * tab: a tab that is opened anew has to follow its session again, or the view keeps the
 * state of the moment the tab was left.
 */
function followSelectedSession() {
  const selected = SESSIONS_PANEL.selected;
  if (!selected) return;
  followSession(selected.program, selected.session, SESSIONS_PANEL.lastSeq);
}

/**
 * Draw the records that arrived, at most once per frame.
 *
 * A stream sends its records one by one; drawing the panel for every one of them costs a
 * redraw of the whole session per record.
 */
function scheduleFlush() {
  if (SESSIONS_PANEL.flushScheduled) return;
  SESSIONS_PANEL.flushScheduled = true;
  const flush = () => {
    SESSIONS_PANEL.flushScheduled = false;
    flushPendingRecords();
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(flush);
    return;
  }
  if (typeof setTimeout === "function") {
    setTimeout(flush, 16);
    return;
  }
  flush();
}

/** Add the records that arrived to the session, the mix and the timeline. */
function flushPendingRecords() {
  if (!SESSIONS_PANEL.pending.length) return;
  const added = SESSIONS_PANEL.pending;
  SESSIONS_PANEL.pending = [];
  SESSIONS_PANEL.records = SESSIONS_PANEL.records.concat(added);
  mixAppendRecords(added);
  swimlaneGrow(added);
}

/** The tab of the live context mix listens to the page. */
function bindSessionsEvents() {
  const select = document.getElementById("sessionSelect");
  if (!select) return;
  const canvas = document.getElementById("mixCanvas");
  if (canvas && window.STUDIO_MIX) window.STUDIO_MIX.init(canvas);
  mixBindViews();
  bindSwimlaneEvents();
  // The page draws the tab again whenever it renders, so the listeners belong to the
  // elements of this drawing: the old ones are gone with the old elements.
  select.addEventListener("change", () => {
    const parts = select.value.split("|");
    if (parts.length === 2) selectSession(parts[0], parts[1]);
  });
  document.getElementById("sessionRefresh")?.addEventListener("click", () => loadSessions(true));
  loadSessions(false);
}

/**
 * The stream of the tab belongs to the tab.
 *
 * The page draws the tabs again whenever it renders, and a stream that outlives its tab
 * keeps sending records into a panel that is not on the page any more.
 */
window.STUDIO_SESSIONS = {
  close: closeSessionStream,
  request: (raw) => {
    SESSIONS_PANEL.requested = parseSessionRequest(raw);
  },
};
`
