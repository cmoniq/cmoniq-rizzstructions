import { namedByFocus } from "./activation.js"
import { forgetWithdrawnText } from "./known-text.js"
import type { RuleSessionLedger } from "./ledger.js"
import type { PromptFacts } from "./prompt.js"
import type { ConditionalInstruction } from "./types.js"

/** Whether a prompt is a skill that waits for a trigger; a skill without one comes with its scope. */
function isWaitingSkill({ trigger, ability }: ConditionalInstruction): boolean {
  return trigger !== undefined && ability?.startsWith("skill:") === true
}

/**
 * Take the skills out of the session that the work has not needed since the last compaction, and
 * return them (SRQ-RIZ-103).
 *
 * The new compaction dropped their texts, so nothing is announced. The next match of a trigger
 * opens a new window. Only a compaction that the engine may answer counts: one that is reported
 * first and answered later would otherwise find every skill idle.
 */
export function removeIdleSkills(
  instructions: readonly ConditionalInstruction[],
  ledgerOf: (id: string) => RuleSessionLedger,
  facts: PromptFacts,
): ConditionalInstruction[] {
  const removed: ConditionalInstruction[] = []
  for (const instruction of instructions) {
    if (!isWaitingSkill(instruction)) continue
    const led = ledgerOf(instruction.id)
    const isUnneeded = led.active && led.isIdle && !namedByFocus(instruction, facts)
    led.isIdle = true
    if (!isUnneeded) continue
    led.active = false
    forgetWithdrawnText(led)
    removed.push(instruction)
  }
  return removed
}
