import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { SessionContributionLedgerEntry, StoredContribution } from "../contributions/contribution-types.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { RuleSessionLedger } from "../core/ledger.js"
import { ARCHIVE_AFTER_DAYS, MS_PER_DAY } from "./history-archive.js"
import { mtimeOf } from "./history-file.js"
import type { SessionPendingState } from "./handoff-protocol.js"
import {
  parseKeptSession,
  SESSION_MEMORY_SCHEMA,
  type KeptSessionV3,
} from "./session-memory-migration.js"

/** The scopes of a session. The programs publish every other state again, or the service keeps it elsewhere. */
const SCOPE_NAMESPACE = "target"

/** How long a session is remembered: one without an event for this long is idle, as its history is. */
const KEEP_MS = ARCHIVE_AFTER_DAYS * MS_PER_DAY

/** The file holds the last prompt and the files of a session, so nobody else on the machine reads it. */
const FILE_MODE = 0o600

/**
 * What the service knows about its sessions, in one file per session that outlives the service.
 *
 * Persists unified-ledger snapshots (schema v3 — single authority for rule and skill ledgers plus
 * `pendingCompaction`) and transparently migrates legacy schema v2 files without ever treating
 * legacy records as proof of actual emission.
 */
export class SessionMemory {
  /** Recently touched file paths per session, preventing path-matched domains from flapping on non-path steps. */
  readonly recentPaths = new Map<string, string[]>()
  /** The instructions already reported as missing in a session — one report is enough. */
  readonly reported = new Map<string, Set<string>>()
  /** The usage manuals that the tool calls of every session selected. */
  readonly calledManuals = new Map<string, Set<string>>()
  /** Last confirmed generic advice target delivered in a session — persisted across restarts. */
  readonly advisedTargets = new Map<string, string>()
  /** Waiting rattorney task IDs already surfaced as wake-up nudges in each session (`SRQ-RIZ-084`). */
  readonly nudgedWakeUps = new Map<string, Set<string>>()
  /** Prompt failures (`failureKey(id, reason)`) already written to the session history — once per session. */
  readonly recordedFailures = new Map<string, Set<string>>()
  /** Monotonic per-session epoch persisted across restarts to reject stale handoff reports (`t-d4924c`). */
  readonly sessionEpochs = new Map<string, number>()
  /** Authoritative per-session pending queue persisted across restarts (`t-d4924c`). */
  readonly pendingQueues = new Map<string, SessionPendingState>()
  /** Persisted per-session generic contribution delivery, allowance, and settlement ledgers (`SRQ-RIZ-109`). */
  readonly contributions = new Map<string, Map<string, SessionContributionLedgerEntry>>()
  /** Persisted per-session stored generic contributions surviving service restarts (`SRQ-RIZ-109`). */
  readonly storedContributions = new Map<string, Map<string, StoredContribution>>()

  constructor(
    /** The directory of the files; without one the sessions are remembered as long as the service lives. */
    private readonly dir: string | undefined,
    private readonly now: () => number = Date.now,
  ) {
    if (dir !== undefined) this.removeIdleFiles(dir)
  }

  /** Whether an earlier run of the service left a memory of the session. */
  holds(key: string): boolean {
    return this.read(key) !== undefined
  }

  /** Let a session go on where the last run of the service left it. */
  recall(engine: RizzstructionsEngine, key: string): void {
    const kept = this.read(key)
    if (kept === undefined) return
    const runtime =
      kept.awaitsCompaction && !kept.runtime.pendingCompaction
        ? { ...kept.runtime, pendingCompaction: true }
        : kept.runtime
    engine.importSessions([runtime])
    this.calledManuals.set(key, new Set(kept.calledManuals))
    this.recentPaths.set(key, [...kept.recentPaths])
    this.reported.set(key, new Set(kept.reported))
    if (kept.advisedTarget !== undefined) this.advisedTargets.set(key, kept.advisedTarget)
    if (Array.isArray(kept.nudgedWakeUps) && kept.nudgedWakeUps.length > 0) {
      this.nudgedWakeUps.set(key, new Set(kept.nudgedWakeUps))
    }
    if (Array.isArray(kept.recordedFailures) && kept.recordedFailures.length > 0) {
      this.recordedFailures.set(key, new Set(kept.recordedFailures))
    }
    if (typeof kept.sessionEpoch === "number" && Number.isInteger(kept.sessionEpoch) && kept.sessionEpoch >= 1) {
      this.sessionEpochs.set(key, kept.sessionEpoch)
    }
    if (kept.pendingQueue) {
      this.pendingQueues.set(key, kept.pendingQueue)
    }
    if (kept.contributions && typeof kept.contributions === "object") {
      const entries = new Map<string, SessionContributionLedgerEntry>()
      for (const [canonicalId, ledger] of Object.entries(kept.contributions)) {
        if (ledger && typeof ledger === "object") entries.set(canonicalId, ledger)
      }
      if (entries.size > 0) this.contributions.set(key, entries)
    }
    if (kept.storedContributions && typeof kept.storedContributions === "object") {
      const stored = new Map<string, StoredContribution>()
      for (const [canonicalId, item] of Object.entries(kept.storedContributions)) {
        if (item && typeof item === "object") stored.set(canonicalId, item)
      }
      if (stored.size > 0) this.storedContributions.set(key, stored)
    }
  }

  /** Write down what the service knows about a session now. */
  keep(engine: RizzstructionsEngine, key: string): void {
    const runtime = engine.exportSessions().find((entry) => entry.sessionID === key)
    if (this.dir === undefined || runtime === undefined) return
    const awaitsCompaction = runtime.pendingCompaction === true
    const sessionEpoch = this.sessionEpochs.get(key)
    const pendingQueue = this.pendingQueues.get(key)
    const hasPending =
      pendingQueue !== undefined &&
      (pendingQueue.prompts.length > 0 || pendingQueue.withdrawals.length > 0 || pendingQueue.missing.length > 0)
    const kept: KeptSessionV3 = {
      schema: SESSION_MEMORY_SCHEMA,
      savedAt: this.now(),
      runtime: {
        ...runtime,
        state: runtime.state.filter(([namespace]) => namespace === SCOPE_NAMESPACE),
        rules: runtime.rules.filter(([, ledger]) => hasHistory(ledger)),
      },
      calledManuals: [...(this.calledManuals.get(key) ?? [])],
      recentPaths: this.recentPaths.get(key) ?? [],
      reported: [...(this.reported.get(key) ?? [])],
      ...(this.advisedTargets.get(key) !== undefined ? { advisedTarget: this.advisedTargets.get(key) } : {}),
      ...(this.nudgedWakeUps.get(key)?.size ? { nudgedWakeUps: [...this.nudgedWakeUps.get(key)!] } : {}),
      ...(this.recordedFailures.get(key)?.size ? { recordedFailures: [...this.recordedFailures.get(key)!] } : {}),
      awaitsCompaction,
      ...(sessionEpoch !== undefined ? { sessionEpoch } : {}),
      ...(hasPending ? { pendingQueue } : {}),
      ...(this.contributions.get(key)?.size
        ? { contributions: Object.fromEntries(this.contributions.get(key)!.entries()) }
        : {}),
      ...(this.storedContributions.get(key)?.size
        ? { storedContributions: Object.fromEntries(this.storedContributions.get(key)!.entries()) }
        : {}),
    }
    try {
      mkdirSync(this.dir, { recursive: true })
      const file = fileOf(this.dir, key)
      const temporary = `${file}.${process.pid}.tmp`
      writeFileSync(temporary, JSON.stringify(kept), { encoding: "utf8", mode: FILE_MODE })
      renameSync(temporary, file)
    } catch {
      // The service goes on with what it holds: only a restart would miss it.
    }
  }

  /** A deleted session is not remembered any more; frees only `key` with zero cross-session leakage. */
  forget(key: string): void {
    const notes = [
      this.recentPaths,
      this.reported,
      this.calledManuals,
      this.advisedTargets,
      this.nudgedWakeUps,
      this.recordedFailures,
      this.sessionEpochs,
      this.pendingQueues,
      this.contributions,
      this.storedContributions,
    ]
    for (const note of notes) note.delete(key)
    if (this.dir !== undefined) removeFile(fileOf(this.dir, key))
  }

  /** What the file of a session holds. Accepts schema v2 (migrating to v3) and schema v3. */
  private read(key: string): KeptSessionV3 | undefined {
    if (this.dir === undefined) return undefined
    try {
      return parseKeptSession(readFileSync(fileOf(this.dir, key), "utf8"), key, this.now(), KEEP_MS)
    } catch {
      return undefined
    }
  }

  /** The files of idle sessions leave when the service starts, so that the directory does not grow for ever. */
  private removeIdleFiles(dir: string): void {
    for (const file of filesIn(dir)) {
      const touchedAt = mtimeOf(file)
      if (touchedAt !== undefined && this.now() - touchedAt > KEEP_MS) removeFile(file)
    }
  }
}

function fileOf(dir: string, key: string): string {
  return join(dir, `${key.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`)
}

function removeFile(file: string): void {
  try {
    rmSync(file, { force: true })
  } catch {
    // What cannot be removed stays: the service works without it, and an idle file is not recalled.
  }
}

/** The files of a directory. It does not exist before the first session is kept. */
function filesIn(dir: string): string[] {
  try {
    return readdirSync(dir).map((name) => join(dir, name))
  } catch {
    return []
  }
}

/** Whether an instruction left something to remember: it spoke, belongs to the session, awaits compaction recovery, or expired. */
function hasHistory(ledger: RuleSessionLedger): boolean {
  return (
    ledger.fires > 0 ||
    ledger.active ||
    ledger.expired ||
    ledger.isLostByCompaction ||
    ledger.knownText !== undefined
  )
}
