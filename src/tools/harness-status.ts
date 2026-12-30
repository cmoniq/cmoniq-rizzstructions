/**
 * The state of a session, in the file the badge of the host reads.
 *
 * The harness of OpenCode publishes what a session holds in one file per session, and the
 * badge of the host reads that file. A tool that the registry of the tools of the machine
 * loads gets no options - the registry names a factory, not a configuration - so the tool
 * writes the state itself, in the same file and in the same format. The badge keeps showing
 * the state of the session without the harness in between.
 *
 * The file is the one of the harness: the same path, the same fields and the same way of
 * writing it - a temporary file that is moved onto the target, so that a reader never sees
 * half a file. Two owners may write into it: every writer merges its part into what is
 * there, so that the parts of the others stay.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join } from "node:path"

const MS_PER_DAY = 24 * 60 * 60 * 1000
/** Days to retain idle OpenCode harness status files before pruning. */
const HARNESS_STATUS_KEEP_DAYS = 7
/** Minimum interval between directory sweeps of `~/.local/state/opencode/harness/`. */
const HARNESS_STATUS_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000
const CLEANUP_MARKER = ".last_cleanup"

/** The project handbook of a session, as the badge of the host shows it. */
export type SessionTarget = {
  /** The id of the project handbook: "general", "board", "portal" or "harness". */
  id?: string
  /** Every project handbook of the session. */
  handbooks?: readonly string[]
  /** Whether the project handbook of the session was decided from the work. */
  derived?: boolean
  /** The last prompt of the session. */
  lastPrompt?: string
  /** The paths the session touched lately. */
  recentPaths?: readonly string[]
  /** The skills the project handbook registers for the session. */
  skills?: readonly string[]
  /** The usage manuals beside the project handbook that is worked on. */
  useTargets?: readonly { id: string; name?: string }[]
  /** The domains that are worn beside the project handbook. */
  domains?: readonly { id: string; source?: string }[]
}

/** What a plugin injected into a session. */
export type SessionInjection = {
  /** The plugin that injected it. */
  source: string
  /** The id of the injected text. */
  id: string
  /** The detail the name carries, when it carries one. */
  detail?: string
  /** The label the injector gave the text. */
  label?: string
  /** The text itself. */
  text: string
  /** When it was injected, in epoch milliseconds. */
  at: number
}

/** What a watcher of the host concluded the last time it looked. */
export type SessionWatcher = {
  /** The id of the watcher. */
  id: string
  /** When it looked, in epoch milliseconds. */
  at: number
  /** The verdict of the look: "watched" or "suggested". */
  verdict: string
  /** The conclusion of the look. */
  reason: string
  /** The project handbook the work looks like. */
  target?: string
}

/** One look of a watcher. */
export type SessionWatcherLook = {
  /** When it happened, in epoch milliseconds. */
  at: number
  /** The verdict of the look. */
  verdict: string
  /** The conclusion of the look. */
  reason: string
  /** The project handbook the work looks like. */
  target?: string
}

/** The state of the service of the machine, as the client of it sees it. */
export type SessionService = {
  /** Whether the service answered. */
  state: "reachable" | "unreachable"
  /** How long the call waited for the service, in milliseconds. */
  waitMs: number
  /** The reasons of the instructions that did not reach the agent. */
  missing: readonly string[]
}

/** The state of a session, as the badge of the host reads it. */
export interface SessionStatus {
  /** The project handbook that is loaded, when it is known. */
  readonly target?: SessionTarget
  /** The prompts the host injected into the session. */
  readonly prompts: readonly unknown[]
  /** What each plugin last injected into the session. */
  readonly injections?: Record<string, SessionInjection>
  /** What the watchers of the host saw, when they saw it. */
  readonly watchers?: Record<string, SessionWatcher>
  /** The history of the reasons of the watchers: the last looks, the newest first. */
  readonly history?: Record<string, SessionWatcherLook[]>
  /** The state of the service of the machine, when the client talked to it. */
  readonly service?: SessionService
  /** When the status was last written. */
  readonly updated: number
  /** The keys another owner of the file holds; a tool keeps them as they are. */
  readonly [key: string]: unknown
}

/**
 * The directory the status files live in.
 *
 * The path is the one of the harness: the badge reads the file of the host, so the tool that
 * writes it writes it where the badge looks for it.
 */
export function statusDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_STATE_HOME?.trim() || join(homedir(), ".local", "state")
  return join(base, "opencode", "harness")
}

/** The path of the status file of a session. */
export function statusPath(sessionID: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(statusDir(env), `${sessionID}.json`)
}

/**
 * Read the status of a session.
 *
 * A missing or broken file is an empty status: the badge shows what it knows, and a status
 * file never fails over the session that reads it.
 */
export function readStatus(sessionID: string, env: NodeJS.ProcessEnv = process.env): SessionStatus {
  try {
    const raw = readFileSync(statusPath(sessionID, env), "utf8")
    const parsed = JSON.parse(raw) as Partial<SessionStatus>
    return {
      ...parsed,
      prompts: Array.isArray(parsed.prompts) ? parsed.prompts : [],
      updated: typeof parsed.updated === "number" ? parsed.updated : 0,
    }
  } catch {
    return { prompts: [], updated: 0 }
  }
}

/**
 * Publish the parts of the status a tool owns.
 *
 * The file is merged, so two owners may own two halves of it without either knowing about
 * the other. A failure to publish is a convenience that is lost, never a session that stops.
 */
function pruneStaleStatuses(dir: string, excludeName: string, nowMs: number = Date.now()): void {
  const marker = join(dir, CLEANUP_MARKER)
  try {
    const last = Number.parseInt(readFileSync(marker, "utf8").trim(), 10)
    if (Number.isFinite(last) && nowMs - last < HARNESS_STATUS_PRUNE_INTERVAL_MS) return
  } catch {
    // Missing or unreadable marker: proceed with sweep.
  }
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  const cutoff = nowMs - HARNESS_STATUS_KEEP_DAYS * MS_PER_DAY
  for (const name of names) {
    if (name === excludeName || name === CLEANUP_MARKER) continue
    if (!name.endsWith(".json") && !name.endsWith(".tmp")) continue
    const target = join(dir, name)
    try {
      if (statSync(target).mtimeMs < cutoff) rmSync(target, { force: true })
    } catch {
      // Concurrent deletion is benign.
    }
  }
  try {
    writeFileSync(marker, `${nowMs}\n`, "utf8")
  } catch {
    // Non-fatal: throttling marker is best-effort.
  }
}

export function publishStatus(
  sessionID: string,
  patch: Record<string, unknown>,
  env: NodeJS.ProcessEnv = process.env,
): void {
  try {
    const current = readStatus(sessionID, env)
    const next: SessionStatus = { ...current, ...patch, updated: Date.now() }
    const dir = statusDir(env)
    mkdirSync(dir, { recursive: true })
    // Written to a temporary name and renamed, so a reader never sees half a file.
    const target = statusPath(sessionID, env)
    const temporary = `${target}.${process.pid}.tmp`
    writeFileSync(temporary, JSON.stringify(next, null, 2), "utf8")
    renameSync(temporary, target)
    pruneStaleStatuses(dir, basename(target))
  } catch {
    // The status is a convenience. A failure to publish it must not break the tool that
    // publishes it.
  }
}

/**
 * Record what a tool injected into a session.
 *
 * The text of an injection is not visible to the host - it is part of the request the server
 * builds - so the tool that injects says what it injected, and the sidebar reads it.
 */
export function publishInjection(
  sessionID: string,
  source: string,
  id: string,
  text: string,
  detail?: string,
  label?: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const current = readStatus(sessionID, env)
  publishStatus(
    sessionID,
    {
      injections: {
        ...(current.injections ?? {}),
        [id]: { source, id, detail, ...(label ? { label } : {}), text, at: Date.now() },
      },
    },
    env,
  )
}
