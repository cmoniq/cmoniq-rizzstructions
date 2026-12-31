/**
 * Two-phase commit, rollback, and sink execution for the unified per-session ledger.
 *
 * Separating commit operations from `planUnifiedStep` guarantees that delivery knowledge
 * (`fires`, `knownText`, `lastTurnFired`, `emissionStatus`) and withdrawal forgetting are only
 * written after a sink or host handoff confirms actual emission.
 */

import { forgetWithdrawnText, noteHeldText } from "./known-text.js"
import { freshLedger, type EmissionStatus, type KnownForm, type RuleSessionLedger, type SessionRuntime } from "./ledger.js"
import type {
  ConditionalInstruction,
  DeliveredInstruction,
  DeliverySink,
  EvaluationOutcome,
  InstructionContext,
  InstructionEvent,
  TraceEntry,
} from "./types.js"
import type { WindowEnd } from "./lifecycle-policy.js"

/** Relevance fields snapshot used to roll back a first-time activation if emission fails. */
export interface LedgerRelevanceSnapshot {
  readonly active: boolean
  readonly expired: boolean
  readonly activatedTurn: number
  readonly onlyNamed: boolean
  readonly activatedOutsideScope: boolean | undefined
  readonly isIdle: boolean
}

/** A due delivery produced by `planUnifiedStep`; delivery knowledge is NOT committed yet. */
export interface PlannedDelivery {
  readonly instruction: ConditionalInstruction
  readonly record: DeliveredInstruction
  /** Full-form text whose digest becomes `knownText` upon confirmed emission. */
  readonly fullText: string
  /** Whether emitting this delivery establishes held knowledge in the session context. */
  readonly recordsKnowledge: boolean
  readonly turn: number
  readonly openedInStep: boolean
  readonly previousRelevance: LedgerRelevanceSnapshot
  readonly onCommitted?: () => void
}

/** A due withdrawal notice produced by `planUnifiedStep`; `knownText` is NOT cleared yet. */
export interface PlannedWithdrawal {
  readonly instruction: ConditionalInstruction
  readonly end: WindowEnd
  readonly record: DeliveredInstruction
  readonly clearKnowledge: boolean
}

/** The uncommitted plan returned by `planUnifiedStep`. */
export interface UnifiedStepPlan {
  readonly event: InstructionEvent
  readonly observeOnly: boolean
  readonly step: number
  readonly beforeActiveIds: ReadonlySet<string>
  readonly afterActiveIds: ReadonlySet<string>
  readonly withdrawals: readonly PlannedWithdrawal[]
  readonly deliveries: readonly PlannedDelivery[]
  readonly traces: readonly TraceEntry[]
}

/** Obtain or lazily create the ledger entry for `ruleId` in `rt`. */
export function ledgerEntryOf(rt: SessionRuntime, ruleId: string): RuleSessionLedger {
  let entry = rt.rules.get(ruleId)
  if (!entry) {
    entry = freshLedger()
    rt.rules.set(ruleId, entry)
  }
  return entry
}

/** Active rule ids recorded on a session runtime, preserving ledger insertion order. */
export function activeIdsOfRuntime(rt: SessionRuntime): Set<string> {
  const ids = new Set<string>()
  for (const [id, ledger] of rt.rules) {
    if (ledger.active) ids.add(id)
  }
  return ids
}

/** Snapshot the relevance fields of a ledger entry prior to a step transition. */
export function snapshotRelevance(led: RuleSessionLedger): LedgerRelevanceSnapshot {
  return {
    active: led.active,
    expired: led.expired,
    activatedTurn: led.activatedTurn,
    onlyNamed: led.onlyNamed,
    activatedOutsideScope: led.activatedOutsideScope,
    isIdle: led.isIdle,
  }
}

/** Restore the relevance fields of a ledger entry from a prior snapshot. */
export function restoreRelevance(led: RuleSessionLedger, snap: LedgerRelevanceSnapshot): void {
  led.active = snap.active
  led.expired = snap.expired
  led.activatedTurn = snap.activatedTurn
  led.onlyNamed = snap.onlyNamed
  led.activatedOutsideScope = snap.activatedOutsideScope
  led.isIdle = snap.isIdle
}

/** Commit one planned delivery after the sink or host handoff confirms emission. */
export function commitPlannedDelivery(
  rt: SessionRuntime,
  planned: PlannedDelivery,
  options: { readonly emittedForm?: KnownForm | "nudge"; readonly recordsKnowledge?: boolean; readonly emissionStatus?: EmissionStatus } = {},
): void {
  const led = ledgerEntryOf(rt, planned.instruction.id)
  led.fires += 1
  led.lastFiredAt = planned.record.at
  led.lastTurnFired = planned.turn
  const shouldRecord = options.recordsKnowledge ?? planned.recordsKnowledge
  if (shouldRecord) {
    const form: KnownForm = options.emittedForm === "brief" ? "brief" : "full"
    noteHeldText(led, planned.fullText, { form, emissionStatus: options.emissionStatus ?? "confirmed" })
  }
  planned.onCommitted?.()
}

/** Roll back a planned first-time activation when emission fails or cannot be carried. */
export function rollbackPlannedDelivery(rt: SessionRuntime, planned: PlannedDelivery): void {
  const led = rt.rules.get(planned.instruction.id)
  if (!led || led.fires > 0) return
  restoreRelevance(led, planned.previousRelevance)
}

/** Commit one planned withdrawal after the sink or host handoff confirms the notice was carried. */
export function commitPlannedWithdrawal(rt: SessionRuntime, planned: PlannedWithdrawal): void {
  const led = rt.rules.get(planned.instruction.id)
  if (!led) return
  if (planned.clearKnowledge) forgetWithdrawnText(led)
}

async function deliverToSink(
  instruction: ConditionalInstruction,
  text: string,
  form: string,
  sink: DeliverySink,
): Promise<boolean> {
  if (!sink.pushTranscript) return false
  await sink.pushTranscript(text, { harness: instruction.owner, instruction: instruction.id, form })
  return true
}

/** Deliver every planned withdrawal and delivery through `sink`, committing strictly after success. */
export async function executePlannedStep(
  plan: UnifiedStepPlan,
  rt: SessionRuntime,
  ctx: InstructionContext,
  sink: DeliverySink,
  callbacks: {
    readonly recordTrace?: (entry: TraceEntry) => void
    readonly notifyDeliver?: (record: DeliveredInstruction) => void
  } = {},
): Promise<EvaluationOutcome> {
  const traces: TraceEntry[] = [...plan.traces]
  const delivered: DeliveredInstruction[] = []
  const emitTrace = (entry: TraceEntry): void => {
    traces.push(entry)
    callbacks.recordTrace?.(entry)
  }
  for (const entry of plan.traces) callbacks.recordTrace?.(entry)

  for (const planned of plan.withdrawals) {
    try {
      const sent = await deliverToSink(planned.instruction, planned.record.text, "withdrawal", sink)
      if (!sent) {
        emitTrace({ at: ctx.now, sessionID: ctx.sessionID, ruleId: planned.instruction.id, owner: planned.instruction.owner, event: ctx.event, action: "skipped", reason: "transcript-unavailable" })
        continue
      }
      commitPlannedWithdrawal(rt, planned)
      delivered.push(planned.record)
    } catch (err) {
      emitTrace({ at: ctx.now, sessionID: ctx.sessionID, ruleId: planned.instruction.id, owner: planned.instruction.owner, event: ctx.event, action: "error", reason: err instanceof Error ? err.message : String(err) })
    }
  }

  for (const planned of plan.deliveries) {
    try {
      const sent = await deliverToSink(planned.instruction, planned.record.text, planned.record.form, sink)
      if (!sent) {
        rollbackPlannedDelivery(rt, planned)
        emitTrace({ at: ctx.now, sessionID: ctx.sessionID, ruleId: planned.instruction.id, owner: planned.instruction.owner, event: ctx.event, action: "skipped", reason: "transcript-unavailable" })
        continue
      }
      commitPlannedDelivery(rt, planned)
      delivered.push(planned.record)
      emitTrace({ at: ctx.now, sessionID: ctx.sessionID, ruleId: planned.instruction.id, owner: planned.instruction.owner, event: ctx.event, action: "fired", detail: `${planned.record.form}:${planned.record.reason}` })
      callbacks.notifyDeliver?.(planned.record)
    } catch (err) {
      rollbackPlannedDelivery(rt, planned)
      emitTrace({ at: ctx.now, sessionID: ctx.sessionID, ruleId: planned.instruction.id, owner: planned.instruction.owner, event: ctx.event, action: "error", reason: err instanceof Error ? err.message : String(err) })
    }
  }

  return { deliveries: delivered, traces, step: plan.step, beforeActiveIds: plan.beforeActiveIds, afterActiveIds: activeIdsOfRuntime(rt) }
}
