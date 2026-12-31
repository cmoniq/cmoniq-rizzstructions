/**
 * Unified per-session ledger and two-phase due-decision core.
 *
 * Decides eligibility, activation, expiry, inactivity (idle skill pruning), compaction recovery,
 * and catalogue refresh cleanup for every catalogue entry (rules, reminders, instructions, and
 * skills from playbook, rizzplay, or built-ins) through one state machine.
 */

import { forgetHeldTexts, forgetWithdrawnText, isHeldByContext } from "./known-text.js"
import type { RuleSessionLedger, SessionRuntime } from "./ledger.js"
import {
  decideUnifiedDelivery,
  decideWindowClose,
  detectWindowEnd,
  extractStepFacts,
  isIdlePrunableSkill,
  isNamedByFocus,
  isUnifiedStepEvent,
  matchesInstructionTrigger,
  matchesMomentTrigger,
  type ExpiryPolicyMode,
  type UnifiedActivation,
  type WindowEnd,
} from "./lifecycle-policy.js"
import { eventList, matchesEnvFilter, resolvePromptForms, selectPromptForm, type PromptFacts } from "./prompt.js"
import {
  activeIdsOfRuntime,
  commitPlannedDelivery,
  commitPlannedWithdrawal,
  executePlannedStep,
  ledgerEntryOf,
  restoreRelevance,
  rollbackPlannedDelivery,
  snapshotRelevance,
  type LedgerRelevanceSnapshot,
  type PlannedDelivery,
  type PlannedWithdrawal,
  type UnifiedStepPlan,
} from "./session-ledger-commit.js"
import { terraformText } from "./terraform.js"
import type {
  ConditionalInstruction,
  DeliveredInstruction,
  DeliverySink,
  EvaluationOutcome,
  InstructionContext,
  InstructionEvent,
  TraceEntry,
} from "./types.js"

export {
  activeIdsOfRuntime,
  commitPlannedDelivery,
  commitPlannedWithdrawal,
  executePlannedStep,
  rollbackPlannedDelivery,
  type LedgerRelevanceSnapshot,
  type PlannedDelivery,
  type PlannedWithdrawal,
  type UnifiedStepPlan,
}

/** Inputs to `planUnifiedStep` for evaluating one event against one session runtime. */
export interface PlanUnifiedStepInput {
  readonly rt: SessionRuntime
  readonly ctx: InstructionContext
  readonly event: InstructionEvent
  /** Full current catalogue registered for this session (not pre-filtered to `event`). */
  readonly rules: readonly ConditionalInstruction[]
  readonly machineEnv: readonly string[]
  readonly observeOnly: boolean
  readonly expiryPolicyMode?: ExpiryPolicyMode
  readonly ledgerOf?: (ruleId: string) => RuleSessionLedger
}

/** Inputs to `executeUnifiedStep` for running planning + sink delivery + commit atomically. */
export interface ExecuteUnifiedStepInput extends PlanUnifiedStepInput {
  readonly sink: DeliverySink
  readonly recordTrace?: (entry: TraceEntry) => void
  readonly notifyDeliver?: (record: DeliveredInstruction) => void
}

/** Prune waiting skills idle since the prior compaction unless pinned by focus (SRQ-RIZ-103). */
function pruneIdleWaitingSkills(
  rules: readonly ConditionalInstruction[],
  ledgerOf: (ruleId: string) => RuleSessionLedger,
  facts: PromptFacts,
  ctx: InstructionContext,
  traces: TraceEntry[],
): void {
  for (const instruction of rules) {
    if (!isIdlePrunableSkill(instruction)) continue
    const led = ledgerOf(instruction.id)
    const isUnneeded = led.active && led.isIdle && !isNamedByFocus(instruction, facts)
    led.isIdle = true
    if (!isUnneeded) continue
    led.active = false
    led.onlyNamed = false
    led.activatedOutsideScope = undefined
    forgetWithdrawnText(led)
    traces.push({ at: ctx.now, sessionID: ctx.sessionID, ruleId: instruction.id, owner: instruction.owner, event: ctx.event, action: "withdrawn", reason: "compaction" })
  }
}

/** Remove stale ledger entries whose rule ids disappeared from the refreshed catalogue. */
function pruneDeletedCatalogueEntries(
  rt: SessionRuntime,
  rules: readonly ConditionalInstruction[],
  ctx: InstructionContext,
  traces: TraceEntry[],
): void {
  const currentIds = new Set(rules.map((instruction) => instruction.id))
  for (const [ruleId, led] of [...rt.rules.entries()]) {
    if (currentIds.has(ruleId)) continue
    if (led.active) {
      traces.push({ at: ctx.now, sessionID: ctx.sessionID, ruleId, owner: led.lastOwner ?? "unknown", event: ctx.event, action: "withdrawn", reason: "deleted" })
    }
    rt.rules.delete(ruleId)
  }
}

function closeEntryWindow(
  instruction: ConditionalInstruction,
  led: RuleSessionLedger,
  ctx: InstructionContext,
  facts: PromptFacts,
  end: WindowEnd,
  mode: ExpiryPolicyMode,
  withdrawals: PlannedWithdrawal[],
  traces: TraceEntry[],
): void {
  const decision = decideWindowClose(instruction, led, facts, end, mode)
  led.active = false
  led.onlyNamed = false
  led.activatedOutsideScope = undefined
  if (decision.markExpired) led.expired = true

  if (decision.close === "rollover") {
    traces.push({ at: ctx.now, sessionID: ctx.sessionID, ruleId: instruction.id, owner: instruction.owner, event: ctx.event, action: "withdrawn", reason: `${end}:rollover` })
    return
  }
  if (decision.close === "silent" || !decision.emitNotice) {
    if (decision.clearKnowledge) forgetWithdrawnText(led)
    traces.push({ at: ctx.now, sessionID: ctx.sessionID, ruleId: instruction.id, owner: instruction.owner, event: ctx.event, action: "withdrawn", reason: end })
    return
  }

  const text = terraformText(instruction.id, instruction.label)
  withdrawals.push({
    instruction,
    end,
    clearKnowledge: decision.clearKnowledge,
    record: {
      sessionID: ctx.sessionID,
      ruleId: instruction.id,
      owner: instruction.owner,
      label: instruction.label,
      surface: instruction.surface ?? "sidebar",
      event: ctx.event,
      form: "withdrawal",
      text,
      summary: text,
      at: ctx.now,
    },
  })
  traces.push({ at: ctx.now, sessionID: ctx.sessionID, ruleId: instruction.id, owner: instruction.owner, event: ctx.event, action: "withdrawn", reason: end })
}

function activateEntry(
  instruction: ConditionalInstruction,
  led: RuleSessionLedger,
  rt: SessionRuntime,
  facts: PromptFacts,
  inOwnScope: boolean,
): UnifiedActivation {
  if (led.expired) return { isActive: false, hasOpened: false, matches: false, comesAgain: false }
  const matches = matchesInstructionTrigger(instruction, facts)
  const named = isNamedByFocus(instruction, facts)
  const hasOpened = !led.active
  if (hasOpened) {
    if (instruction.trigger && !matches && !named) {
      return { isActive: false, hasOpened: false, matches: false, comesAgain: false }
    }
    led.active = true
    led.onlyNamed = instruction.trigger !== undefined ? !matches : !inOwnScope && named
    led.activatedOutsideScope = !inOwnScope && named ? true : undefined
    led.activatedTurn = rt.turn
  } else if (matches) {
    led.onlyNamed = false
  }
  if (matches) led.isIdle = false
  return { isActive: true, hasOpened, matches, comesAgain: matchesMomentTrigger(instruction, facts) }
}

/**
 * Evaluate eligibility, activation, expiry, idle pruning, and recovery for one event without
 * committing delivery effects (`fires`, `knownText`, `lastTurnFired`, or withdrawal forgetting).
 */
export async function planUnifiedStep(input: PlanUnifiedStepInput): Promise<UnifiedStepPlan> {
  const { rt, ctx, event, rules, machineEnv, observeOnly } = input
  const mode: ExpiryPolicyMode = input.expiryPolicyMode ?? "explicit-ongoing"
  const ledgerOf = input.ledgerOf ?? ((ruleId: string) => ledgerEntryOf(rt, ruleId))
  const { sessionID, now } = ctx
  const beforeActiveIds = activeIdsOfRuntime(rt)
  const facts = extractStepFacts(ctx, machineEnv)
  const matching = rules.filter((instruction) => eventList(instruction.on).includes(event))
  const traces: TraceEntry[] = []
  const withdrawals: PlannedWithdrawal[] = []
  const deliveries: PlannedDelivery[] = []

  if (isUnifiedStepEvent(event)) rt.steps += 1
  if (event === "compaction") forgetHeldTexts(rt.rules)
  if (observeOnly) {
    if (event === "compaction") rt.pendingCompaction = true
    for (const instruction of matching) {
      if (instruction.surface === "silent" && instruction.when) await instruction.when(ctx)
    }
    return { event, observeOnly: true, step: rt.steps, beforeActiveIds, afterActiveIds: activeIdsOfRuntime(rt), withdrawals, deliveries, traces }
  }
  if (event === "session.deleted") {
    for (const instruction of matching) {
      if (!instruction.when) continue
      try {
        await instruction.when(ctx)
      } catch (err) {
        traces.push({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "error", reason: err instanceof Error ? err.message : String(err) })
      }
    }
    return { event, observeOnly: false, step: rt.steps, beforeActiveIds, afterActiveIds: activeIdsOfRuntime(rt), withdrawals, deliveries, traces }
  }

  const flushPendingCompaction = rt.pendingCompaction === true && event !== "compaction.before"
  if (event === "compaction" || flushPendingCompaction) {
    rt.pendingCompaction = undefined
    pruneIdleWaitingSkills(event === "compaction" ? matching : rules, ledgerOf, facts, ctx, traces)
  }
  pruneDeletedCatalogueEntries(rt, rules, ctx, traces)

  // Pass 1: evaluate scope predicates and close ended windows before opening new ones.
  const evaluated = new Map<string, { readonly applies: boolean; readonly inOwnScope: boolean }>()
  for (const instruction of matching) {
    const led = ledgerOf(instruction.id)
    led.matches += 1
    led.lastOwner = instruction.owner
    led.lastLabel = instruction.label
    if (!matchesEnvFilter(instruction.env, machineEnv)) {
      traces.push({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "env-mismatch" })
      continue
    }
    let inOwnScope = true
    try {
      inOwnScope = instruction.when ? Boolean(await instruction.when(ctx)) : true
    } catch (err) {
      traces.push({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "error", reason: err instanceof Error ? err.message : String(err) })
      continue
    }
    const applies = inOwnScope || isNamedByFocus(instruction, facts) || (led.active && !led.onlyNamed && led.activatedOutsideScope === true)
    evaluated.set(instruction.id, { applies, inOwnScope })
    if (!applies) {
      if (led.active) closeEntryWindow(instruction, led, ctx, facts, "when=false", mode, withdrawals, traces)
      else traces.push({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "when=false" })
      continue
    }
    if (inOwnScope && led.activatedOutsideScope) {
      led.activatedOutsideScope = undefined
      if (!instruction.trigger) led.onlyNamed = false
    }
    const end = led.active ? detectWindowEnd(instruction, led, rt, facts, inOwnScope) : undefined
    if (end) closeEntryWindow(instruction, led, ctx, facts, end, mode, withdrawals, traces)
  }

  // Pass 2: activate eligible entries and plan due deliveries without committing delivery effects.
  for (const instruction of matching) {
    const state = evaluated.get(instruction.id)
    if (!state?.applies) continue
    const led = ledgerOf(instruction.id)
    const previousRelevance = snapshotRelevance(led)
    const activation = activateEntry(instruction, led, rt, facts, state.inOwnScope)
    if (!activation.isActive) {
      traces.push({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: instruction.trigger ? "not-triggered" : "expired" })
      continue
    }
    try {
      const rendered = instruction.render ? await instruction.render(ctx) : undefined
      if (instruction.render && !rendered) {
        if (led.fires === 0) restoreRelevance(led, previousRelevance)
        traces.push({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "render-empty" })
        continue
      }
      const forms = resolvePromptForms(rendered?.forms ?? instruction.forms, instruction.id)
      const decision = decideUnifiedDelivery(instruction, led, activation, isHeldByContext(led, forms.full), rt.turn)
      if (!decision) {
        traces.push({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "held" })
        continue
      }
      const text = selectPromptForm(forms, decision.form, instruction.id)
      deliveries.push({
        instruction,
        fullText: forms.full,
        recordsKnowledge: decision.form === "full" && event !== "compaction.before",
        turn: rt.turn,
        openedInStep: activation.hasOpened,
        previousRelevance,
        ...(rendered?.onCommitted ? { onCommitted: rendered.onCommitted } : {}),
        record: {
          sessionID,
          ruleId: instruction.id,
          owner: instruction.owner,
          label: instruction.label,
          surface: instruction.surface ?? "sidebar",
          event,
          form: decision.form,
          reason: decision.reason,
          text,
          brief: forms.brief,
          ...(rendered?.source ? { source: rendered.source } : {}),
          summary: rendered?.summary ?? text.slice(0, 160),
          detail: rendered?.detail,
          ...(rendered?.compact ? { compact: true } : {}),
          ...(rendered?.deliveryEffect ? { deliveryEffect: rendered.deliveryEffect } : {}),
          at: now,
        },
      })
    } catch (err) {
      if (led.fires === 0) restoreRelevance(led, previousRelevance)
      traces.push({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "error", reason: err instanceof Error ? err.message : String(err) })
    }
  }

  return { event, observeOnly: false, step: rt.steps, beforeActiveIds, afterActiveIds: activeIdsOfRuntime(rt), withdrawals, deliveries, traces }
}

/** Execute one unified step against a live `DeliverySink`, committing strictly after sink success. */
export async function executeUnifiedStep(input: ExecuteUnifiedStepInput): Promise<EvaluationOutcome> {
  const plan = await planUnifiedStep(input)
  return executePlannedStep(plan, input.rt, input.ctx, input.sink, {
    recordTrace: input.recordTrace,
    notifyDeliver: input.notifyDeliver,
  })
}
