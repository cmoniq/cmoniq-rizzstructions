import type { IncomingMessage, ServerResponse } from "node:http"
import { historyKey, recordEvidenceOf, type InjectionStepRecord } from "./history-protocol.js"
import type { HistoryStore } from "./history-store.js"

/**
 * The routes of the history: the sessions of the service and their steps.
 *
 * The routes are neutral: they answer with the record of the history and nothing else, and
 * they carry the headers a local interface needs. A view of the machine — in the browser, in a
 * terminal, in another program — reads the same two routes.
 */

/** The headers that let a local interface read the history of the service. */
export function corsHeaders(): Record<string, string> {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, last-event-id",
  }
}

/** Claimed task reference exposed on `/api/sessions` for direct rattorney UI links. */
export interface SessionClaimedTaskRef {
  readonly id: string
  readonly project?: string
}

/** Extract a session's claimed task reference from its published `contract` state snapshot. */
export function claimedTaskFromContractState(contractState: unknown): SessionClaimedTaskRef | undefined {
  const ct = (contractState as { requirements?: { claimedTask?: { id?: unknown; project?: unknown } } } | undefined)
    ?.requirements?.claimedTask
  if (!ct || typeof ct.id !== "string" || !ct.id.trim()) return undefined
  return {
    id: ct.id.trim(),
    ...(typeof ct.project === "string" && ct.project.trim() ? { project: ct.project.trim() } : {}),
  }
}

/** What the routes of the history need. */
export interface HistoryRouteOptions {
  /** The history of the service. */
  readonly history: HistoryStore
  /** Whether a session is live in the service. */
  readonly live: (program: string, session: string) => boolean
  /** Optional lookup for the session's currently claimed rattorney task. */
  readonly claimedTaskOf?: (program: string, session: string) => SessionClaimedTaskRef | undefined
}

/** The filter a reader of the steps names. */
export interface StepFilter {
  readonly program?: string
  readonly session?: string
  readonly after: number
}

/**
 * Answer the routes of the history, when the request names one.
 *
 * The answer tells the caller whether the request was a route of the history: a route that was
 * answered is never answered twice.
 */
export function handleHistoryRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: string,
  options: HistoryRouteOptions,
): boolean {
  const path = url.split("?")[0]
  if (request.method !== "GET") return false
  if (path !== "/api/sessions" && path !== "/api/steps") return false

  const query = new URL(url, "http://localhost").searchParams
  if (path === "/api/sessions") {
    const summaries = options.history.summaries(options.live).map((summary) => {
      const claimedTask = options.claimedTaskOf?.(summary.program, summary.session)
      return claimedTask ? { ...summary, claimedTask } : summary
    })
    send(response, 200, summaries)
    return true
  }

  const filter: StepFilter = {
    ...(query.get("program") ? { program: query.get("program") as string } : {}),
    ...(query.get("session") ? { session: query.get("session") as string } : {}),
    after: afterOf(query.get("after"), request.headers["last-event-id"]),
  }
  // The text of the instructions travels only when the reader asks for it: a heatmap of a
  // session needs the shapes, not the words.
  const includeText = query.get("includeText") === "true"
  const follow = query.get("follow") === "true" || String(request.headers.accept ?? "").includes("text/event-stream")
  if (follow) {
    streamSteps(response, filter, includeText, options.history)
    return true
  }
  const records = options.history.read({ ...filter, includeText })
  send(response, 200, records)
  return true
}

/**
 * The steps of the sessions as a stream of events.
 *
 * The stream replays the steps the reader has not seen and stays open for the ones that come.
 * The id of an event is the sequence number of its record, so that a reader that reconnects
 * tells the service where it left off.
 */
export function streamSteps(
  response: ServerResponse,
  filter: StepFilter,
  includeText: boolean,
  history: HistoryStore,
): void {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    ...corsHeaders(),
  })
  // The headers leave at once: a browser that waits for the first record does not know that
  // the stream is open, and a stream it does not know about is a stream it cannot trust.
  response.flushHeaders()
  const sent = new Map<string, number>()
  const write = (record: InjectionStepRecord): void => {
    const key = historyKey(record.program, record.session)
    if (record.seq <= (sent.get(key) ?? filter.after)) return
    sent.set(key, record.seq)
    const normalized: InjectionStepRecord =
      record.evidence !== undefined ? record : { ...record, evidence: recordEvidenceOf(record) }
    const body = includeText ? normalized : withoutText(normalized)
    response.write(`id: ${record.seq}\ndata: ${JSON.stringify(body)}\n\n`)
  }
  for (const record of history.read({ ...filter, includeText })) write(record)

  const unsubscribe = history.subscribe((record) => {
    if (filter.program && filter.program !== record.program) return
    if (filter.session && filter.session !== record.session) return
    write(record)
  })
  const stop = (): void => {
    unsubscribe()
    response.end()
  }
  response.on("close", stop)
  response.on("error", stop)
}

/** The answer of a route, written as JSON. */
function send(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
    ...corsHeaders(),
  })
  response.end(text)
}

/** The sequence number the reader has seen already. */
function afterOf(query: string | null, header: string | string[] | undefined): number {
  const raw = query ?? (Array.isArray(header) ? header[0] : header)
  const parsed = Number(raw ?? "0")
  return Number.isFinite(parsed) ? parsed : 0
}

/** The record without the text of its instructions — the fast shape of a heatmap. */
function withoutText(record: InjectionStepRecord): InjectionStepRecord {
  return {
    ...record,
    deliveries: record.deliveries.map((delivery) => {
      const { text: _text, ...rest } = delivery
      return rest
    }),
  }
}
