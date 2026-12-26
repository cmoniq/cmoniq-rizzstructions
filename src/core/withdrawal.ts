import { matchesPromptTrigger, type PromptFacts } from "./prompt.js"
import { forgetWithdrawnText } from "./known-text.js"
import { terraformText } from "./terraform.js"
import type { RuleSessionLedger } from "./ledger.js"
import type { InstructionContext, ConditionalInstruction, DeliveredInstruction, DeliverySink } from "./types.js"

/**
 * What the closing of the activation window of a prompt means.
 *
 * - `rollover`: the trigger of the prompt matches again, so a new window opens in the same step —
 *   the prompt simply speaks its full form again, and nothing is announced.
 * - `silent`: the prompt leaves the session but may come back, so nothing is announced either.
 * - `notice`: the prompt left the session, so the agent is told that the prompt left — only what
 *   reached the transcript can be taken out of it again.
 */
export type WindowClose = "rollover" | "silent" | "notice"

/**
 * Why the activation window of a prompt ends.
 *
 * - `when=false`: the scope of the prompt left the session.
 * - `focus`: only the focus brought the prompt in, and the focus names it no longer.
 * - `until`: the window of the prompt ran out.
 */
export type WindowEnd = "when=false" | "focus" | "until"

/** How the activation window of a prompt ends. */
export function closeWindow(instruction: ConditionalInstruction, facts: PromptFacts, end: WindowEnd): WindowClose {
  if (!instruction.trigger || end === "focus") return "notice"
  return matchesPromptTrigger(instruction.trigger, facts) ? "rollover" : "silent"
}

/**
 * Write the terraform of a prompt that left the session into the transcript.
 *
 * The terraform is the only way to take a prompt out of a transcript: the host programs carry
 * the history of a session forward, so the agent has to be told that the instruction is void and
 * that its earlier sections have to be taken out. A prompt that never spoke needs no terraform —
 * nothing of it reached the transcript.
 */
export function announceWithdrawal(
  instruction: ConditionalInstruction,
  led: RuleSessionLedger,
  ctx: InstructionContext,
  sink: DeliverySink,
  delivered: DeliveredInstruction[],
): void {
  if (led.fires === 0) return
  forgetWithdrawnText(led)
  const text = terraformText(instruction.id, instruction.label)
  sink.pushTranscript?.(text, { harness: instruction.owner, instruction: instruction.id, form: "withdrawal" })
  delivered.push({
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
  })
}
