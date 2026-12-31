/**
 * Explicit, source-independent lifecycle policy for the unified per-session ledger.
 *
 * Classifies every catalogue entry (playbook rules/skills/reminders/instructions, governed
 * rizzplay entries, and built-in renderers) purely by its runtime semantics, independent of
 * content origin, and defines explicit activation, delivery, idle-pruning, and end-of-window rules.
 */

import { FOCUS_STATE_NAMESPACE, type FocusState } from "./focus.js"
import type { RuleSessionLedger, SessionRuntime } from "./ledger.js"
import { openRequestTexts } from "./open-requests.js"
import { matchesPromptCondition, matchesPromptTrigger, type PromptFacts, type PromptFormKind } from "./prompt.js"
import type { ConditionalInstruction, InstructionContext, InstructionEvent } from "./types.js"

/**
 * What closing an activation window means:
 * - `"rollover"`: trigger matches again in the same step so a new window opens silently.
 * - `"silent"`: instruction leaves the session without emitting a withdrawal notice.
 * - `"notice"`: instruction left the session; emit a withdrawal notice when text stands in context.
 */
export type WindowClose = "rollover" | "silent" | "notice"

/** Why an active instruction's window closes (`when=false`, dropped `focus`, or elapsed `until`). */
export type WindowEnd = "when=false" | "focus" | "until"

/** Why a prompt speaks: new activation, repeated trigger, or compaction recovery. */
export type UnifiedDeliveryReason = "activation" | "trigger" | "compaction"

/**
 * Semantic category of a catalogue entry, independent of playbook vs rizzplay source.
 *
 * - `"one-off"`: conditional guidance for a particular action (`trigger` without `ability`).
 * - `"ongoing"`: standing obligation, scope rule, skill (always-on or triggered), or reminder.
 */
export type InstructionSemantics = "one-off" | "ongoing"

/**
 * Explicit end-of-window withdrawal policy mode.
 *
 * - `"legacy-compatible"`: preserves pre-t-91ce46 externally observable expiry notices during the
 *   structural unified-ledger migration (`t-6c37df`).
 * - `"explicit-ongoing"`: The developer's 1A policy (`t-91ce46`) — silent expiry for one-off reminders,
 *   explicit withdrawal notice for emitted ongoing guidance only while its text still stands in context.
 */
export type ExpiryPolicyMode = "legacy-compatible" | "explicit-ongoing"

/** The decision for closing an active instruction's window. */
export interface WindowCloseDecision {
  readonly close: WindowClose
  /** Whether closing the window permanently expires the entry until re-creation (`until` on ongoing). */
  readonly markExpired: boolean
  /** Whether a withdrawal notice (terraform) must be emitted when committed. */
  readonly emitNotice: boolean
  /** Whether context knowledge (`knownText`) must be forgotten once the closure takes effect. */
  readonly clearKnowledge: boolean
}

/** What the activation check decided for one eligible instruction in the current step. */
export interface UnifiedActivation {
  readonly isActive: boolean
  readonly hasOpened: boolean
  readonly matches: boolean
  /** Whether the current moment itself matches the trigger (excluding open-request matches). */
  readonly comesAgain: boolean
}

/** Events that advance the session step counter. */
const STEP_EVENTS = new Set<string>(["prompt", "tool.after"])

/** Request-contract phase treated as active work when no contract publisher is present. */
const PHASE_AT_WORK = "working"

/** Whether an event advances the session step counter. */
export function isUnifiedStepEvent(event: InstructionEvent): boolean {
  return STEP_EVENTS.has(event)
}

/** Classify an instruction by semantics, independent of whether it comes from playbook or rizzplay. */
export function semanticsOfInstruction(
  instruction: Pick<ConditionalInstruction, "trigger" | "ability">,
): InstructionSemantics {
  return instruction.trigger !== undefined && instruction.ability === undefined ? "one-off" : "ongoing"
}

/** Whether an instruction is a waiting skill subject to idle removal across consecutive compactions (SRQ-RIZ-103). */
export function isIdlePrunableSkill(
  instruction: Pick<ConditionalInstruction, "trigger" | "ability">,
): boolean {
  return instruction.trigger !== undefined && instruction.ability?.startsWith("skill:") === true
}

/** Extract condition facts for the current event from `InstructionContext` and machine env. */
export function extractStepFacts(ctx: InstructionContext, env: readonly string[]): PromptFacts {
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

/** Whether the instruction's trigger matches the current facts (falling back to working phase when no contract exists). */
export function matchesInstructionTrigger(
  instruction: Pick<ConditionalInstruction, "trigger" | "ability">,
  facts: PromptFacts,
): boolean {
  if (!instruction.trigger) return false
  const countsAsAtWork = facts.contractPhase === undefined && semanticsOfInstruction(instruction) === "ongoing"
  return matchesPromptTrigger(instruction.trigger, countsAsAtWork ? { ...facts, contractPhase: PHASE_AT_WORK } : facts)
}

/** Whether the trigger matches the current moment itself (excluding open-request matches). */
export function matchesMomentTrigger(
  instruction: Pick<ConditionalInstruction, "trigger">,
  facts: PromptFacts,
): boolean {
  return instruction.trigger !== undefined && matchesPromptTrigger(instruction.trigger, { ...facts, requests: [] })
}

/** Whether the session focus explicitly names this instruction's ability. */
export function isNamedByFocus(
  instruction: Pick<ConditionalInstruction, "ability">,
  facts: PromptFacts,
): boolean {
  return instruction.ability !== undefined && (facts.abilities ?? []).includes(instruction.ability)
}

/** Whether only focus kept the instruction in the session and focus no longer names it (and its trigger does not match). */
export function isDroppedByFocus(
  instruction: Pick<ConditionalInstruction, "trigger" | "ability">,
  led: RuleSessionLedger,
  facts: PromptFacts,
  inOwnScope: boolean,
): boolean {
  if (!led.onlyNamed || isNamedByFocus(instruction, facts)) return false
  if (inOwnScope && !instruction.trigger) return false
  return !instruction.trigger || !matchesPromptTrigger(instruction.trigger, facts)
}

/** Whether the explicit `until` window of an active instruction has elapsed on this step. */
export function isUntilElapsed(
  instruction: Pick<ConditionalInstruction, "until">,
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

/** Why an active eligible instruction's window ends in this step, or undefined while it stays open. */
export function detectWindowEnd(
  instruction: Pick<ConditionalInstruction, "trigger" | "ability" | "until">,
  led: RuleSessionLedger,
  rt: SessionRuntime,
  facts: PromptFacts,
  inOwnScope: boolean,
): WindowEnd | undefined {
  if (isDroppedByFocus(instruction, led, facts, inOwnScope)) return "focus"
  return isUntilElapsed(instruction, led, rt, facts) ? "until" : undefined
}

/**
 * Decide how a closing activation window behaves under the selected `ExpiryPolicyMode`.
 *
 * Notice how present relevance (`active`), expiry (`expired`), notice emission (`emitNotice`),
 * and context knowledge (`clearKnowledge`) are each returned explicitly.
 */
export function decideWindowClose(
  instruction: Pick<ConditionalInstruction, "trigger" | "ability">,
  led: RuleSessionLedger,
  facts: PromptFacts,
  end: WindowEnd,
  mode: ExpiryPolicyMode,
): WindowCloseDecision {
  const semantics = semanticsOfInstruction(instruction)

  if (semantics === "one-off") {
    const rollsOver = end === "until" && instruction.trigger !== undefined && matchesPromptTrigger(instruction.trigger, facts)
    return {
      close: rollsOver ? "rollover" : "silent",
      markExpired: false,
      emitNotice: false,
      clearKnowledge: false,
    }
  }

  // Ongoing guidance: scope rules, skills (always-on or triggered), reminders, standing obligations.
  if (mode === "explicit-ongoing") {
    const standsInContext = led.knownText !== undefined
    return {
      close: "notice",
      markExpired: end === "until",
      emitNotice: standsInContext,
      clearKnowledge: true,
    }
  }

  // Legacy-compatible mode (`t-6c37df`): preserve current externally observable expiry behaviour.
  if (!instruction.trigger || end === "focus" || end === "when=false") {
    return {
      close: "notice",
      markExpired: end === "until",
      emitNotice: led.fires > 0,
      clearKnowledge: true,
    }
  }
  const rollsOver = matchesPromptTrigger(instruction.trigger, facts)
  return {
    close: rollsOver ? "rollover" : "silent",
    markExpired: false,
    emitNotice: false,
    clearKnowledge: false,
  }
}

/**
 * Decide which form an active instruction should speak now, or undefined while it remains silent.
 *
 * Enforces the once-per-developer-turn nudge ceiling (`led.lastTurnFired !== turn`) and suppresses
 * repeat nudges for request-only matches (`activation.comesAgain === false`).
 */
export function decideUnifiedDelivery(
  instruction: Pick<ConditionalInstruction, "trigger" | "ability">,
  led: RuleSessionLedger,
  activation: UnifiedActivation,
  isHeld: boolean,
  turn: number,
): { readonly form: PromptFormKind; readonly reason: UnifiedDeliveryReason } | undefined {
  if (semanticsOfInstruction(instruction) === "one-off") {
    if (!activation.matches) return undefined
    if (!isHeld) return { form: "full", reason: activation.hasOpened ? "activation" : "trigger" }
    return activation.comesAgain && led.lastTurnFired !== turn ? { form: "nudge", reason: "trigger" } : undefined
  }
  if (isHeld) return undefined
  return { form: "full", reason: led.isLostByCompaction ? "compaction" : "activation" }
}
