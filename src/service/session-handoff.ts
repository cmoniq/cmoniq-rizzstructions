/**
 * Authoritative per-session handoff coordinator (`t-d4924c`).
 *
 * Owns per-session epochs, in-flight uncommitted handoffs, idempotent `POST /handoff` application,
 * and server-side deterministic message composition.
 */

import { randomUUID } from "node:crypto"
import type { RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import { composeEventDeliveries, type CompositionResult } from "../core/compose-message.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { SessionScopeIds } from "../targets/session-scopes.js"
import { preservationText } from "../tools/compaction-instruction.js"
import {
  finalizePendingHandoff,
  type HandoffCommitDeps,
  type PendingEventHandoff,
  type PendingEventOutcomeContext,
} from "./handoff-commit.js"
import type { ServiceHandoffAnswer, ServiceHandoffPlan, ServiceHandoffReport } from "./handoff-protocol.js"
import { formatHandoffAnswerPayload, reconcileHandoffInputs } from "./handoff-reconcile.js"
import type { CompanionSessionCoordinator } from "../companions/companion-session-coordinator.js"
import type { ServiceDelivery, ServiceEventRequest, ServiceMissing, ServiceWithdrawal } from "./protocol.js"
import type { PlannedRegistryDeliveries } from "./registry-deliveries.js"
import type { SessionMemory } from "./session-memory.js"

/** Maximum recently finalized event ids remembered per session for duplicate-report idempotency. */
const MAX_FINALIZED_EVENT_IDS = 64

/**
 * How long after an answer its handoff report may still be on the way (SRQ-RIZ-047).
 *
 * The hook of a parallel tool call asks before the hook of the first call has reported. Reports
 * arrived 6 to 24 ms after the answer in real sessions.
 */
const HANDOFF_REPORT_GRACE_MS = 250

/**
 * How long after its arrival an event may wait for the reports of earlier events, all of them together.
 *
 * It bounds the wait behind many parallel hooks that never report: the caller of an event gives up
 * after 1500 ms.
 */
const REPORT_WAIT_BUDGET_MS = 500

/** Inputs needed to plan and compose one handoff-mode event on the service. */
export interface PlanHandoffEventInput {
  readonly key: string
  readonly engine: RizzstructionsEngine
  readonly request: ServiceEventRequest
  readonly planned: PlannedRegistryDeliveries
  readonly notifications: readonly ServiceDelivery[]
  readonly missing: readonly ServiceMissing[]
  readonly activeScopes: SessionScopeIds
  readonly deleted: boolean
  readonly observeOnly: boolean
  readonly companions: CompanionSessionCoordinator
  readonly compiledContributions?: ReadonlyMap<string, RizzplayContribution>
  readonly env?: NodeJS.ProcessEnv
  readonly memory: SessionMemory
  readonly deps: HandoffCommitDeps
  readonly outcomeContext?: PendingEventOutcomeContext
}

/** Result of planning one handoff-mode event for `POST /event`. */
export interface PlannedHandoffEventResult {
  readonly deliveries: readonly ServiceDelivery[]
  readonly missing: readonly ServiceMissing[]
  readonly withdrawals: readonly ServiceWithdrawal[]
  readonly handoff: ServiceHandoffPlan
  readonly composition: CompositionResult
}

function eventKindFromRequest(request: ServiceEventRequest): string {
  if (request.eventKind) return request.eventKind
  const last = request.moments[request.moments.length - 1]
  if (last === "compaction-before") return "compaction.before"
  if (last === "compaction") return "compaction.after"
  if (last === "pre-tool") return "tool.before"
  if (last === "post-tool") return "tool.after"
  if (last === "session-deleted") return "session.end"
  return "prompt"
}

function reportedKeyOf(report: ServiceMissing): string {
  if (report.reason === "model-unavailable") return "model-unavailable"
  if (report.reason === "hint-refused") return `${report.reason}:${report.detail}`
  return `${report.reason}:${report.id ?? report.detail}`
}

/** Manages per-session epochs, in-flight handoffs, and idempotent outcome reconciliation. */
export class SessionHandoffManager {
  private readonly inFlight = new Map<string, PendingEventHandoff>()
  private readonly finalizedIds = new Map<string, string[]>()
  /** Wakes the event that waits for the report of the in-flight handoff of its session. */
  private readonly reportWaiters = new Map<string, () => void>()

  constructor(private readonly memory: SessionMemory) {}

  /** Current monotonic epoch for `key` (persisted in `SessionMemory`). */
  epochOf(key: string): number {
    const existing = this.memory.sessionEpochs.get(key)
    if (existing !== undefined && existing >= 1) return existing
    this.memory.sessionEpochs.set(key, 1)
    return 1
  }

  /** Advance epoch on compaction or reset so late handoffs from earlier contexts are rejected. */
  bumpEpoch(key: string): number {
    const next = this.epochOf(key) + 1
    this.memory.sessionEpochs.set(key, next)
    return next
  }

  /** Advance epoch on observe-only compaction and drop pre-compaction context-bound queued entries. */
  noteObserveOnlyCompaction(key: string): void {
    const epoch = this.bumpEpoch(key)
    const prior = this.memory.pendingQueues.get(key)
    if (!prior) return
    this.memory.pendingQueues.set(key, {
      epoch,
      prompts: prior.prompts.filter((entry) => entry.isNotification === true),
      withdrawals: [],
      missing: prior.missing,
    })
  }

  /**
   * Settle the in-flight handoff of `key` before a newer event is planned: wait for a report that may
   * still be on the way, then finalize a handoff without a report as `"unknown"`. `arrivedAt` is the time
   * at which the newer event reached the service.
   */
  async settleInFlight(key: string, arrivedAt: number, deps: HandoffCommitDeps): Promise<void> {
    const prior = this.inFlight.get(key)
    if (!prior) return
    const waitUntil = Math.min(prior.createdAt + HANDOFF_REPORT_GRACE_MS, arrivedAt + REPORT_WAIT_BUDGET_MS)
    const remainingMs = waitUntil - Date.now()
    if (remainingMs > 0) await this.waitForReport(key, remainingMs)
    this.finalizeDangling(key, deps)
  }

  private async waitForReport(key: string, timeoutMs: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs)
      this.reportWaiters.set(key, () => {
        clearTimeout(timer)
        resolve()
      })
    })
    this.reportWaiters.delete(key)
  }

  /** Finalize an uncommitted in-flight handoff for `key` as `"unknown"`. */
  private finalizeDangling(key: string, deps: HandoffCommitDeps): void {
    const prior = this.inFlight.get(key)
    if (!prior) return
    this.inFlight.delete(key)
    this.rememberFinalized(key, prior.eventId)
    finalizePendingHandoff(prior, undefined, deps)
  }

  /** Finalize every remaining in-flight handoff across all sessions as `"unknown"` (used on service shutdown). */
  finalizeAllDangling(depsForKey: (key: string) => HandoffCommitDeps | undefined): void {
    for (const key of [...this.inFlight.keys()]) {
      const deps = depsForKey(key)
      if (!deps) {
        this.inFlight.delete(key)
        continue
      }
      this.finalizeDangling(key, deps)
    }
  }

  /** Drop all in-flight state and pending queue when a session is deleted. */
  deleteSession(key: string): void {
    const prior = this.inFlight.get(key)
    if (prior) this.rememberFinalized(key, prior.eventId)
    this.inFlight.delete(key)
    this.bumpEpoch(key)
    this.memory.pendingQueues.delete(key)
  }

  /** Prepare one handoff-mode event: reconcile authoritative queue, compose, and hold until `POST /handoff`. */
  async prepareEvent(input: PlanHandoffEventInput): Promise<PlannedHandoffEventResult> {
    const { key, engine, request, planned, notifications, missing, activeScopes, deleted, observeOnly } = input
    const eventId = request.eventId && request.eventId.trim() ? request.eventId : randomUUID()
    const eventKind = eventKindFromRequest(request)
    const isCompaction = request.moments.includes("compaction")
    const epoch = isCompaction ? this.bumpEpoch(key) : this.epochOf(key)
    const priorQueue = this.memory.pendingQueues.get(key)
    const reported = this.memory.reported.get(key) ?? new Set<string>()

    const reconciled = await reconcileHandoffInputs({
      key,
      engine,
      request,
      isCompaction,
      priorQueue,
      planned,
      notifications,
      companions: input.companions,
      ...(input.compiledContributions ? { compiledContributions: input.compiledContributions } : {}),
      ...(input.env ? { env: input.env } : {}),
    })

    const combinedMissing = [...(priorQueue?.missing ?? []), ...missing].filter(
      (report) => !reported.has(reportedKeyOf(report)),
    )

    const composition = composeEventDeliveries({
      event: eventKind,
      queuedPrompts: reconciled.queuedPrompts,
      queuedWithdrawals: reconciled.queuedWithdrawals,
      incomingDeliveries: reconciled.incomingDeliveries,
      incomingMissing: combinedMissing,
      includeContextMarks: request.includeContextMarks ?? true,
      activeOrigins: reconciled.activeRuleIds,
      deliveryReasons: reconciled.deliveryReasons,
    })

    const compactionDirectiveText =
      eventKind === "compaction.before"
        ? composition.compactionDirective?.text ?? preservationText(reconciled.preservationDelivery)
        : undefined
    const hasActions =
      !observeOnly &&
      (compactionDirectiveText !== undefined || composition.text.length > 0 || composition.placedWithdrawals.length > 0)

    const pending: PendingEventHandoff = {
      eventId,
      epoch,
      key,
      request,
      groups: planned.groups,
      activeScopes,
      composition,
      promptMetaByOrigin: reconciled.promptMetaByOrigin,
      withdrawalMetaByOrigin: reconciled.withdrawalMetaByOrigin,
      newlySelectedByGroup: reconciled.newlySelectedByGroup,
      ...(reconciled.preservationPlanned ? { preservationPlanned: reconciled.preservationPlanned } : {}),
      ...(reconciled.preservationMoment ? { preservationMoment: reconciled.preservationMoment } : {}),
      ...(reconciled.preservationMomentIndex !== undefined
        ? { preservationMomentIndex: reconciled.preservationMomentIndex }
        : {}),
      ...(reconciled.preservationDelivery ? { preservationDelivery: reconciled.preservationDelivery } : {}),
      ...(input.outcomeContext ? { outcomeContext: input.outcomeContext } : {}),
      deleted,
      observeOnly,
      createdAt: Date.now(),
    }

    engine.recordTraces(planned.traces)

    if (!hasActions) {
      this.rememberFinalized(key, eventId)
      finalizePendingHandoff(pending, { program: request.program, session: request.session, eventId, epoch }, input.deps)
    } else {
      input.outcomeContext?.outcomes.defer()
      this.inFlight.set(key, pending)
    }

    const payload = formatHandoffAnswerPayload({
      eventId,
      epoch,
      observeOnly,
      hasActions,
      composition,
      ...(compactionDirectiveText !== undefined ? { compactionDirectiveText } : {}),
      ...(reconciled.preservationDelivery ? { preservationDelivery: reconciled.preservationDelivery } : {}),
      withdrawalMetaByOrigin: reconciled.withdrawalMetaByOrigin,
      incomingMissing: missing,
    })

    return { ...payload, composition }
  }

  /** Apply one `POST /handoff` report idempotently, rejecting stale epochs and finalized events. */
  applyReport(key: string, report: ServiceHandoffReport, deps: HandoffCommitDeps): ServiceHandoffAnswer {
    const finalized = this.finalizedIds.get(key)
    if (finalized?.includes(report.eventId)) {
      return { ok: true, applied: false, reason: "duplicate" }
    }
    const currentEpoch = this.epochOf(key)
    if (report.epoch < currentEpoch) {
      return { ok: true, applied: false, reason: "stale-epoch" }
    }
    const pending = this.inFlight.get(key)
    if (!pending) {
      return { ok: true, applied: false, reason: "unknown-event" }
    }
    if (pending.eventId !== report.eventId) {
      return { ok: true, applied: false, reason: "already-finalized" }
    }
    if (report.epoch !== pending.epoch) {
      return { ok: true, applied: false, reason: "stale-epoch" }
    }

    this.inFlight.delete(key)
    this.rememberFinalized(key, report.eventId)
    finalizePendingHandoff(pending, report, deps)
    this.reportWaiters.get(key)?.()
    return { ok: true, applied: true, reason: "committed" }
  }

  private rememberFinalized(key: string, eventId: string): void {
    const list = this.finalizedIds.get(key) ?? []
    list.push(eventId)
    if (list.length > MAX_FINALIZED_EVENT_IDS) list.splice(0, list.length - MAX_FINALIZED_EVENT_IDS)
    this.finalizedIds.set(key, list)
  }
}
