/**
 * Commit, rollback, pending-queue update, and history reconciliation for `POST /handoff` (`t-d4924c`).
 *
 * Guarantees that delivery knowledge (`knownText`, `fires`, `lastTurnFired`, `emissionStatus`),
 * withdrawal forgetting, notification consumption, companion and contribution suppression counters,
 * missing-report dedup, and `HistoryStore` deliveries are recorded ONLY for
 * sections confirmed emitted at the last observable host boundary.
 */

import {
  resolveQueuedDeliveryEffect,
  type CompanionSessionCoordinator,
} from "../companions/companion-session-coordinator.js"
import { COMPACTION_PRESERVATION_ID } from "../conditional-instructions/compaction-preservation.js"
import type { CompositionResult, PlacedPrompt, PlacedWithdrawal } from "../core/compose-message.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import type { FocusState } from "../core/focus.js"
import { forgetWithdrawnText, noteHeldDigest } from "../core/known-text.js"
import {
  commitPlannedDelivery,
  commitPlannedWithdrawal,
  rollbackPlannedDelivery,
  type PlannedDelivery,
  type PlannedWithdrawal,
} from "../core/session-ledger.js"
import type { TraceEntry } from "../core/types.js"
import type { SessionScopeIds } from "../targets/session-scopes.js"
import type { TargetIdentificationResult } from "../targets/types.js"
import type { EventOutcomes } from "./event-outcome.js"
import type {
  HandoffActionStatus,
  QueuedPendingPrompt,
  QueuedPendingWithdrawal,
  ServiceHandoffReport,
  ServiceHandoffWithdrawalOutcome,
} from "./handoff-protocol.js"
import { buildNextPendingState, recordCommittedHandoffHistory } from "./handoff-commit-record.js"
import type { GroupSelectionTotals } from "./handoff-reconcile.js"
import type { StoredDeliveryEvidence } from "./history-protocol.js"
import type { DeliveryRecordMeta } from "./history-record.js"
import type { HistoryStore } from "./history-store.js"
import type { ServiceDelivery, ServiceEventRequest, ServiceMissing, ServiceMoment } from "./protocol.js"
import type { RegistryDeliveryGroup } from "./registry-deliveries.js"
import type { SessionMemory } from "./session-memory.js"

/** Tracking metadata for one prompt candidate entering composition in handoff mode. */
export interface CandidatePromptMeta {
  readonly queued: QueuedPendingPrompt
  readonly planned?: PlannedDelivery
  readonly moment?: ServiceMoment
  readonly momentIndex?: number
}

/** Tracking metadata for one withdrawal candidate entering composition in handoff mode. */
export interface CandidateWithdrawalMeta {
  readonly queued: QueuedPendingWithdrawal
  readonly planned?: PlannedWithdrawal
  readonly moment?: ServiceMoment
  readonly momentIndex?: number
}

/** Deferred event-outcome logging context captured when `POST /event` ran. */
export interface PendingEventOutcomeContext {
  readonly outcomes: EventOutcomes
  readonly fallbackStep: number
  readonly identified: TargetIdentificationResult | undefined
  readonly focus?: FocusState
  readonly pathMatched?: boolean
}

/** Complete uncommitted in-flight event awaiting `POST /handoff` confirmation (or unknown-finalization). */
export interface PendingEventHandoff {
  readonly eventId: string
  readonly epoch: number
  readonly key: string
  readonly request: ServiceEventRequest
  readonly groups: readonly RegistryDeliveryGroup[]
  readonly activeScopes: SessionScopeIds
  readonly composition: CompositionResult
  readonly promptMetaByOrigin: ReadonlyMap<string, CandidatePromptMeta>
  readonly withdrawalMetaByOrigin: ReadonlyMap<string, CandidateWithdrawalMeta>
  readonly newlySelectedByGroup: readonly GroupSelectionTotals[]
  readonly preservationPlanned?: PlannedDelivery
  readonly preservationMoment?: ServiceMoment
  readonly preservationMomentIndex?: number
  readonly preservationDelivery?: ServiceDelivery
  readonly outcomeContext?: PendingEventOutcomeContext
  readonly deleted: boolean
  readonly observeOnly: boolean
  readonly createdAt: number
}

/** Dependencies required to finalize a `PendingEventHandoff`. */
export interface HandoffCommitDeps {
  readonly engine: RizzstructionsEngine
  readonly memory: SessionMemory
  readonly companions: CompanionSessionCoordinator
  readonly history?: HistoryStore
  readonly onDeletedSession: (key: string) => void
}

function isConfirmedWithdrawal(status: HandoffActionStatus | undefined): boolean {
  return status === "emitted" || status === "replaced"
}

function reportedKeyOf(report: ServiceMissing): string {
  if (report.reason === "model-unavailable") return "model-unavailable"
  if (report.reason === "hint-refused") return `${report.reason}:${report.detail}`
  return `${report.reason}:${report.id ?? report.detail}`
}

function placedPromptToDelivery(placed: PlacedPrompt): ServiceDelivery {
  return {
    id: placed.id,
    owner: placed.owner,
    label: placed.label,
    form: placed.form,
    text: placed.text,
    ...(placed.brief !== undefined ? { brief: placed.brief } : {}),
    ...(placed.source !== undefined ? { source: placed.source } : {}),
    ...(placed.scope !== undefined ? { scope: placed.scope } : {}),
    ...(placed.priority !== undefined ? { priority: placed.priority } : {}),
    ...(placed.metadata !== undefined ? { metadata: placed.metadata } : {}),
  }
}

function placedWithdrawalToDelivery(placed: PlacedWithdrawal): ServiceDelivery {
  return {
    id: placed.id,
    owner: placed.owner,
    label: placed.label,
    form: "withdrawal",
    text: placed.text,
  }
}

/** Commit or roll back one `PendingEventHandoff` according to `report` (or unknown if `report` is undefined). */
export function finalizePendingHandoff(
  pending: PendingEventHandoff,
  report: ServiceHandoffReport | undefined,
  deps: HandoffCommitDeps,
): void {
  const { engine, memory, companions, history } = deps
  const { key, composition } = pending
  const rt = engine.sessionRuntime(key)
  const liveRuleIds = new Set(engine.listRules().map((rule) => rule.id))
  const finalizedAsUnknown = report === undefined
  const evidence: StoredDeliveryEvidence = finalizedAsUnknown ? "unknown" : "confirmed"
  const sayEmitted = !finalizedAsUnknown && report.sayStatus === "emitted"
  const directiveEmitted = !finalizedAsUnknown && report.compactionDirectiveStatus === "emitted"
  const withdrawalOutcomes = new Map<string, ServiceHandoffWithdrawalOutcome>(
    (report?.withdrawals ?? []).map((entry) => [entry.id, entry]),
  )

  const traces: TraceEntry[] = []
  const now = Date.now()
  const lastGroupIndex = Math.max(0, pending.groups.length - 1)
  const emittedByGroup = new Map<number, { deliveries: ServiceDelivery[]; reasons: Map<string, string> }>()
  const extraLastGroupDeliveries: ServiceDelivery[] = []
  const extraLastGroupReasons = new Map<string, string>()
  const deliveryMeta = new Map<ServiceDelivery, DeliveryRecordMeta>()
  const deferredByGroup = new Array<number>(pending.groups.length).fill(0)
  const refusedByGroup = new Array<number>(pending.groups.length).fill(0)
  const downgradedByGroup = new Array<number>(pending.groups.length).fill(0)
  let confirmedWithdrawalBytes = 0

  const resolveGroupIndex = (momentIndex: number | undefined, moment: ServiceMoment | undefined): number | undefined => {
    if (momentIndex !== undefined && momentIndex >= 0 && momentIndex < pending.groups.length) return momentIndex
    if (moment) {
      const idx = pending.groups.findIndex((group) => group.moment === moment)
      if (idx >= 0) return idx
    }
    return undefined
  }

  const recordEmittedForHistory = (
    momentIndex: number | undefined,
    moment: ServiceMoment | undefined,
    delivery: ServiceDelivery,
    reason: string,
    meta: DeliveryRecordMeta,
  ): void => {
    deliveryMeta.set(delivery, meta)
    const idx = resolveGroupIndex(momentIndex, moment)
    if (idx !== undefined) {
      let bucket = emittedByGroup.get(idx)
      if (!bucket) {
        bucket = { deliveries: [], reasons: new Map() }
        emittedByGroup.set(idx, bucket)
      }
      bucket.deliveries.push(delivery)
      bucket.reasons.set(delivery.id, reason)
    } else {
      extraLastGroupDeliveries.push(delivery)
      extraLastGroupReasons.set(delivery.id, reason)
    }
  }

  // 1. Handle compaction preservation directive: NEVER becomes knowledge in the next context.
  if (pending.preservationPlanned && pending.preservationDelivery) {
    if (directiveEmitted) {
      commitPlannedDelivery(rt, pending.preservationPlanned, {
        emittedForm: "full",
        recordsKnowledge: false,
        emissionStatus: "confirmed",
      })
      recordEmittedForHistory(
        pending.preservationMomentIndex,
        pending.preservationMoment,
        pending.preservationDelivery,
        "activation",
        { emittedAt: now, boundary: "inform-compaction" },
      )
    } else {
      rollbackPlannedDelivery(rt, pending.preservationPlanned)
    }
  }

  // 2. Roll back refused (`too-long`) items and tally composition dispositions per group.
  for (const disp of composition.dispositions) {
    const promptMeta = pending.promptMetaByOrigin.get(disp.origin)
    const withdrawalMeta = pending.withdrawalMetaByOrigin.get(disp.origin)
    const groupIdx =
      resolveGroupIndex(promptMeta?.momentIndex ?? withdrawalMeta?.momentIndex, promptMeta?.moment ?? withdrawalMeta?.moment) ??
      lastGroupIndex
    if (disp.disposition === "refused") {
      if (promptMeta?.planned) rollbackPlannedDelivery(rt, promptMeta.planned)
      if (groupIdx < refusedByGroup.length) refusedByGroup[groupIdx]! += 1
    } else if (disp.disposition === "deferred" && disp.kind !== "missing-report" && disp.kind !== "compaction-directive") {
      if (groupIdx < deferredByGroup.length) deferredByGroup[groupIdx]! += 1
    }
  }

  // 3. Commit or roll back placed prompts.
  const retainedNotifications: QueuedPendingPrompt[] = []
  for (const placed of composition.placedPrompts) {
    const meta = pending.promptMetaByOrigin.get(placed.origin)
    if (!meta) continue
    const groupIdx = resolveGroupIndex(meta.momentIndex, meta.moment) ?? lastGroupIndex

    if (sayEmitted) {
      const delivery = placedPromptToDelivery(placed)
      const metaForHistory: DeliveryRecordMeta = {
        emittedAt: now,
        ...(report.sayBoundary ? { boundary: report.sayBoundary } : {}),
        ...(placed.downgradedFromFull ? { downgradedFromFull: true } : {}),
      }
      if (placed.downgradedFromFull && groupIdx < downgradedByGroup.length) {
        downgradedByGroup[groupIdx]! += 1
      }
      if (meta.queued.isNotification) {
        recordEmittedForHistory(undefined, undefined, delivery, meta.queued.reason, metaForHistory)
        continue
      }
      const ruleStillExists = liveRuleIds.has(meta.queued.ruleId)
      const isDirective = meta.queued.ruleId === COMPACTION_PRESERVATION_ID
      const recordsKnowledge =
        !isDirective &&
        meta.queued.recordsKnowledge &&
        (placed.form === "full" || (placed.form === "brief" && Boolean(placed.source)))

      if (ruleStillExists) {
        if (meta.planned) {
          commitPlannedDelivery(rt, meta.planned, {
            emittedForm: placed.form,
            recordsKnowledge,
            emissionStatus: "confirmed",
          })
          engine.emitDelivered({ ...meta.planned.record, form: placed.form, text: placed.text })
        } else {
          const led = rt.rules.get(meta.queued.ruleId)
          if (led) {
            led.fires += 1
            led.lastFiredAt = now
            led.lastTurnFired = rt.turn
            if (recordsKnowledge) {
              noteHeldDigest(led, meta.queued.fullTextDigest, {
                form: placed.form === "brief" ? "brief" : "full",
                emissionStatus: "confirmed",
              })
            }
          }
        }
        traces.push({
          at: now,
          sessionID: key,
          ruleId: meta.queued.ruleId,
          owner: placed.owner,
          event: meta.planned?.record.event ?? "prompt",
          action: "fired",
          detail: `${placed.form}:${meta.queued.reason}`,
        })
      }

      companions.commitDeliveryEffect(key, resolveQueuedDeliveryEffect(meta.queued), rt.turn)
      recordEmittedForHistory(meta.momentIndex, meta.moment, delivery, meta.queued.reason, metaForHistory)
    } else {
      if (groupIdx < deferredByGroup.length) deferredByGroup[groupIdx]! += 1
      if (meta.queued.isNotification) {
        retainedNotifications.push(meta.queued)
      } else if (meta.planned) {
        rollbackPlannedDelivery(rt, meta.planned)
      }
      traces.push({
        at: now,
        sessionID: key,
        ruleId: meta.queued.ruleId,
        owner: placed.owner,
        event: meta.planned?.record.event ?? "prompt",
        action: "skipped",
        reason: finalizedAsUnknown ? "handoff-unknown" : `handoff-${report.sayStatus ?? "failed"}`,
      })
    }
  }

  // 4. Mark placed missing reports as reported ONLY after confirmed `say` emission.
  const reported = memory.reported.get(key) ?? new Set<string>()
  memory.reported.set(key, reported)
  if (sayEmitted) {
    for (const missing of composition.placedReports) reported.add(reportedKeyOf(missing))
  }

  // 5. Commit confirmed withdrawals (`emitted` or `replaced` via report()); re-queue unconfirmed ones.
  const retainedWithdrawals: QueuedPendingWithdrawal[] = []
  for (const placedW of composition.placedWithdrawals) {
    const meta = pending.withdrawalMetaByOrigin.get(placedW.origin)
    if (!meta) continue
    const outcome = withdrawalOutcomes.get(placedW.id)
    const status = outcome?.status
    const groupIdx = resolveGroupIndex(meta.momentIndex, meta.moment) ?? lastGroupIndex
    if (!finalizedAsUnknown && isConfirmedWithdrawal(status)) {
      if (meta.planned) {
        commitPlannedWithdrawal(rt, meta.planned)
      } else {
        const led = rt.rules.get(meta.queued.ruleId)
        if (led && meta.queued.clearKnowledge) forgetWithdrawnText(led)
      }
      confirmedWithdrawalBytes += placedW.bytes
      recordEmittedForHistory(meta.momentIndex, meta.moment, placedWithdrawalToDelivery(placedW), "withdrawal", {
        emittedAt: now,
        ...(outcome?.boundary ? { boundary: outcome.boundary } : status === "replaced" ? { boundary: "replaced" } : {}),
      })
    } else {
      if (groupIdx < deferredByGroup.length) deferredByGroup[groupIdx]! += 1
      const led = rt.rules.get(meta.queued.ruleId)
      if (led && !led.active && led.knownText !== undefined) {
        retainedWithdrawals.push(meta.queued)
      }
    }
  }

  if (traces.length > 0) engine.recordTraces(traces)

  // 6. Persist authoritative pending queue (deferred items + unconfirmed notifications/withdrawals).
  memory.pendingQueues.set(
    key,
    buildNextPendingState({ pending, rt, retainedNotifications, retainedWithdrawals }),
  )

  // 7. Record committed history steps and close deferred structured event outcomes.
  recordCommittedHandoffHistory({
    pending,
    memory,
    ...(history ? { history } : {}),
    evidence,
    now,
    sayEmitted,
    directiveEmitted,
    confirmedWithdrawalBytes,
    emittedByGroup,
    extraLastGroupDeliveries,
    extraLastGroupReasons,
    deliveryMeta,
    deferredByGroup,
    refusedByGroup,
    downgradedByGroup,
  })

  if (pending.deleted) {
    deps.onDeletedSession(key)
  } else {
    memory.keep(engine, key)
  }
}
