import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { currentContext, withContext, withRequestContext } from "@cmoniq/cmoniq-logging"
import { isPlainObject } from "@cmoniq/cmoniq-config"
import { CONTRIBUTION_CONTRACT_VERSION } from "../contributions/contribution-types.js"
import {
  handleContributionGetRequest,
  handleContributionPostRequest,
} from "../contributions/handle-contribution-http.js"
import { SERVICE_STARTED, SERVICE_STOPPED } from "../logging/events.js"
import { reportNote } from "../logging/output.js"
import { clearServiceAddress, serviceStateDir, writeServiceAddress } from "./address.js"
import { claimedTaskFromContractState, corsHeaders, handleHistoryRoute } from "./history-routes.js"
import { openHistory } from "./open-history.js"
import { modelAccessOf } from "./model-access.js"
import { readBody } from "./read-body.js"
import type { ServiceAnswer } from "./protocol.js"
import { isEventRequest, isHandoffReport, isIdentificationRequest, isMachinePublication, isPublication } from "./request-guards.js"
import { openRequestOutcome, type RequestOutcome } from "./request-outcome.js"
import { handleEventPostRequest } from "./handle-event-post.js"
import { handleHandoffPostRequest } from "./handle-handoff-post.js"
import { openMomentStream } from "./stream-moments.js"
import { ServiceSessions } from "./sessions.js"

/**
 * The service of the machine: one service for every program.
 *
 * The service listens on the loopback interface, keeps the sessions of the programs apart and
 * answers three requests: its health, the state a program publishes and the moment a program
 * tells it about.
 */

/** The options of the service. */
export interface RizzstructionsServiceOptions {
  /** The directory the registry of the rules is read from. */
  readonly configDir: string
  /** The interface the service listens on (the loopback interface by default). */
  readonly host?: string
  /** The port the service listens on (a port of its own by default). */
  readonly port?: number
  /** Whether the service announces itself in the state directory (the default). */
  readonly announce?: boolean
  /** The environment the state directory is taken from. */
  readonly env?: NodeJS.ProcessEnv
  /** Optional explicit directory that remembers the sessions across restarts. */
  readonly memoryDir?: string
  /** Optional explicit path of the file that keeps the contracts of the sessions across restarts. */
  readonly contractFile?: string
  /**
   * The endpoint of the model access of the machine.
   *
   * The service asks quotapus and nothing else: quotapus holds the key of the subscription,
   * so the service never carries a key. Without an endpoint the service has no model at all:
   * the deterministic signals decide alone.
   */
  readonly modelEndpoint?: string
  /**
   * The directory the history of the injections lives in.
   *
   * A service that announces itself keeps its history in the state directory of the machine,
   * so that a view finds the sessions of the last days without being told where they are.
   */
  readonly historyDir?: string
}

/** The service that runs. */
export interface RizzstructionsService {
  /** The url of the service. */
  readonly url: string
  /** The port the service listens on. */
  readonly port: number
  /** The sessions the service keeps. */
  readonly sessions: ServiceSessions
  /** Resolves when the service stops — the command line waits for it. */
  readonly closed: Promise<void>
  /** Stop the service. */
  close(): Promise<void>
}

/** The answer of the service, written as JSON. */
function send(response: ServerResponse, status: number, answer: ServiceAnswer | Record<string, unknown>): void {
  const body = JSON.stringify(answer)
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
  })
  response.end(body)
}

/**
 * The refusal of a request: the answer to the caller and the line in the archive.
 *
 * The caller reads the answer, the archive keeps the reason: a request that was refused
 * leaves a trace that names the step and the kind of the refusal. The refusal is the outcome
 * line of the request, so the verdict and the fields of the line live in one place.
 */
function refuse(
  outcome: RequestOutcome,
  response: ServerResponse,
  status: number,
  kind: string,
  message: string,
): void {
  outcome.set({ status })
  outcome.end("refused", { level: "ERROR", message: `REFUSED: ${message}` })
  send(response, status, { ok: false, error: { kind, message } })
}

/**
 * The answer of the service to a request that it answered: the body and the outcome line.
 *
 * The line is written with the status of the answer, so that the archive of the service
 * tells which request was answered and which was refused.
 */
function answer(
  outcome: RequestOutcome,
  response: ServerResponse,
  status: number,
  body: ServiceAnswer | Record<string, unknown>,
): void {
  outcome.set({ status })
  outcome.end("answered")
  send(response, status, body)
}

/**
 * Start the service of the machine.
 *
 * The service announces itself in the state directory, so that the clients find it without
 * knowing a port; it removes the announcement when it stops.
 */
export async function startRizzstructionsService(
  options: RizzstructionsServiceOptions,
): Promise<RizzstructionsService> {
  const env = options.env ?? process.env
  const memoryDir =
    options.memoryDir ?? (options.announce !== false ? join(serviceStateDir(env), "session-memory") : undefined)
  const contractFile =
    options.contractFile ?? (options.announce !== false ? join(serviceStateDir(env), "contracts.json") : undefined)
  // The model access of the machine: quotapus and nothing else. A machine without it has no
  // model for the identification, and the deterministic signals decide alone.
  const model = modelAccessOf({ modelEndpoint: options.modelEndpoint, env })
  const history = openHistory(options, env)
  const sessions = new ServiceSessions({
    configDir: options.configDir,
    memoryDir,
    contractFile,
    env,
    ...(model ? { model } : {}),
    ...(history ? { history } : {}),
  })
  const startedAt = new Date().toISOString()
  /** Active `/moments?follow=true` SSE stream teardowns, closed promptly on `service.close()`. */
  const momentStreams = new Set<() => void>()

  /** Ensures service log lines carry `cmon_session` even when a caller sent no W3C baggage header. */
  const withSessionContext = <T>(program: string, session: string, fn: () => T): T =>
    currentContext().cmon_session ? fn() : withContext({ cmon_session: `${program}:${session}` }, fn)

  const server = createServer((request, response) => {
    // The lines of the service carry the trace of the caller: the headers of the request
    // bring the trace and the keys of the session that asked.
    void withRequestContext(request.headers, () => handle(request, response))
  })

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = request.url ?? "/"
    const method = request.method ?? "GET"
    const route = url.split("?")[0] ?? "/"
    if (method === "POST" && route === "/event") {
      await handleEventPostRequest(request, response, {
        sessions,
        isEventRequest,
        withSessionContext,
        send,
        answer,
        refuse,
      })
      return
    }
    if (method === "POST" && route === "/handoff") {
      await handleHandoffPostRequest(request, response, {
        sessions,
        isHandoffReport,
        withSessionContext,
        send,
        answer,
        refuse,
      })
      return
    }
    // One outcome line per request: the line is written when the request ends, with the
    // status of the answer — a request that was refused is that line.
    using outcome = openRequestOutcome(method, route)
    try {
      if (request.method === "OPTIONS") {
        // A local interface asks before it reads: the answer tells it that it may.
        outcome.set({ status: 204 })
        outcome.end("answered")
        response.writeHead(204, corsHeaders())
        response.end()
        return
      }
      if (request.method === "GET" && url === "/healthz") {
        answer(outcome, response, 200, {
          ok: true,
          pid: process.pid,
          startedAt,
          sessions: sessions.sessionCount(),
          contributionContract: CONTRIBUTION_CONTRACT_VERSION,
        })
        return
      }
      if (request.method === "GET" && url.startsWith("/state")) {
        const query = new URL(url, "http://localhost").searchParams
        if (query.has("contribution")) {
          handleContributionGetRequest(query, outcome, response, { sessions, withSessionContext, send, answer })
          return
        }
        const namespace = query.get("namespace") ?? ""
        if (query.get("scope") === "machine" && namespace) {
          return answer(outcome, response, 200, { ok: true, value: sessions.machineStateOf(namespace) })
        }
        const program = query.get("program") ?? ""
        const session = query.get("session") ?? ""
        if (!program || !session || !namespace) {
          refuse(
            outcome,
            response,
            400,
            "bad-request",
            "the state of a session needs the program, the session and the namespace.\n" +
              `The query was: program=${program || "<none>"}, session=${session || "<none>"}, namespace=${
                namespace || "<none>"
              }\n` +
              "The way out: read the state with program, session and namespace in the query.",
          )
          return
        }
        answer(outcome, response, 200, { ok: true, value: sessions.stateOf({ program, session }, namespace) })
        return
      }
      if (request.method === "GET" && url.startsWith("/moments")) {
        const query = new URL(url, "http://localhost").searchParams
        const program = query.get("program") ?? ""
        const after = Number(query.get("after") ?? "0")
        const parsedAfter = Number.isFinite(after) ? after : 0
        const follow =
          query.get("follow") === "true" || String(request.headers.accept ?? "").includes("text/event-stream")
        if (follow) {
          outcome.set({ status: 200 })
          outcome.end("answered")
          openMomentStream({ response, sessions, program, after: parsedAfter, activeStreams: momentStreams })
          return
        }
        answer(outcome, response, 200, sessions.momentsOf(program, parsedAfter))
        return
      }
      if (history) {
        // The routes of the history: the sessions of the service and their steps. They are
        // read-only and neutral, so that every view of the machine reads the same records.
        const live = new Set(sessions.liveSessions().map((session) => `${session.program}/${session.session}`))
        const answered = handleHistoryRoute(request, response, url, {
          history,
          live: (program, session) => live.has(`${program}/${session}`),
          claimedTaskOf: (program, session) =>
            claimedTaskFromContractState(sessions.stateOf({ program, session }, "contract")),
        })
        if (answered) {
          outcome.set({ status: 200 })
          outcome.end("answered")
          return
        }
      }
      if (request.method !== "POST") {
        refuse(
          outcome,
          response,
          404,
          "not-found",
          `no route for ${request.method} ${url}.\n` +
            "The way out: the routes of the service are POST /event, POST /handoff, POST /state, POST /identify, GET /state, GET /moments and GET /healthz.",
        )
        return
      }
      const raw = await readBody(request)
      let body: unknown
      try {
        body = JSON.parse(raw)
      } catch {
        refuse(
          outcome,
          response,
          400,
          "bad-request",
          "the body of the request is not JSON",
        )
        return
      }
      if (url === "/state") {
        if (isPlainObject(body) && "contribute" in body) {
          handleContributionPostRequest(body, outcome, response, { sessions, withSessionContext, send, answer })
          return
        }
        if (isMachinePublication(body)) {
          sessions.publishMachineState(body)
          return answer(outcome, response, 200, { ok: true })
        }
        if (!isPublication(body)) {
          refuse(
            outcome,
            response,
            400,
            "bad-request",
            "a publication needs the program, the session and the namespace.\n" +
              "The way out: send the program, the session and the namespace in the body of the request.",
          )
          return
        }
        sessions.publish(body)
        return withSessionContext(body.program, body.session, () => answer(outcome, response, 200, { ok: true }))
      }
      if (url === "/identify") {
        if (!isIdentificationRequest(body)) {
          refuse(
            outcome,
            response,
            400,
            "bad-request",
            "an identification needs the program, the session and the work.\n" +
              "The way out: send the program, the session and the workText in the body of the request.",
          )
          return
        }
        const identified = await withSessionContext(body.program, body.session, () => sessions.identify(body))
        withSessionContext(body.program, body.session, () => answer(outcome, response, 200, identified))
        return
      }
      refuse(
        outcome,
        response,
        404,
        "not-found",
        `no route for ${url}.\n` +
          "The way out: the routes of the service are POST /event, POST /state, POST /identify, GET /state, GET /moments and GET /healthz.",
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      outcome.set({ status: 400 })
      outcome.end("failed", {
        level: "ERROR",
        message: `ERROR: ${message}`,
        ...(error instanceof Error ? { err: error } : {}),
      })
      send(response, 400, { ok: false, error: { kind: "bad-request", message } })
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => resolve())
  })

  const address = server.address() as AddressInfo
  const url = `http://${options.host ?? "127.0.0.1"}:${address.port}`
  reportNote(`the service of the machine runs at ${url}`, SERVICE_STARTED, { url, port: address.port })
  if (options.announce !== false) {
    writeServiceAddress(
      { url, pid: process.pid, startedAt, contributionContract: CONTRIBUTION_CONTRACT_VERSION },
      env,
    )
  }

  let resolveClosed: () => void = () => {}
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve
  })

  return {
    url,
    port: address.port,
    sessions,
    closed,
    close: async () => {
      for (const stop of [...momentStreams]) stop()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      sessions.close()
      if (options.announce !== false) clearServiceAddress(env)
      reportNote("the service of the machine stops", SERVICE_STOPPED, { url })
      resolveClosed()
    },
  }
}
