import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RizzstructionsEngine } from "../core/engine.js"
import { namedIds, type FocusState } from "../core/focus.js"
import type { RuleSessionLedger } from "../core/ledger.js"
import type { SessionRuntimeSnapshot } from "../core/session-store.js"
import type { HeldSkills } from "../skills/held-skills.js"
import { ARCHIVE_AFTER_DAYS, MS_PER_DAY } from "./history-archive.js"
import { mtimeOf } from "./history-file.js"

/** What the file of one session holds. */
interface KeptSession {
  readonly schema: number
  readonly savedAt: number
  /** The counters of the session, its scopes and the ledgers of the instructions that spoke. */
  readonly runtime: SessionRuntimeSnapshot
  /** What the context holds of the skills: the digest of the full form of each one. */
  readonly heldSkills: readonly (readonly [string, string])[]
  readonly joinedSkills: readonly string[]
  readonly idleSkills?: readonly string[]
  readonly calledManuals: readonly string[]
  readonly recentPaths: readonly string[]
  readonly reported: readonly string[]
  readonly advisedTarget?: string
  readonly nudgedWakeUps?: readonly string[]
  readonly recordedFailures?: readonly string[]
  readonly awaitsCompaction: boolean
}

/** The shape of the file. A build that changes the shape raises the number, and no build reads another shape. */
const SCHEMA = 2

/** The scopes of a session. The programs publish every other state again, or the service keeps it elsewhere. */
const SCOPE_NAMESPACE = "target"

/** How long a session is remembered: one without an event for this long is idle, as its history is. */
const KEEP_MS = ARCHIVE_AFTER_DAYS * MS_PER_DAY

/** The file holds the last prompt and the files of a session, so nobody else on the machine reads it. */
const FILE_MODE = 0o600

/**
 * What the service knows about its sessions, in one file per session that outlives the service.
 *
 * A restart of the service changes nothing in the context of a session: the texts that arrived
 * still stand there. Without the files the service would take every context for an empty one and
 * say everything again.
 */
export class SessionMemory {
  /** Recently touched file paths per session, preventing path-matched domains from flapping on non-path steps. */
  readonly recentPaths = new Map<string, string[]>()
  /** Sessions whose compaction happened on an observeOnly event and awaits flush on the next speakable event. */
  readonly pendingCompaction = new Set<string>()
  /** The instructions already reported as missing in a session — one report is enough. */
  readonly reported = new Map<string, Set<string>>()
  /** What the context of every session holds of its skills. */
  readonly heldSkills = new Map<string, HeldSkills>()
  /** The skills of the general layer that joined a session by their trigger. */
  readonly joinedSkills = new Map<string, Set<string>>()
  /** The joined skills that no trigger called for since the last compaction of their session. */
  readonly idleSkills = new Map<string, Set<string>>()
  /** The usage manuals that the tool calls of every session selected. */
  readonly calledManuals = new Map<string, Set<string>>()
  /** The recommendation of quotapus that a session heard last — it hears each one once. */
  readonly advisedTargets = new Map<string, string>()
  /** Waiting rattorney task IDs already surfaced as wake-up nudges in each session (`SRQ-RIZ-084`). */
  readonly nudgedWakeUps = new Map<string, Set<string>>()
  /** Prompt failures (`failureKey(id, reason)`) already written to the session history — once per session. */
  readonly recordedFailures = new Map<string, Set<string>>()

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
    engine.importSessions([kept.runtime])
    this.heldSkills.set(key, new Map(kept.heldSkills))
    this.joinedSkills.set(key, new Set(kept.joinedSkills))
    this.idleSkills.set(key, new Set(kept.idleSkills ?? []))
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
    if (kept.awaitsCompaction) this.pendingCompaction.add(key)
  }

  /** Write down what the service knows about a session now. */
  keep(engine: RizzstructionsEngine, key: string): void {
    const runtime = engine.exportSessions().find((entry) => entry.sessionID === key)
    if (this.dir === undefined || runtime === undefined) return
    const kept: KeptSession = {
      schema: SCHEMA,
      savedAt: this.now(),
      runtime: {
        ...runtime,
        state: runtime.state.filter(([namespace]) => namespace === SCOPE_NAMESPACE),
        rules: runtime.rules.filter(([, ledger]) => hasHistory(ledger)),
      },
      heldSkills: [...(this.heldSkills.get(key) ?? [])],
      joinedSkills: [...(this.joinedSkills.get(key) ?? [])],
      idleSkills: [...(this.idleSkills.get(key) ?? [])],
      calledManuals: [...(this.calledManuals.get(key) ?? [])],
      recentPaths: this.recentPaths.get(key) ?? [],
      reported: [...(this.reported.get(key) ?? [])],
      advisedTarget: this.advisedTargets.get(key),
      ...(this.nudgedWakeUps.get(key)?.size ? { nudgedWakeUps: [...this.nudgedWakeUps.get(key)!] } : {}),
      ...(this.recordedFailures.get(key)?.size ? { recordedFailures: [...this.recordedFailures.get(key)!] } : {}),
      awaitsCompaction: this.pendingCompaction.has(key),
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

  /** The skills that a trigger brought into a session, and which of them are idle; a step changes both sets. */
  waitingSkillsOf(key: string): { readonly joined: Set<string>; readonly idle: Set<string> } {
    const joined = this.joinedSkills.get(key) ?? new Set<string>()
    const idle = this.idleSkills.get(key) ?? new Set<string>()
    this.joinedSkills.set(key, joined)
    this.idleSkills.set(key, idle)
    return { joined, idle }
  }

  /**
   * Take the skills out of a session that the work has not needed since the last compaction, unless
   * the focus names them (SRQ-RIZ-103). The compaction dropped their texts, so nothing is announced.
   */
  removeIdleSkills(key: string, focus: FocusState | undefined): void {
    const { joined, idle } = this.waitingSkillsOf(key)
    const named = focus ? namedIds(focus, "skill") : []
    const removed = [...joined].filter((id) => idle.has(id) && !named.includes(id))
    for (const id of removed) joined.delete(id)
    this.heldSkills.set(key, new Map([...(this.heldSkills.get(key) ?? [])].filter(([id]) => !removed.includes(id))))
    this.idleSkills.set(key, new Set(joined))
  }

  /** A deleted session is not remembered any more. */
  forget(key: string): void {
    const notes = [this.recentPaths, this.pendingCompaction, this.reported, this.heldSkills, this.joinedSkills, this.idleSkills, this.calledManuals, this.advisedTargets, this.nudgedWakeUps, this.recordedFailures]
    for (const note of notes) note.delete(key)
    if (this.dir !== undefined) removeFile(fileOf(this.dir, key))
  }

  /** What the file of a session holds. A missing, damaged or idle file holds nothing: the texts come once more. */
  private read(key: string): KeptSession | undefined {
    if (this.dir === undefined) return undefined
    try {
      const kept = JSON.parse(readFileSync(fileOf(this.dir, key), "utf8")) as KeptSession
      const isOfSession = kept.schema === SCHEMA && kept.runtime.sessionID === key
      return isOfSession && this.now() - kept.savedAt <= KEEP_MS ? kept : undefined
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

/** Whether an instruction left something to remember: it spoke, it belongs to the session, or it is over for good. */
function hasHistory(ledger: RuleSessionLedger): boolean {
  return ledger.fires > 0 || ledger.active || ledger.expired
}
