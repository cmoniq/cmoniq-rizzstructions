/**
 * Pending-queue persistence, committed history recording, and deferred outcome closure for
 * `finalizePendingHandoff`.
 */

import type { SessionRuntime } from "../core/ledger.js"
import type { CandidatePromptMeta, CandidateWithdrawalMeta, PendingEventHandoff } from "./handoff-commit.js"
import type { QueuedPendingPrompt, QueuedPendingWithdrawal, SessionPendingState } from "./handoff-protocol.js"
import type { InjectionSelectionSummary, StoredDeliveryEvidence } from "./history-protocol.js"
import { selectionSummaryOf, type DeliveryRecordMeta } from "./history-record.js"
import type { HistoryStore } from "./history-store.js"
import { writeHistory } from "./history-writer.js"
import type { ServiceDelivery, ServiceMissing } from "./protocol.js"
import type { RegistryDeliveryGroup } from "./registry-deliveries.js"
import type { SessionMemory } from "./session-memory.js"

/** Build the next authoritative per-session pending queue after one handoff finalization. */
export function buildNextPendingState(input: {
  readonly pending: PendingEventHandoff
  readonly rt: SessionRuntime
  readonly retainedNotifications: readonly QueuedPendingPrompt[]
  readonly retainedWithdrawals: readonly QueuedPendingWithdrawal[]
}): SessionPendingState {
  const { pending, rt, retainedNotifications, retainedWithdrawals } = input
  const nextPrompts: QueuedPendingPrompt[] = [...retainedNotifications]
  const seenPromptOrigins = new Set(nextPrompts.map((item) => item.origin))
  const nextWithdrawals: QueuedPendingWithdrawal[] = [...retainedWithdrawals]
  const seenWithdrawalOrigins = new Set(nextWithdrawals.map((item) => item.origin))
  const nextMissing: ServiceMissing[] = []

  for (const item of pending.composition.remainingQueue) {
    if (item.kind === "withdrawal") {
      if (seenWithdrawalOrigins.has(item.origin)) continue
      const meta: CandidateWithdrawalMeta | undefined = pending.withdrawalMetaByOrigin.get(item.origin)
      if (!meta) continue
      const led = rt.rules.get(meta.queued.ruleId)
      if (led && !led.active && led.knownText !== undefined) {
        seenWithdrawalOrigins.add(item.origin)
        nextWithdrawals.push(meta.queued)
      }
    } else if (item.kind === "missing-report") {
      nextMissing.push({
        ...(item.id ? { id: item.id } : {}),
        ...(item.owner ? { owner: item.owner } : {}),
        reason: item.missingReason ?? "text-refused",
        detail: item.text,
      })
    } else if (item.kind !== "compaction-directive") {
      if (seenPromptOrigins.has(item.origin)) continue
      const meta: CandidatePromptMeta | undefined = pending.promptMetaByOrigin.get(item.origin)
      if (!meta) continue
      seenPromptOrigins.add(item.origin)
      nextPrompts.push(meta.queued)
    }
  }

  return {
    epoch: pending.epoch,
    prompts: nextPrompts,
    withdrawals: nextWithdrawals,
    missing: nextMissing,
  }
}

/** Write committed history steps and close any deferred structured event outcomes. */
export function recordCommittedHandoffHistory(input: {
  readonly pending: PendingEventHandoff
  readonly memory: SessionMemory
  readonly history?: HistoryStore
  readonly evidence: StoredDeliveryEvidence
  readonly now: number
  readonly sayEmitted: boolean
  readonly directiveEmitted: boolean
  readonly confirmedWithdrawalBytes: number
  readonly emittedByGroup: ReadonlyMap<number, { deliveries: ServiceDelivery[]; reasons: Map<string, string> }>
  readonly extraLastGroupDeliveries: readonly ServiceDelivery[]
  readonly extraLastGroupReasons: ReadonlyMap<string, string>
  readonly deliveryMeta: ReadonlyMap<ServiceDelivery, DeliveryRecordMeta>
  readonly deferredByGroup: readonly number[]
  readonly refusedByGroup: readonly number[]
  readonly downgradedByGroup: readonly number[]
}): void {
  const {
    pending,
    memory,
    history,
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
  } = input

  const committedGroups: RegistryDeliveryGroup[] = pending.groups.map((group, idx) => {
    const emitted = emittedByGroup.get(idx)
    return {
      ...group,
      deliveries: emitted ? emitted.deliveries : [],
      withdrawals: emitted
        ? group.withdrawals.filter((w) =>
            emitted.deliveries.some(
              (d) => d.form === "withdrawal" && (d.id === w.id || d.id === `skill:${w.id}:terraform`),
            ),
          )
        : [],
      reasons: emitted ? emitted.reasons : new Map<string, string>(),
    }
  })

  const totalHostMessageBytes =
    (sayEmitted ? pending.composition.textBytes : 0) +
    (directiveEmitted ? (pending.composition.compactionDirective?.bytes ?? 0) : 0) +
    confirmedWithdrawalBytes
  let earlierEmittedBytes = 0
  const groupSelections: InjectionSelectionSummary[] = committedGroups.map((group, idx) => {
    const last = idx === committedGroups.length - 1
    const emittedDeliveries = last ? [...group.deliveries, ...extraLastGroupDeliveries] : group.deliveries
    const groupEmittedBytes = emittedDeliveries.reduce((sum, d) => sum + Buffer.byteLength(d.text, "utf8"), 0)
    const totals = pending.newlySelectedByGroup[idx] ?? { selectedBytes: 0, selectedCount: 0 }
    const emittedMessageBytes = last
      ? Math.max(groupEmittedBytes, totalHostMessageBytes - earlierEmittedBytes)
      : groupEmittedBytes
    if (!last) earlierEmittedBytes += groupEmittedBytes
    return selectionSummaryOf({
      selectedBytes: totals.selectedBytes,
      selectedCount: totals.selectedCount,
      emittedDeliveries,
      emittedMessageBytes,
      deferredCount: deferredByGroup[idx] ?? 0,
      refusedCount: (refusedByGroup[idx] ?? 0) + group.failures.length,
      downgradedCount: downgradedByGroup[idx] ?? 0,
    })
  })

  if (history && !pending.observeOnly) {
    const recordedFailures = memory.recordedFailures.get(pending.key) ?? new Set<string>()
    memory.recordedFailures.set(pending.key, recordedFailures)
    writeHistory({
      request: pending.request,
      scopes: pending.activeScopes,
      groups: committedGroups,
      skillDeliveries: extraLastGroupDeliveries,
      skillReasons: extraLastGroupReasons,
      skillFailures: [],
      recordedFailures,
      history,
      now: () => pending.createdAt,
      eventId: pending.eventId,
      evidence,
      emittedAt: now,
      deliveryMeta,
      groupSelections,
    })
  }

  if (pending.outcomeContext) {
    pending.outcomeContext.outcomes.end({
      fallbackStep: pending.outcomeContext.fallbackStep,
      groups: committedGroups,
      extra: extraLastGroupDeliveries,
      identified: pending.outcomeContext.identified,
      focus: pending.outcomeContext.focus,
      pathMatched: pending.outcomeContext.pathMatched,
      evidence,
    })
  }
}
