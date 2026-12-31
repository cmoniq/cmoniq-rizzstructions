import type { Logger } from "@cmoniq/cmoniq-logging"
import { optionalLogger } from "../logging/logger.js"
import { traceHeaders } from "../logging/output.js"
import { callService, SLOW_SERVICE_CALL_MS } from "./http-call.js"
import type { IdentificationOutcome } from "./identification.js"
import type {
  ServiceAnswer,
  ServiceEventRequest,
  ServiceHandoffAnswer,
  ServiceHandoffReport,
  ServiceIdentificationRequest,
  ServiceMomentRecord,
  StatePublication,
} from "./protocol.js"
import {
  claimStartLock,
  liveServiceUrl,
  mayStartOnDemand,
  releaseStartLock,
  resolveCurrentCliPath,
  startServiceOnDemand,
} from "./start-service.js"
import { streamServiceMoments } from "./watch-moments.js"

/**
 * The client of the service: how a program reaches the service of the machine.
 *
 * The client never blocks the program it belongs to: a service that cannot be reached is an
 * error the client reports, and the program falls back to what it can decide on its own.
 */

/** How long a client waits for the service before it gives up. */
const DEFAULT_TIMEOUT_MS = 1500
/** Bounded fail-open timeout for `POST /handoff` confirmation (never retries, never blocks guards). */
export const HANDOFF_TIMEOUT_MS = 800

export {
  claimStartLock,
  liveServiceUrl,
  mayStartOnDemand,
  releaseStartLock,
  resolveCurrentCliPath,
  SLOW_SERVICE_CALL_MS,
  startServiceOnDemand,
}

/**
 * The headers of a call to the service.
 *
 * The trace of the caller travels in the `traceparent` and its keys in the `baggage`, so that
 * the lines of the service carry the trace of the program that asked.
 */
function serviceHeaders(options: ServiceClientOptions, contentType?: string): Record<string, string> {
  const logger = options.logger ?? optionalLogger()
  return {
    ...(contentType ? { "content-type": contentType } : {}),
    ...traceHeaders(logger, options.env ?? process.env),
  }
}

/** The options of the client. */
export interface ServiceClientOptions {
  /** The url of the service; the address file is read when the client names none. */
  readonly url?: string
  /** Whether the client may start the service when it is not there (the default). */
  readonly startOnDemand?: boolean
  /** The environment the state directory is taken from. */
  readonly env?: NodeJS.ProcessEnv
  /** How long the client waits for the service. */
  readonly timeoutMs?: number
  /** Threshold in milliseconds above which a successful call logs a slow-call warning. */
  readonly slowCallMs?: number
  /** When true, suppress client-side failure/slow logging (e.g. `logDir: null`). */
  readonly silent?: boolean
  /** The logger of the caller, whose trace travels with the request. */
  readonly logger?: Logger
}

/** Options for streaming live session moments via SSE (`GET /moments?follow=true`). */
export interface WatchServiceMomentsOptions extends ServiceClientOptions {
  /** Abort signal used to terminate the SSE stream cleanly on plugin teardown. */
  readonly signal?: AbortSignal
}

/** What one call of the service cost. */
export interface ServiceCall {
  /** The answer of the service, when the service answered. */
  readonly answer: ServiceAnswer | undefined
  /** How long the call took, in milliseconds. */
  readonly elapsedMs: number
}

/** Ask the service a question; returns undefined answer when the service cannot be reached. */
export async function askService(
  url: string,
  path: string,
  body: unknown,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  options: ServiceClientOptions = {},
): Promise<ServiceCall> {
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const answer = await callService(options.logger ?? optionalLogger(), "POST", `${url}${path}`, path, {
      headers: serviceHeaders(options, "application/json"),
      body: JSON.stringify(body),
      signal: controller.signal,
      env: options.env,
      slowCallMs: options.slowCallMs,
      silent: options.silent,
    })
    return { answer: answer as ServiceAnswer | undefined, elapsedMs: Date.now() - started }
  } finally {
    clearTimeout(timer)
  }
}

/** The address of the service a client talks to, starting it when it may. */
async function serviceUrl(options: ServiceClientOptions): Promise<string | undefined> {
  const env = options.env ?? process.env
  const named = options.url ?? liveServiceUrl(env)
  if (named) return named
  if (options.startOnDemand !== false && mayStartOnDemand(env)) {
    return await startServiceOnDemand(env, process.execPath, options.logger ?? optionalLogger())
  }
  return undefined
}

/** Ask the service about the moments of a session. */
export async function askServiceForMoments(
  request: ServiceEventRequest,
  options: ServiceClientOptions = {},
): Promise<ServiceCall> {
  const url = await serviceUrl(options)
  if (!url) return { answer: undefined, elapsedMs: 0 }
  return askService(url, "/event", request, options.timeoutMs ?? DEFAULT_TIMEOUT_MS, options)
}

/**
 * Report the last observable IDE handoff outcome to `POST /handoff` (`t-d4924c`).
 *
 * Strictly fail-open with a bounded timeout (`<= 800 ms`), zero retries, and never starts the
 * service on demand so hook teardown and guards are never blocked by telemetry.
 */
export async function reportServiceHandoff(
  report: ServiceHandoffReport,
  options: ServiceClientOptions = {},
): Promise<ServiceHandoffAnswer | undefined> {
  const url = await serviceUrl({ startOnDemand: false, ...options })
  if (!url) return undefined
  const timeoutMs = Math.min(options.timeoutMs ?? HANDOFF_TIMEOUT_MS, HANDOFF_TIMEOUT_MS)
  const { answer } = await askService(url, "/handoff", report, timeoutMs, {
    startOnDemand: false,
    ...options,
  })
  return answer && answer.ok && "applied" in answer ? answer : undefined
}

/** Ask the service which project handbook fits a piece of work. */
export async function askServiceForIdentification(
  request: ServiceIdentificationRequest,
  options: ServiceClientOptions = {},
): Promise<IdentificationOutcome | undefined> {
  const url = await serviceUrl(options)
  if (!url) return undefined
  const answer = await callService(options.logger ?? optionalLogger(), "POST", `${url}/identify`, "/identify", {
    headers: serviceHeaders(options, "application/json"),
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    env: options.env,
    slowCallMs: options.slowCallMs,
    silent: options.silent,
  })
  return answer as IdentificationOutcome | undefined
}

/** Publish the state of a session in the service. */
export async function publishServiceState(
  publication: StatePublication,
  options: ServiceClientOptions = {},
): Promise<boolean> {
  const url = await serviceUrl(options)
  if (!url) return false
  const { answer } = await askService(url, "/state", publication, options.timeoutMs ?? DEFAULT_TIMEOUT_MS, options)
  return answer?.ok === true
}

/** Read the state a program published for a session. */
export async function fetchServiceState(
  program: string,
  session: string,
  namespace: string,
  options: ServiceClientOptions = {},
): Promise<unknown | undefined> {
  const url = await serviceUrl(options)
  if (!url) return undefined
  const query = `program=${encodeURIComponent(program)}&session=${encodeURIComponent(session)}&namespace=${encodeURIComponent(namespace)}`
  const body = (await callService(options.logger ?? optionalLogger(), "GET", `${url}/state?${query}`, "/state", {
    headers: { accept: "application/json", ...serviceHeaders(options) },
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    env: options.env,
    slowCallMs: options.slowCallMs,
    silent: options.silent,
  })) as { value?: unknown } | undefined
  return body?.value
}

/** Read the moments a program has not seen yet. */
export async function fetchServiceMoments(
  program: string,
  after = 0,
  options: ServiceClientOptions = {},
): Promise<{ readonly moments: readonly ServiceMomentRecord[]; readonly cursor: number } | undefined> {
  const url = await serviceUrl(options)
  if (!url) return undefined
  const query = `program=${encodeURIComponent(program)}&after=${encodeURIComponent(String(after))}`
  const body = await callService(options.logger ?? optionalLogger(), "GET", `${url}/moments?${query}`, "/moments", {
    headers: { accept: "application/json", ...serviceHeaders(options) },
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    env: options.env,
    slowCallMs: options.slowCallMs,
    silent: options.silent,
  })
  return body as { moments: ServiceMomentRecord[]; cursor: number } | undefined
}

/** Stream moments for a program over Server-Sent Events (`GET /moments?follow=true`). */
export async function watchServiceMoments(
  program: string,
  after: number,
  onMoment: (moment: ServiceMomentRecord, cursor: number) => void | Promise<void>,
  options: WatchServiceMomentsOptions = {},
): Promise<number> {
  const url = await serviceUrl({ startOnDemand: false, ...options })
  if (!url) return after
  return streamServiceMoments({
    url,
    program,
    after,
    headers: serviceHeaders(options),
    ...(options.signal ? { signal: options.signal } : {}),
    onMoment,
  })
}
