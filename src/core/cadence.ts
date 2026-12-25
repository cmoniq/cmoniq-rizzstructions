import {
  PROMPT_FORM_KINDS,
  PROMPT_PRIORITY_WEIGHTS,
  everyNForm,
  matchesPromptCondition,
  matchesPromptTrigger,
  type PromptCadence,
  type PromptFacts,
  type PromptFormKind,
  type PromptPriority,
} from "./prompt.js"
import { ZERO_MIN_STEPS, type AttentionBudget, type MinSteps } from "./budget.js"
import { FOCUS_STATE_NAMESPACE, type FocusState } from "./focus.js"
import { openRequestTexts } from "./open-requests.js"
import type { RuleSessionLedger, SessionRuntime } from "./ledger.js"
import type { InstructionContext, ConditionalInstruction, InstructionEvent } from "./types.js"
import type { WindowEnd } from "./withdrawal.js"

/** Why a prompt speaks in a step. */
export type CadenceReason = "activation" | "trigger" | "compaction" | "budget" | "every-n"

/** The events that count as a step of a session: a prompt or a tool call. */
const STEP_EVENTS = new Set<string>(["prompt", "tool.after"])

/** Whether the event counts as a step of the session, which the cadence and the budget count. */
export function isStepEvent(event: InstructionEvent): boolean {
  return STEP_EVENTS.has(event)
}

/** The priority a prompt has when it says nothing about its priority. */
export const DEFAULT_PRIORITY: PromptPriority = "normal"

/** A prompt of a session that is active, with the weight it holds in the budget. */
export interface ActivePrompt {
  readonly id: string
  readonly priority: PromptPriority
}

/** What the activation window of a prompt decides in one step. */
export type Activation =
  | { readonly kind: "quiet" }
  | { readonly kind: "paced" }
  | { readonly kind: "speak"; readonly reason: CadenceReason }

/**
 * The facts of the moment, as the conditions of a prompt read them.
 *
 * The prompt of the moment falls back to the prompt of the session: a moment that carries no
 * prompt of its own — a tool call — still belongs to the work the session was asked to do,
 * and a condition on the words of that work still answers to it.
 */
export function factsOf(ctx: InstructionContext, env: readonly string[]): PromptFacts {
  const payload = ctx.payload as Record<string, unknown>
  const contract = ctx.state<{ phase?: string }>("contract")
  const scope = ctx.state<{ lastPrompt?: string }>("target")
  return {
    tool: typeof payload.tool === "string" ? payload.tool : undefined,
    path: typeof payload.path === "string" ? payload.path : undefined,
    command: typeof payload.command === "string" ? payload.command : undefined,
    output: typeof payload.output === "string" ? payload.output : undefined,
    prompt: typeof payload.text === "string" ? payload.text : scope?.lastPrompt,
    requests: openRequestTexts(contract),
    contractPhase: contract?.phase,
    abilities: ctx.state<FocusState>(FOCUS_STATE_NAMESPACE)?.abilities,
    env,
  }
}

/** The prompts of the session that are active, with the weight they hold in the budget. */
export function activePrompts(rules: Iterable<ConditionalInstruction>, rt: SessionRuntime): ActivePrompt[] {
  const active: ActivePrompt[] = []
  for (const instruction of rules) {
    const ledger = rt.rules.get(instruction.id)
    if (!ledger?.active) continue
    active.push({ id: instruction.id, priority: instruction.priority ?? "normal" })
  }
  return active
}

/** Whether the focus of the session names the prompt. */
function namedByFocus(instruction: ConditionalInstruction, facts: PromptFacts): boolean {
  return instruction.ability !== undefined && (facts.abilities ?? []).includes(instruction.ability)
}

/**
 * The activation window of a prompt: does it speak now, and why.
 *
 * A prompt with a trigger starts inactive and waits for its condition, unless the focus names it;
 * a prompt without one belongs to its scope for as long as the scope lasts. A prompt whose window
 * is over does not come back.
 */
export function decideActivation(
  instruction: ConditionalInstruction,
  led: RuleSessionLedger,
  rt: SessionRuntime,
  facts: PromptFacts,
): Activation {
  if (led.expired) return { kind: "quiet" }
  const triggered = instruction.trigger ? matchesPromptTrigger(instruction.trigger, facts) : false
  if (!led.active) {
    if (instruction.trigger && !triggered && !namedByFocus(instruction, facts)) return { kind: "quiet" }
    led.active = true
    led.onlyNamed = instruction.trigger !== undefined && !triggered
    led.activatedTurn = rt.turn
    led.steps = 1
    if (instruction.trigger) led.triggerTurn = rt.turn
    return { kind: "speak", reason: "activation" }
  }
  if (triggered) led.onlyNamed = false
  // An open request opens a window and does not say again what it brought: it is no moment of the
  // work, it holds until the request is closed.
  const comesAgain = instruction.trigger && matchesPromptTrigger(instruction.trigger, { ...facts, requests: [] })
  if (comesAgain && led.triggerTurn !== rt.turn) {
    led.triggerTurn = rt.turn
    return { kind: "speak", reason: "trigger" }
  }
  return { kind: "paced" }
}

/** Whether only the focus kept the prompt in the session, and names it no longer. */
function droppedByFocus(instruction: ConditionalInstruction, led: RuleSessionLedger, facts: PromptFacts): boolean {
  if (!led.onlyNamed || namedByFocus(instruction, facts)) return false
  return !instruction.trigger || !matchesPromptTrigger(instruction.trigger, facts)
}

/**
 * Whether the activation window of an active prompt ran out.
 *
 * A prompt without an explicit window belongs to its scope until the scope ends; a prompt with a
 * trigger may open a new window when the trigger matches again.
 */
function windowRanOut(
  instruction: ConditionalInstruction,
  led: RuleSessionLedger,
  rt: SessionRuntime,
  facts: PromptFacts,
): boolean {
  if (!instruction.until) return false
  if (instruction.until === "step-end") return true
  if (instruction.until === "turn-end") return rt.turn > led.activatedTurn
  if (instruction.until === "scope-end") return false
  return matchesPromptCondition(instruction.until, facts)
}

/** Why the activation window of an active prompt ends in this step; undefined while it stays open. */
export function windowEnd(
  instruction: ConditionalInstruction,
  led: RuleSessionLedger,
  rt: SessionRuntime,
  facts: PromptFacts,
): WindowEnd | undefined {
  if (droppedByFocus(instruction, led, facts)) return "focus"
  return windowRanOut(instruction, led, rt, facts) ? "until" : undefined
}

/**
 * The credit every active prompt earns in one step.
 *
 * The credit of the step is shared by the weights of the priorities, and a form keeps at most the
 * credit of one injection: a form that hoards the credit of many steps would spend the budget of
 * many steps in one step.
 */
export function earnStep(
  ledgers: Map<string, RuleSessionLedger>,
  prompts: readonly ActivePrompt[],
  budget: AttentionBudget,
): void {
  const totalWeight = prompts.reduce((sum, prompt) => sum + PROMPT_PRIORITY_WEIGHTS[prompt.priority], 0)
  if (totalWeight <= 0) return
  const perStepBudget = budget.tokensPerWindow / budget.windowSteps
  for (const prompt of prompts) {
    const ledger = ledgers.get(prompt.id)
    if (!ledger) continue
    const share = PROMPT_PRIORITY_WEIGHTS[prompt.priority] / totalWeight
    const perStep = perStepBudget * share
    for (const form of PROMPT_FORM_KINDS) {
      const earned = Math.min(ledger.account[form] + perStep * budget.formSplit[form], ledger.lengths[form])
      ledger.account[form] = earned
    }
  }
}

/** Deterministic phase offset in `[0, interval)` so items activated together do not collide in lockstep. */
export function staggerOffset(id: string, interval: number): number {
  if (interval <= 1) return 0
  let hash = 2166136261
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % interval
}

/** Whether append-only step spacing permits delivering `form` at session `step`. */
export function spacingSatisfied(
  lastAny: number,
  lastBriefOrFull: number,
  lastFull: number,
  step: number,
  form: PromptFormKind,
  minSteps: MinSteps,
): boolean {
  if (lastAny >= 0 && step - lastAny < minSteps.nudge) return false
  if (form === "nudge") return true
  if (form === "brief") return lastBriefOrFull < 0 || step - lastBriefOrFull >= minSteps.brief
  return lastFull < 0 || step - lastFull >= minSteps.full
}

/** The strongest form the account of a prompt covers, or undefined when it covers none. */
function affordableForm(
  ledger: RuleSessionLedger,
  step: number,
  minSteps: MinSteps,
): PromptFormKind | undefined {
  for (const form of PROMPT_FORM_KINDS) {
    const length = ledger.lengths[form]
    if (length <= 0) continue
    if (ledger.account[form] < length) continue
    if (!spacingSatisfied(ledger.lastDeliveredStep, ledger.lastBriefOrFullStep, ledger.lastFullStep, step, form, minSteps)) continue
    return form
  }
  return undefined
}

/** Charge a delivered form against the account, cascading downward so weaker forms never burst next step. */
export function chargeForm(ledger: RuleSessionLedger, form: PromptFormKind, step = 0, anchorOffset = 0): void {
  const anchor = step + anchorOffset
  ledger.account[form] = Math.max(0, ledger.account[form] - ledger.lengths[form])
  ledger.lastDeliveredStep = anchor
  if (form === "full") {
    ledger.account.brief = 0
    ledger.account.nudge = 0
    ledger.lastBriefOrFullStep = anchor
    ledger.lastFullStep = anchor
  } else if (form === "brief") {
    ledger.account.nudge = 0
    ledger.lastBriefOrFullStep = anchor
    if (ledger.lastFullStep < 0) ledger.lastFullStep = anchor
  }
}

/**
 * Empty the attention budget a prompt has earned.
 *
 * A compaction empties the context of the session: what the prompt has earned is gone with it,
 * and the budget of the prompt starts over with the steps that follow.
 */
function resetCadenceBudget(ledger: RuleSessionLedger): void {
  ledger.account.full = 0
  ledger.account.brief = 0
  ledger.account.nudge = 0
  ledger.lastDeliveredStep = -1
  ledger.lastBriefOrFullStep = -1
  ledger.lastFullStep = -1
}

/**
 * The budgets a compaction forgets.
 *
 * The summary dropped what the context held: the attention budget every prompt has earned is
 * gone with it, and the steps that follow earn a new one.
 */
export function resetCompactionBudgets(rules: ReadonlyMap<string, RuleSessionLedger>): void {
  for (const ledger of rules.values()) resetCadenceBudget(ledger)
}

/**
 * The events a compaction speaks: the moment before the compaction and the moment after it.
 *
 * A compaction empties the context of the session, so both moments belong to it: the one
 * before hands the summarizer its instructions, the one after brings the prompts back.
 */
export function isCompactionEvent(event: InstructionEvent): boolean {
  return event === "compaction" || event === "compaction.before"
}

/**
 * Whether an instruction is a text to work with: the rules of a scope, or a skill.
 *
 * The session gets such a text in full, once for every context. A reminder only speaks for its
 * moment, and it comes back by itself.
 */
export function isWorkingText(instruction: Pick<ConditionalInstruction, "id" | "ability">): boolean {
  return instruction.id.startsWith("rule:") || instruction.ability !== undefined
}

/**
 * The form a compaction speaks.
 *
 * The context that held the prompts is gone. After the compaction a text to work with comes back
 * in full, and the messages that follow share the texts between them. A reminder speaks its lean
 * form: only a critical one keeps its full form.
 */
function compactionForm(
  instruction: ConditionalInstruction,
  priority: PromptPriority,
  event: InstructionEvent,
): { readonly form: PromptFormKind; readonly reason: CadenceReason } {
  const returnsInFull = event === "compaction" && isWorkingText(instruction)
  return { form: returnsInFull || priority === "critical" ? "full" : "brief", reason: "compaction" }
}

/**
 * The form a rule speaks in a step.
 *
 * The activation window decides first — a prompt that must speak says the full form — then a
 * compaction takes its own form, then the cadence of the rule and the budget of the session
 * decide what is left.
 */
export function formOf(
  instruction: ConditionalInstruction,
  led: RuleSessionLedger,
  activation: Activation,
  event: InstructionEvent,
  step = 0,
  minSteps: MinSteps = ZERO_MIN_STEPS,
): { readonly form: PromptFormKind; readonly reason: CadenceReason } | undefined {
  if (activation.kind === "speak") return { form: "full", reason: activation.reason }
  const priority = instruction.priority ?? DEFAULT_PRIORITY
  if (isCompactionEvent(event)) return compactionForm(instruction, priority, event)
  const cadence = instruction.cadence ?? { kind: "budgeted" }
  if (cadence.kind === "every-n") {
    return everyNDecision(priority, cadence, led.steps)
  }
  const form = affordableForm(led, step, minSteps)
  return form ? { form, reason: "budget" } : undefined
}

/**
 * The form an every-n prompt speaks in this step.
 *
 * The prompt speaks every n steps; the form it speaks in rises with the multiples of the interval
 * that the priority of the prompt names.
 */
function everyNDecision(
  priority: PromptPriority,
  cadence: PromptCadence,
  steps: number,
): { readonly form: PromptFormKind; readonly reason: CadenceReason } | undefined {
  if (cadence.kind !== "every-n") return undefined
  const interval = Math.max(1, cadence.n)
  if (steps % interval !== 0) return undefined
  return { form: everyNForm(priority, steps / interval), reason: "every-n" }
}
