/**
 * Tracks machine-wide `deferred-wakeups` state published by rattorney, recent per-session
 * commands (so observe-only tool hooks defer matches to the next speakable turn), and
 * once-per-session wake-up deduplication persisted in `SessionMemory` (`SRQ-RIZ-084`).
 */

import {
  DEFERRED_WAKEUP_RULE_ID,
  DEFERRED_WAKEUPS_STATE_NAMESPACE,
  evaluateDeferredWakeups,
  type DeferredWakeupSessionState,
  type DeferredWakeupsSnapshot,
} from "../conditional-instructions/deferred-wakeup.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { FocusState } from "../core/focus.js"
import type { TargetSessionSnapshot } from "../targets/types.js"
import type { MachineStatePublication, ServiceDelivery } from "./protocol.js"

/** Maximum recent shell commands retained per session for deferred observe-only cue matching. */
const MAX_RECENT_COMMANDS = 20

/** Facts collected during `ServiceSessions.evaluate` to sync into the wake-up state namespace. */
export interface WakeupEvaluationInputs {
  readonly scope?: TargetSessionSnapshot
  readonly focus?: FocusState
  readonly contract?: unknown
  readonly recentPaths: readonly string[]
  readonly changedPaths: readonly string[]
  readonly path?: string
  readonly command?: string
  readonly prompt?: string
  readonly openRequests: readonly string[]
  readonly turn?: number
  readonly nowMs?: number
}

/** Keeps machine-wide rattorney deferred-wakeups state separate from `ServiceSessions` routing. */
export class SessionWakeupState {
  private latestSnapshot: DeferredWakeupsSnapshot | undefined
  private readonly recentCommands = new Map<string, string[]>()
  private readonly pendingShownIds = new Map<string, readonly string[]>()
  private readonly pendingTurns = new Map<string, number>()
  private readonly shownInTurn = new Map<string, { turn: number; count: number }>()

  constructor(
    /** Per-session task IDs already surfaced as wake-up nudges (persisted by `SessionMemory`). */
    private readonly nudgedBySession: Map<string, Set<string>>,
  ) {}

  /** Record machine-wide `deferred-wakeups` publications from rattorney. */
  publishMachineState(publication: MachineStatePublication): void {
    if (publication.namespace !== DEFERRED_WAKEUPS_STATE_NAMESPACE) return
    if (publication.value && typeof publication.value === "object" && !Array.isArray(publication.value)) {
      this.latestSnapshot = publication.value as DeferredWakeupsSnapshot
    } else {
      this.latestSnapshot = undefined
    }
  }

  /** Return the latest machine-wide `deferred-wakeups` snapshot, if any. */
  latest(): DeferredWakeupsSnapshot | undefined {
    return this.latestSnapshot
  }

  /** Sync current machine-wide wake-ups and session context into the session engine. */
  syncForEvaluation(
    engine: RizzstructionsEngine,
    sessionKey: string,
    inputs: WakeupEvaluationInputs,
  ): void {
    const commands = this.rememberCommand(sessionKey, inputs.command)
    const activeProjects = collectActiveProjects(inputs.scope, inputs.focus, inputs.contract)
    const paths = uniqueStrings([
      ...inputs.recentPaths,
      ...inputs.changedPaths,
      ...(inputs.path ? [inputs.path] : []),
    ])
    const nudgedSet = this.nudgedBySession.get(sessionKey)
    const shownRecord = inputs.turn !== undefined ? this.shownInTurn.get(sessionKey) : undefined
    const shownThisTurn = shownRecord && shownRecord.turn === inputs.turn ? shownRecord.count : 0
    const state: DeferredWakeupSessionState = {
      ...(this.latestSnapshot ? { snapshot: this.latestSnapshot } : {}),
      ...(nudgedSet && nudgedSet.size > 0 ? { nudgedTaskIds: [...nudgedSet] } : {}),
      ...(shownThisTurn > 0 ? { shownThisTurn } : {}),
      activeProjects,
      paths,
      commands,
      ...(inputs.prompt ? { prompt: inputs.prompt } : {}),
      openRequests: inputs.openRequests,
    }
    engine.setState(sessionKey, DEFERRED_WAKEUPS_STATE_NAMESPACE, state)

    const match = evaluateDeferredWakeups(state, inputs.nowMs ?? Date.now())
    if (match) {
      this.pendingShownIds.set(
        sessionKey,
        match.shown.map((entry) => entry.task.id),
      )
      if (inputs.turn !== undefined) this.pendingTurns.set(sessionKey, inputs.turn)
      else this.pendingTurns.delete(sessionKey)
    } else {
      this.pendingShownIds.delete(sessionKey)
      this.pendingTurns.delete(sessionKey)
    }
  }

  /** Mark only the surfaced task IDs as nudged once a speakable wake-up delivery occurred. */
  noteDelivered(sessionKey: string, deliveries: readonly ServiceDelivery[]): void {
    const delivered = deliveries.some(
      (entry) => entry.id === DEFERRED_WAKEUP_RULE_ID && entry.form !== "withdrawal",
    )
    const shownIds = this.pendingShownIds.get(sessionKey)
    const pendingTurn = this.pendingTurns.get(sessionKey)
    this.pendingShownIds.delete(sessionKey)
    this.pendingTurns.delete(sessionKey)
    if (!delivered || !shownIds || shownIds.length === 0) return
    let seen = this.nudgedBySession.get(sessionKey)
    if (!seen) {
      seen = new Set<string>()
      this.nudgedBySession.set(sessionKey, seen)
    }
    for (const id of shownIds) seen.add(id)
    if (pendingTurn !== undefined) {
      const prev = this.shownInTurn.get(sessionKey)
      const prevCount = prev && prev.turn === pendingTurn ? prev.count : 0
      this.shownInTurn.set(sessionKey, { turn: pendingTurn, count: prevCount + shownIds.length })
    }
  }

  /** Forget per-session transient trackers when a session ends. */
  deleteSession(sessionKey: string): void {
    this.recentCommands.delete(sessionKey)
    this.pendingShownIds.delete(sessionKey)
    this.pendingTurns.delete(sessionKey)
    this.shownInTurn.delete(sessionKey)
  }

  private rememberCommand(sessionKey: string, command: string | undefined): readonly string[] {
    const list = this.recentCommands.get(sessionKey) ?? []
    const trimmed = typeof command === "string" ? command.trim() : ""
    if (trimmed) {
      const next = [...list.filter((entry) => entry !== trimmed), trimmed].slice(-MAX_RECENT_COMMANDS)
      this.recentCommands.set(sessionKey, next)
      return next
    }
    return list
  }
}

function collectActiveProjects(
  scope: TargetSessionSnapshot | undefined,
  focus: FocusState | undefined,
  contract: unknown,
): string[] {
  const projects: string[] = []
  for (const handbook of scope?.handbooks ?? []) projects.push(handbook)
  for (const ability of focus?.abilities ?? []) {
    if (!ability.startsWith("target:")) continue
    const rest = ability.slice("target:".length)
    if (rest && !rest.includes(":")) projects.push(rest)
  }
  if (contract && typeof contract === "object") {
    const raw = contract as { taskProject?: unknown; task?: { project?: unknown } }
    if (typeof raw.taskProject === "string" && raw.taskProject.trim()) projects.push(raw.taskProject.trim())
    if (typeof raw.task?.project === "string" && raw.task.project.trim()) projects.push(raw.task.project.trim())
  }
  return uniqueStrings(projects)
}

function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    const trimmed = value.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}
