import { request as httpRequest } from "node:http"
import { join } from "node:path"
import type { IncomingMessage, ServerResponse } from "node:http"
import { readServiceAddress, serviceStateDir } from "../service/address.js"
import { corsHeaders } from "../service/history-routes.js"
import { HistoryStore } from "../service/history-store.js"
import { historyKey, type InjectionStepRecord, type SessionSummary } from "../service/history-protocol.js"

/**
 * The source of the telemetry for the studio: the service of the machine, or its files.
 *
 * The studio reads the injections of the machine through the two neutral routes of the
 * service. When the service is not there, the records of the sessions are still on the disk,
 * and the studio reads them there — a view of a session that is gone must not depend on a
 * process that is not running.
 */

/** How often the studio looks at the disk for the records that appeared. */
const DISK_POLL_MS = 1000

/** The filter a reader of the steps names. */
export interface StepQuery {
  /** The program that owns the session. */
  readonly program?: string
  /** The id of the session inside its program. */
  readonly session?: string
  /** The sequence number the reader has seen already. */
  readonly after?: number
  /** Whether the text of the instructions is wanted. */
  readonly includeText?: boolean
}

/** The options of the source of the telemetry. */
export interface TelemetrySourceOptions {
  /** The environment the state directory is taken from. */
  readonly env?: NodeJS.ProcessEnv
  /** The directory the records of the sessions live in. */
  readonly historyDir?: string
}

/** The url of the service of the machine — nothing when no service announced itself. */
export function serviceUrlOf(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return readServiceAddress(env)?.url
}

/** The directory the records of the sessions live in. */
export function historyDirOf(options: TelemetrySourceOptions = {}): string {
  const env = options.env ?? process.env
  return options.historyDir ?? join(serviceStateDir(env), "history")
}

/**
 * Ask the service for the resource and pass its answer on.
 *
 * The answer is passed on as it is — the body of the stream and the headers with it — so
 * that the studio is a window to the service and not a second reading of it. The answer
 * says whether the service was there: a service that is not there leaves the answer of the
 * studio to be written by the caller.
 */
export function proxyToService(
  target: URL,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const headers: Record<string, string> = { accept: request.headers.accept ?? "application/json" }
    const lastEventId = request.headers["last-event-id"]
    if (lastEventId) headers["last-event-id"] = String(lastEventId)
    // connection: outside — the service of rizzstructions itself
    const upstream = httpRequest(
      {
        host: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: "GET",
        headers,
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, {
          "content-type": answer.headers["content-type"] ?? "application/json",
          "cache-control": "no-store",
        })
        answer.pipe(response)
        resolve(true)
      },
    )
    upstream.on("error", () => resolve(false))
    // A browser that closes the stream must not leave the service streaming into the void:
    // the request to the service dies with the answer that carried it.
    response.on("close", () => upstream.destroy())
    upstream.end()
  })
}

/**
 * The stores of the history, one per directory.
 *
 * A store is opened read-only so the studio never archives or writes files of the service,
 * while still caching file summaries and identities across requests.
 */
const STORES = new Map<string, HistoryStore>()

/** The read-only store of a directory of history — the same store for every reader of it. */
function storeOf(dir: string): HistoryStore {
  const known = STORES.get(dir)
  if (known) return known
  const store = new HistoryStore({ dir, readOnly: true })
  STORES.set(dir, store)
  return store
}

/** The summaries of the sessions, read from the files of the history. */
export function offlineSummaries(options: TelemetrySourceOptions = {}): SessionSummary[] {
  const store = storeOf(historyDirOf(options))
  return store.summaries(() => false)
}

/** The steps of the sessions, read from the files of the history. */
export function offlineSteps(query: StepQuery, options: TelemetrySourceOptions = {}): InjectionStepRecord[] {
  const store = storeOf(historyDirOf(options))
  return store.read({
    ...(query.program ? { program: query.program } : {}),
    ...(query.session ? { session: query.session } : {}),
    ...(query.after !== undefined ? { after: query.after } : {}),
    ...(query.includeText !== undefined ? { includeText: query.includeText } : {}),
  })
}

/**
 * The steps of the sessions as a stream of events, read from the files of the history.
 *
 * A browser that follows a session speaks the stream of events; the studio that answers
 * for the service of the machine has to speak it too, or the browser refuses the answer
 * of a route that is not a stream.
 */
export function offlineFollow(query: StepQuery, response: ServerResponse, options: TelemetrySourceOptions = {}): void {
  const store = storeOf(historyDirOf(options))
  const baseAfter = query.after ?? 0
  const includeText = query.includeText === true
  const filter = {
    ...(query.program ? { program: query.program } : {}),
    ...(query.session ? { session: query.session } : {}),
    includeText,
  }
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
  const singleKey = query.program && query.session ? historyKey(query.program, query.session) : undefined
  const flush = (): void => {
    if (response.destroyed || response.writableEnded) return
    const after = singleKey ? (sent.get(singleKey) ?? baseAfter) : baseAfter
    for (const record of store.read({ ...filter, after })) {
      const key = historyKey(record.program, record.session)
      if (record.seq <= (sent.get(key) ?? baseAfter)) continue
      sent.set(key, record.seq)
      response.write(`id: ${record.seq}\ndata: ${JSON.stringify(record)}\n\n`)
    }
  }
  flush()
  // The store of the studio is read-only, so nothing pushes records to it: the studio polls
  // the disk for records past the last sequence number it sent.
  const timer = setInterval(flush, DISK_POLL_MS)
  timer.unref()
  const stop = (): void => {
    clearInterval(timer)
    response.end()
  }
  response.on("close", stop)
  response.on("error", stop)
}
