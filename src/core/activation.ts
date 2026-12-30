import { matchesPromptCondition, matchesPromptTrigger, type PromptFacts, type PromptFormKind } from "./prompt.js"
import { FOCUS_STATE_NAMESPACE, type FocusState } from "./focus.js"
import { openRequestTexts } from "./open-requests.js"
import type { RuleSessionLedger, SessionRuntime } from "./ledger.js"
import type { InstructionContext, ConditionalInstruction, InstructionEvent } from "./types.js"
import type { WindowEnd } from "./withdrawal.js"

/** Why a prompt speaks: it is new to the session, its trigger matched again, or a compaction dropped it. */
export type DeliveryReason = "activation" | "trigger" | "compaction"

/** The events that count as a step of a session: a message of the developer or a tool call. */
const STEP_EVENTS = new Set<string>(["prompt", "tool.after"])

/** Whether the event counts as a step of the session. */
export function isStepEvent(event: InstructionEvent): boolean {
  return STEP_EVENTS.has(event)
}

/** What the activation window of a prompt says at one moment. */
export interface Activation {
  /** Whether the prompt belongs to the session now. */
  readonly isActive: boolean
  /** Whether the window opened at this moment. */
  readonly hasOpened: boolean
  /** Whether the trigger matches now. */
  readonly matches: boolean
  /** Whether the moment itself matches the trigger, and not only a request that is still open. */
  readonly comesAgain: boolean
}

const INACTIVE: Activation = { isActive: false, hasOpened: false, matches: false, comesAgain: false }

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
  const changedPaths = Array.isArray(payload.changedPaths)
    ? payload.changedPaths.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
    : undefined
  const addedLines = Array.isArray(payload.addedLines)
    ? payload.addedLines.filter((entry): entry is string => typeof entry === "string")
    : undefined
  return {
    tool: typeof payload.tool === "string" ? payload.tool : undefined,
    path: typeof payload.path === "string" ? payload.path : undefined,
    ...(changedPaths && changedPaths.length > 0 ? { changedPaths } : {}),
    ...(addedLines && addedLines.length > 0 ? { addedLines } : {}),
    command: typeof payload.command === "string" ? payload.command : undefined,
    projectDir: typeof payload.projectDir === "string" ? payload.projectDir : undefined,
    output: typeof payload.output === "string" ? payload.output : undefined,
    prompt: typeof payload.text === "string" ? payload.text : scope?.lastPrompt,
    requests: openRequestTexts(contract),
    contractPhase: contract?.phase,
    abilities: ctx.state<FocusState>(FOCUS_STATE_NAMESPACE)?.abilities,
    env,
  }
}

/** The phase of the request contract in which the agent works: the reading of the request is recorded. */
const PHASE_AT_WORK = "working"

/**
 * Whether the trigger of a prompt matches the facts.
 *
 * Without a request contract nothing ever reports a phase, and a reminder that waits for the
 * reading would never come. The work counts as begun there. A prompt that speaks only for the
 * moment of a phase stays silent: that moment does not exist.
 */
function matchesTrigger(instruction: ConditionalInstruction, facts: PromptFacts): boolean {
  if (!instruction.trigger) return false
  const countsAsAtWork = facts.contractPhase === undefined && !speaksForMoment(instruction)
  return matchesPromptTrigger(instruction.trigger, countsAsAtWork ? { ...facts, contractPhase: PHASE_AT_WORK } : facts)
}

/** Whether the focus of the session names the prompt. */
export function namedByFocus(instruction: ConditionalInstruction, facts: PromptFacts): boolean {
  return instruction.ability !== undefined && (facts.abilities ?? []).includes(instruction.ability)
}

/**
 * The activation window of a prompt: does it belong to the session now.
 *
 * A prompt with a trigger starts inactive and waits for its condition, unless the focus names it;
 * a prompt without one belongs to its scope for as long as the scope lasts. A prompt whose window
 * is over does not come back; a skill that a compaction took out does, with its next match.
 */
export function decideActivation(
  instruction: ConditionalInstruction,
  led: RuleSessionLedger,
  rt: SessionRuntime,
  facts: PromptFacts,
): Activation {
  if (led.expired) return INACTIVE
  const { trigger } = instruction
  const matches = matchesTrigger(instruction, facts)
  const hasOpened = !led.active
  if (hasOpened) {
    if (trigger && !matches && !namedByFocus(instruction, facts)) return INACTIVE
    led.active = true
    led.onlyNamed = trigger !== undefined && !matches
    led.activatedTurn = rt.turn
  } else if (matches) {
    led.onlyNamed = false
  }
  if (matches) led.isIdle = false
  // An open request opens a window and does not say again what it brought: it is no moment of the
  // work, it holds until the request is closed.
  const comesAgain = trigger !== undefined && matchesPromptTrigger(trigger, { ...facts, requests: [] })
  return { isActive: true, hasOpened, matches, comesAgain }
}

/**
 * Whether a prompt speaks only for the moment that its trigger names.
 *
 * A skill or a reminder with a situation waits for a trigger too, but from then on it is a text
 * the session works with.
 */
export function speaksForMoment(instruction: Pick<ConditionalInstruction, "trigger" | "ability">): boolean {
  return instruction.trigger !== undefined && instruction.ability === undefined
}

/**
 * The form a prompt speaks in now, and why; undefined while it stays silent.
 *
 * A prompt that the context does not hold comes in full. A prompt that the context holds stays
 * silent: only one that speaks for its moment says its nudge form when the moment comes again, at
 * most once per message of the developer.
 */
export function decideDelivery(
  instruction: ConditionalInstruction,
  led: RuleSessionLedger,
  activation: Activation,
  isHeld: boolean,
  turn: number,
): { readonly form: PromptFormKind; readonly reason: DeliveryReason } | undefined {
  if (speaksForMoment(instruction)) {
    if (!activation.matches) return undefined
    if (!isHeld) return { form: "full", reason: activation.hasOpened ? "activation" : "trigger" }
    return activation.comesAgain && led.lastTurnFired !== turn ? { form: "nudge", reason: "trigger" } : undefined
  }
  if (isHeld) return undefined
  return { form: "full", reason: led.isLostByCompaction ? "compaction" : "activation" }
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
