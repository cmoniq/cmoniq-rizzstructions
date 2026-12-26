import { createHash } from "node:crypto"
import type { RuleSessionLedger } from "./ledger.js"
import type { ConditionalInstruction } from "./types.js"

/** The digest of a text: enough to see later whether the wording changed. */
export function digestText(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16)
}

/** Whether an instruction is a text to work with: the rules of a scope, or a skill. */
export function isWorkingText(instruction: Pick<ConditionalInstruction, "id" | "ability">): boolean {
  return instruction.id.startsWith("rule:") || instruction.ability !== undefined
}

/**
 * Whether the context of a session holds a prompt: the prompt arrived in its present wording since
 * the last compaction.
 */
export function isHeldByContext(led: RuleSessionLedger, fullText: string): boolean {
  return led.knownText === digestText(fullText)
}

/** Note that a prompt arrived in the context of a session. */
export function noteHeldText(led: RuleSessionLedger, fullText: string): void {
  led.knownText = digestText(fullText)
  led.isLostByCompaction = false
}

/** A prompt that left the session is taken out of the context: when it is back, it is new to the session. */
export function forgetWithdrawnText(led: RuleSessionLedger): void {
  led.knownText = undefined
  led.isLostByCompaction = false
}

/** A compaction drops every text that the context of the session held. */
export function forgetHeldTexts(rules: ReadonlyMap<string, RuleSessionLedger>): void {
  for (const led of rules.values()) {
    if (led.knownText === undefined) continue
    led.knownText = undefined
    led.isLostByCompaction = true
  }
}
