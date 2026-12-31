/**
 * Pending-queue reconciliation and wire-plan formatting for `SessionHandoffManager` (`t-d4924c`).
 */

import type { RizzplayContribution } from "@cmoniq/cmoniq-rizzler"
import type { CompanionSessionCoordinator } from "../companions/companion-session-coordinator.js"
import { COMPACTION_PRESERVATION_ID } from "../conditional-instructions/compaction-preservation.js"
import { stripContextMarks } from "../core/context-marks.js"
import { deliveryOriginOf, utf8Bytes, type CompositionResult } from "../core/compose-message.js"
import type { RizzstructionsEngine } from "../core/engine.js"
import { digestText } from "../core/known-text.js"
import { extractStepFacts } from "../core/lifecycle-policy.js"
import type { CandidatePromptMeta, CandidateWithdrawalMeta } from "./handoff-commit.js"
import type { ServiceHandoffPlan, SessionPendingState } from "./handoff-protocol.js"
import type { ServiceDelivery, ServiceEventRequest, ServiceMissing, ServiceMoment, ServiceWithdrawal } from "./protocol.js"
import type { PlannedRegistryDeliveries } from "./registry-deliveries.js"

/** Selected candidate totals attributed to one moment group before budget packing. */
export interface GroupSelectionTotals {
  readonly selectedBytes: number
  readonly selectedCount: number
}

/** Reconciled candidates ready for `composeEventDeliveries`. */
export interface ReconciledHandoffInputs {
  readonly activeRuleIds: ReadonlySet<string>
  readonly queuedPrompts: readonly ServiceDelivery[]
  readonly queuedWithdrawals: readonly ServiceDelivery[]
  readonly incomingDeliveries: readonly ServiceDelivery[]
  readonly promptMetaByOrigin: ReadonlyMap<string, CandidatePromptMeta>
  readonly withdrawalMetaByOrigin: ReadonlyMap<string, CandidateWithdrawalMeta>
  readonly deliveryReasons: ReadonlyMap<string, string>
  readonly preservationPlanned?: CandidatePromptMeta["planned"]
  readonly preservationMoment?: ServiceMoment
  readonly preservationMomentIndex?: number
  readonly preservationDelivery?: ServiceDelivery
  readonly newlySelectedByGroup: readonly GroupSelectionTotals[]
}

/** Reconcile persisted pending items with fresh planned deliveries, notifications, and live rule validity. */
export async function reconcileHandoffInputs(input: {
  readonly key: string
  readonly engine: RizzstructionsEngine
  readonly request: ServiceEventRequest
  readonly isCompaction: boolean
  readonly priorQueue: SessionPendingState | undefined
  readonly planned: PlannedRegistryDeliveries
  readonly notifications: readonly ServiceDelivery[]
  readonly companions: CompanionSessionCoordinator
  readonly compiledContributions?: ReadonlyMap<string, RizzplayContribution>
  readonly env?: NodeJS.ProcessEnv
}): Promise<ReconciledHandoffInputs> {
  const { key, engine, request, isCompaction, priorQueue, planned, notifications } = input
  const rt = engine.sessionRuntime(key)
  const rulesById = new Map(engine.listRules().map((rule) => [rule.id, rule]))
  const activeRuleIds = new Set<string>()
  for (const [ruleId, led] of rt.rules) {
    if (led.active) activeRuleIds.add(ruleId)
  }

  const queuedPrompts: ServiceDelivery[] = []
  const queuedWithdrawals: ServiceDelivery[] = []
  const promptMetaByOrigin = new Map<string, CandidatePromptMeta>()
  const withdrawalMetaByOrigin = new Map<string, CandidateWithdrawalMeta>()
  const deliveryReasons = new Map<string, string>()

  const nowMs = Date.now()
  const evalCtx = {
    sessionID: key,
    event: "prompt" as const,
    payload: (request.overrides ?? {}) as Record<string, unknown>,
    turn: rt.turn,
    toolCalls: rt.toolCalls,
    now: nowMs,
    state: <T = unknown>(ns: string) => rt.state.get(ns) as T | undefined,
    notes: rt.notes,
  }

  for (const queued of priorQueue?.prompts ?? []) {
    if (queued.isNotification) {
      queuedPrompts.push(queued.delivery)
      promptMetaByOrigin.set(queued.origin, { queued })
      deliveryReasons.set(queued.delivery.id, queued.reason)
      continue
    }
    if (isCompaction || !activeRuleIds.has(queued.ruleId)) continue
    const rule = rulesById.get(queued.ruleId)
    if (!rule) continue
    const stepFacts = extractStepFacts(evalCtx, [])
    if (
      !input.companions.isQueuedEffectStillValid(
        key,
        queued,
        nowMs,
        input.compiledContributions,
        input.env,
        stepFacts,
      )
    ) {
      continue
    }
    if (rule.when) {
      const stillValid = await Promise.resolve().then(() => Boolean(rule.when!(evalCtx))).catch(() => false)
      if (!stillValid) continue
    }
    queuedPrompts.push(queued.delivery)
    promptMetaByOrigin.set(queued.origin, { queued })
    deliveryReasons.set(queued.delivery.id, queued.reason)
  }

  for (const queuedW of priorQueue?.withdrawals ?? []) {
    const led = rt.rules.get(queuedW.ruleId)
    if (!led || led.active || led.knownText === undefined || isCompaction) continue
    queuedWithdrawals.push(queuedW.delivery)
    withdrawalMetaByOrigin.set(queuedW.origin, { queued: queuedW })
  }

  const incomingDeliveries: ServiceDelivery[] = []
  let preservationPlanned: CandidatePromptMeta["planned"]
  let preservationMoment: ServiceMoment | undefined
  let preservationMomentIndex: number | undefined
  let preservationDelivery: ServiceDelivery | undefined
  const includeContextMarks = request.includeContextMarks ?? true
  const selectedTotals = planned.groups.map(() => ({ selectedBytes: 0, selectedCount: 0 }))
  const noteSelected = (groupIndex: number, text: string): void => {
    const bucket = selectedTotals[groupIndex]
    if (!bucket) return
    const measured = includeContextMarks ? text : stripContextMarks(text)
    bucket.selectedBytes += utf8Bytes(measured)
    bucket.selectedCount += 1
  }

  for (const item of planned.plannedWithdrawals) {
    const origin = deliveryOriginOf(item.delivery.id)
    const alreadyQueued = withdrawalMetaByOrigin.has(origin)
    incomingDeliveries.push(item.delivery)
    if (!alreadyQueued) noteSelected(item.momentIndex, item.delivery.text)
    withdrawalMetaByOrigin.set(origin, {
      planned: item.planned,
      moment: item.moment,
      momentIndex: item.momentIndex,
      queued: {
        id: item.delivery.id,
        origin,
        ruleId: item.planned.instruction.id,
        owner: item.delivery.owner,
        label: item.delivery.label,
        delivery: item.delivery,
        withdrawal: item.withdrawal,
        end: item.planned.end,
        clearKnowledge: item.planned.clearKnowledge,
      },
    })
  }

  for (const item of planned.plannedDeliveries) {
    if (item.delivery.id === COMPACTION_PRESERVATION_ID) {
      preservationPlanned = item.planned
      preservationMoment = item.moment
      preservationMomentIndex = item.momentIndex
      preservationDelivery = item.delivery
      incomingDeliveries.push(item.delivery)
      noteSelected(item.momentIndex, item.delivery.text)
      continue
    }
    const origin = deliveryOriginOf(item.delivery.id)
    const existing = promptMetaByOrigin.get(origin)
    const alreadyQueuedUnchanged = existing !== undefined && existing.queued.fullTextDigest === item.fullTextDigest
    const keepReason = alreadyQueuedUnchanged ? existing.queued.reason : item.reason
    incomingDeliveries.push(item.delivery)
    if (!alreadyQueuedUnchanged) noteSelected(item.momentIndex, item.delivery.text)
    deliveryReasons.set(item.delivery.id, keepReason)
    const deliveryEffect = item.planned.record.deliveryEffect
    promptMetaByOrigin.set(origin, {
      planned: item.planned,
      moment: item.moment,
      momentIndex: item.momentIndex,
      queued: {
        id: item.delivery.id,
        origin,
        ruleId: item.planned.instruction.id,
        owner: item.delivery.owner,
        label: item.delivery.label,
        delivery: item.delivery,
        fullTextDigest: item.fullTextDigest,
        reason: keepReason,
        recordsKnowledge: item.planned.recordsKnowledge,
        ...(deliveryEffect ? { deliveryEffect } : {}),
      },
    })
  }

  const lastGroupIndex = Math.max(0, planned.groups.length - 1)
  for (const notif of notifications) {
    const origin = deliveryOriginOf(notif.id)
    incomingDeliveries.push(notif)
    noteSelected(lastGroupIndex, notif.text)
    deliveryReasons.set(notif.id, "activation")
    promptMetaByOrigin.set(origin, {
      queued: {
        id: notif.id,
        origin,
        ruleId: notif.id,
        owner: notif.owner,
        label: notif.label,
        delivery: notif,
        fullTextDigest: digestText(notif.text),
        reason: "activation",
        recordsKnowledge: false,
        isNotification: true,
      },
    })
  }

  return {
    activeRuleIds,
    queuedPrompts,
    queuedWithdrawals,
    incomingDeliveries,
    promptMetaByOrigin,
    withdrawalMetaByOrigin,
    deliveryReasons,
    newlySelectedByGroup: selectedTotals,
    ...(preservationPlanned ? { preservationPlanned } : {}),
    ...(preservationMoment ? { preservationMoment } : {}),
    ...(preservationMomentIndex !== undefined ? { preservationMomentIndex } : {}),
    ...(preservationDelivery ? { preservationDelivery } : {}),
  }
}

/** Format wire `ServiceEventAnswer` slices and `ServiceHandoffPlan` from a completed composition. */
export function formatHandoffAnswerPayload(input: {
  readonly eventId: string
  readonly epoch: number
  readonly observeOnly: boolean
  readonly hasActions: boolean
  readonly composition: CompositionResult
  readonly compactionDirectiveText?: string
  readonly preservationDelivery?: ServiceDelivery
  readonly withdrawalMetaByOrigin: ReadonlyMap<string, CandidateWithdrawalMeta>
  readonly incomingMissing: readonly ServiceMissing[]
}): {
  readonly deliveries: readonly ServiceDelivery[]
  readonly missing: readonly ServiceMissing[]
  readonly withdrawals: readonly ServiceWithdrawal[]
  readonly handoff: ServiceHandoffPlan
} {
  const { eventId, epoch, observeOnly, hasActions, composition, compactionDirectiveText, preservationDelivery } = input
  const handoff: ServiceHandoffPlan = {
    eventId,
    epoch,
    sayText: observeOnly ? "" : composition.text,
    ...(compactionDirectiveText !== undefined ? { compactionDirectiveText } : {}),
    placedPrompts: observeOnly
      ? []
      : composition.placedPrompts.map((p) => ({
          id: p.id,
          origin: p.origin,
          owner: p.owner,
          label: p.label,
          form: p.form,
          text: p.text,
          bytes: p.bytes,
          ...(p.source !== undefined ? { source: p.source } : {}),
        })),
    placedWithdrawals: observeOnly
      ? []
      : composition.placedWithdrawals.map((w) => ({
          id: w.id,
          origin: w.origin,
          owner: w.owner,
          label: w.label,
          text: w.text,
          bytes: w.bytes,
        })),
    dispositions: observeOnly ? [] : composition.dispositions,
    deferredOrigins: observeOnly ? [] : composition.remainingQueue.map((item) => item.origin),
    missingReasons: observeOnly
      ? []
      : [...new Set([...input.incomingMissing, ...composition.placedReports].map((report) => report.reason))],
    awaitsConfirmation: hasActions,
  }

  const deliveries: ServiceDelivery[] = observeOnly
    ? []
    : [
        ...(preservationDelivery ? [preservationDelivery] : []),
        ...composition.placedPrompts.map((p) => ({
          id: p.id,
          owner: p.owner,
          label: p.label,
          form: p.form,
          text: p.text,
          ...(p.brief !== undefined ? { brief: p.brief } : {}),
          ...(p.source !== undefined ? { source: p.source } : {}),
          ...(p.scope !== undefined ? { scope: p.scope } : {}),
          ...(p.priority !== undefined ? { priority: p.priority } : {}),
          ...(p.metadata !== undefined ? { metadata: p.metadata } : {}),
        })),
        ...composition.placedWithdrawals.map((w) => ({
          id: w.id,
          owner: w.owner,
          label: w.label,
          form: "withdrawal" as const,
          text: w.text,
        })),
      ]

  const withdrawals: ServiceWithdrawal[] = observeOnly
    ? []
    : composition.placedWithdrawals.map((w) => {
        const meta = input.withdrawalMetaByOrigin.get(w.origin)
        return meta?.queued.withdrawal ?? { id: w.id, owner: w.owner, text: w.text, reason: "not-belonging" }
      })

  return {
    deliveries,
    missing: observeOnly ? [] : composition.placedReports,
    withdrawals,
    handoff,
  }
}
