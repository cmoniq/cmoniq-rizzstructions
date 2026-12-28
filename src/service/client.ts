import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Logger } from "@cmoniq/cmoniq-logging"
import { TOOL_NAME } from "../lifecycle/tools-registration.js"
import { getLogger } from "../logging/logger.js"
import { traceHeaders } from "../logging/output.js"
import { addressIsAlive, readServiceAddress, serviceStartLockPath } from "./address.js"
import { readSupervisorCommand } from "./cmoniq-tools.js"
import { callService } from "./http-call.js"
import { resolveNodeInterpreter } from "./chain-report.js"
import type { IdentificationOutcome } from "./identification.js"
import type {
  ServiceAnswer,
  ServiceEventRequest,
  ServiceIdentificationRequest,
  ServiceMomentRecord,
  StatePublication,
} from "./protocol.js"

/**
 * The client of the service: how a program reaches the service of the machine.
 *
 * The client never blocks the program it belongs to: a service that cannot be reached is an
 * error the client reports, and the program falls back to what it can decide on its own.
 */

/** How long a client waits for the service before it gives up. */
const DEFAULT_TIMEOUT_MS = 1500

/** How long a client waits for a service that is starting. */
const START_TIMEOUT_MS = 5000

/**
 * The headers of a call to the service.
 *
 * The trace of the caller travels in the `traceparent` and its keys in the `baggage`, so that
 * the lines of the service carry the trace of the program that asked.
 */
function serviceHeaders(options: ServiceClientOptions, contentType?: string): Record<string, string> {
  const logger = options.logger ?? getLogger()
  return {
    ...(contentType ? { "content-type": contentType } : {}),
    ...traceHeaders(logger, options.env ?? process.env),
  }
}

/**
 * The keys and the archive of a run, for the child that inherits them.
 *
 * Only the keys and the archive travel: the environment of the child stays the environment
 * the caller gave it.
 */
function inheritedEnv(logger: Logger): NodeJS.ProcessEnv {
  const inherited: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(logger.childEnv())) {
    if (name.startsWith("cmon_") || name.startsWith("CLOG_")) inherited[name] = value
  }
  return inherited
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
  /**
   * The logger of the caller.
   *
   * Its trace travels with the request, so that the lines of the service carry the trace of
   * the program that asked.
   */
  readonly logger?: Logger
}

/**
 * What one call of the service cost.
 *
 * The time of the call is measured, because a program that waits for the service before it
 * speaks to the model has to know how long it waited.
 */
export interface ServiceCall {
  /** The answer of the service, when the service answered. */
  readonly answer: ServiceAnswer | undefined
  /** How long the call took, in milliseconds. */
  readonly elapsedMs: number
}

/**
 * Ask the service a question.
 *
 * Nothing when the service cannot be reached: the failure is where it happens, in the client
 * that asked, and the caller decides what to do without it.
 */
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
    const answer = await callService(options.logger ?? getLogger(), "POST", `${url}${path}`, path, {
      headers: serviceHeaders(options, "application/json"),
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    return { answer: answer as ServiceAnswer | undefined, elapsedMs: Date.now() - started }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The address of the service of this machine, when it is alive.
 *
 * The environment can name the service directly (`RIZZSTRUCTIONS_SERVICE_URL`): a machine that
 * runs the service somewhere else — a container, a socket of the host — needs no address file.
 */
export function liveServiceUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env.RIZZSTRUCTIONS_SERVICE_URL?.trim()
  if (named) return named
  const address = readServiceAddress(env)
  if (!address) return undefined
  return addressIsAlive(address) ? address.url : undefined
}

const PUBLISHED_BUILD_PATTERN = /^[a-f0-9]{12}$/

/**
 * Resolve the CLI entrypoint to spawn for `rizzstructions serve`.
 *
 * When a long-running host imported `dist/build-<old>/src/service/client.js`, reading
 * `dist/current` first ensures auto-start launches the active build instead of a stale or
 * pruned snapshot. Falls back to the caller's own sibling `../cli.js`.
 */
export function resolveCurrentCliPath(moduleUrl: string = import.meta.url): string {
  const ownCli = fileURLToPath(new URL("../cli.js", moduleUrl))
  const distDir = dirname(dirname(dirname(ownCli)))
  try {
    const currentId = readFileSync(join(distDir, "current"), "utf8").trim()
    if (PUBLISHED_BUILD_PATTERN.test(currentId)) {
      const currentCli = join(distDir, `build-${currentId}`, "src", "cli.js")
      if (existsSync(currentCli)) return currentCli
    }
  } catch {
    // Not running from a published build directory; fall back to the caller's own CLI.
  }
  if (!existsSync(ownCli)) {
    const plainCli = join(distDir, "src", "cli.js")
    if (existsSync(plainCli)) return plainCli
  }
  return ownCli
}

/**
 * Whether a client may start the service of the machine when it is not there.
 *
 * The environment can forbid it (`RIZZSTRUCTIONS_SERVICE_AUTOSTART=0`): a test that asks the
 * service wants no daemon behind it. A supervisor needs no such switch: the tools registry
 * names it, and the start goes through it.
 */
export function mayStartOnDemand(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RIZZSTRUCTIONS_SERVICE_AUTOSTART?.trim() !== "0"
}

/**
 * Start the service of the machine, when it is not running.
 *
 * The service owner of the tools registry starts it: the supervisor when the registry names one,
 * else the client itself. A service the client starts is its child and outlives it: the machine
 * has one service for every program, and the next program finds it through the address file.
 *
 * Only one client starts it: the lock file names the client that took the turn, and the others
 * wait for the address. A machine whose programs ask at the same moment would otherwise run a
 * service per ask.
 */
export async function startServiceOnDemand(
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath,
  logger: Logger = getLogger(),
): Promise<string | undefined> {
  const running = liveServiceUrl(env)
  if (running) return running
  const lock = serviceStartLockPath(env)
  const owns = claimStartLock(lock)
  let startFailed = false
  if (owns) {
    const supervisor = readSupervisorCommand(TOOL_NAME, "start", env)
    const interpreter = supervisor ? undefined : resolveNodeInterpreter(env, execPath)
    const [command, ...args] = supervisor ?? (interpreter ? [interpreter, resolveCurrentCliPath(), "serve"] : [])
    if (!command) {
      releaseStartLock(lock)
      return undefined
    }
    try {
      // Pin the detached daemon to tmpdir() so it never holds a session worktree's cwd open.
      const child = spawn(command, args, {
        cwd: tmpdir(),
        detached: true,
        stdio: "ignore",
        env: { ...env, ...inheritedEnv(logger) },
      })
      child.once("error", () => {
        startFailed = true
      })
      // A supervisor command ends as soon as the service runs; the service itself never should.
      child.once("exit", (code) => {
        if (!supervisor || code !== 0) startFailed = true
      })
      child.unref()
    } catch {
      releaseStartLock(lock)
      return undefined
    }
  }
  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    const url = liveServiceUrl(env)
    if (url) {
      if (owns) releaseStartLock(lock)
      return url
    }
    if (owns && startFailed) {
      releaseStartLock(lock)
      return undefined
    }
  }
  if (owns) releaseStartLock(lock)
  return undefined
}

/**
 * Take the turn to start the service.
 *
 * The lock is a file that only one client can create: the clients that lose the turn wait for
 * the address of the service instead of starting one of their own. A lock that a client left
 * behind is taken over when it is older than the time a service needs to start.
 */
export function claimStartLock(lock: string): boolean {
  mkdirSync(dirname(lock), { recursive: true })
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx" })
      return true
    } catch {
      const stat = statSync(lock, { throwIfNoEntry: false })
      if (!stat || Date.now() - stat.mtimeMs <= START_TIMEOUT_MS) return false
      rmSync(lock, { force: true })
    }
  }
  return false
}

/** Give the turn back: the client that holds it is the one that removes the lock. */
export function releaseStartLock(lock: string): void {
  try {
    if (readFileSync(lock, "utf8").trim() !== String(process.pid)) return
  } catch {
    return
  }
  rmSync(lock, { force: true })
}

/**
 * The address of the service a client talks to, starting it when it may.
 *
 * The client of a program asks the service of the machine; a program that may not start it
 * (a test) names the address itself.
 */
async function serviceUrl(options: ServiceClientOptions): Promise<string | undefined> {
  const env = options.env ?? process.env
  const named = options.url ?? liveServiceUrl(env)
  if (named) return named
  if (options.startOnDemand !== false && mayStartOnDemand(env)) {
    return await startServiceOnDemand(env, process.execPath, options.logger ?? getLogger())
  }
  return undefined
}

/**
 * Ask the service about the moments of a session.
 *
 * Nothing when the service cannot be reached — the caller falls back to the deterministic
 * evaluation and tells the agent and the developer that the instructions of the state are
 * missing.
 */
export async function askServiceForMoments(
  request: ServiceEventRequest,
  options: ServiceClientOptions = {},
): Promise<ServiceCall> {
  const url = await serviceUrl(options)
  if (!url) return { answer: undefined, elapsedMs: 0 }
  return askService(url, "/event", request, options.timeoutMs ?? DEFAULT_TIMEOUT_MS, options)
}

/**
 * Ask the service which project handbook fits a piece of work.
 *
 * Nothing when the service cannot be reached: the program falls back to the signals it can
 * decide on its own, and the agent and the developer hear that the service was missing.
 */
export async function askServiceForIdentification(
  request: ServiceIdentificationRequest,
  options: ServiceClientOptions = {},
): Promise<IdentificationOutcome | undefined> {
  const url = await serviceUrl(options)
  if (!url) return undefined
  const answer = await callService(options.logger ?? getLogger(), "POST", `${url}/identify`, "/identify", {
    headers: serviceHeaders(options, "application/json"),
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  })
  return answer as IdentificationOutcome | undefined
}

/**
 * Publish the state of a session in the service.
 *
 * Nothing when the service cannot be reached: the publisher that cannot publish its state says
 * so in the state it publishes next.
 */
export async function publishServiceState(
  publication: StatePublication,
  options: ServiceClientOptions = {},
): Promise<boolean> {
  const url = await serviceUrl(options)
  if (!url) return false
  const { answer } = await askService(url, "/state", publication, options.timeoutMs ?? DEFAULT_TIMEOUT_MS, options)
  return answer?.ok === true
}

/**
 * Read the state a program published for a session.
 *
 * Nothing when the service cannot be reached: the program that cannot read the state does not
 * have it either, and it says so.
 */
export async function fetchServiceState(
  program: string,
  session: string,
  namespace: string,
  options: ServiceClientOptions = {},
): Promise<unknown | undefined> {
  const url = await serviceUrl(options)
  if (!url) return undefined
  const query = `program=${encodeURIComponent(program)}&session=${encodeURIComponent(session)}&namespace=${encodeURIComponent(namespace)}`
  const body = (await callService(options.logger ?? getLogger(), "GET", `${url}/state?${query}`, "/state", {
    headers: { accept: "application/json", ...serviceHeaders(options) },
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  })) as { value?: unknown } | undefined
  return body?.value
}

/**
 * Read the moments a program has not seen yet.
 *
 * The caller keeps the cursor it received and asks for what came after it: a moment is read
 * once, and a program that asks again reads nothing.
 */
export async function fetchServiceMoments(
  program: string,
  after = 0,
  options: ServiceClientOptions = {},
): Promise<{ readonly moments: readonly ServiceMomentRecord[]; readonly cursor: number } | undefined> {
  const url = await serviceUrl(options)
  if (!url) return undefined
  const query = `program=${encodeURIComponent(program)}&after=${encodeURIComponent(String(after))}`
  const body = await callService(options.logger ?? getLogger(), "GET", `${url}/moments?${query}`, "/moments", {
    headers: { accept: "application/json", ...serviceHeaders(options) },
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  })
  return body as { moments: ServiceMomentRecord[]; cursor: number } | undefined
}
