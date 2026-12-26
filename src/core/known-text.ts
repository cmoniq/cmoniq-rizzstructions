import { createHash } from "node:crypto"
import { isWorkingText } from "./cadence.js"
import type { RuleSessionLedger } from "./ledger.js"
import type { ConditionalInstruction } from "./types.js"

/** The digest of a text: enough to see later whether the wording changed. */
export function digestText(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16)
}

/**
 * Whether the context of a session holds an older wording of a prompt.
 *
 * A restart of the service often brings new texts, while the context of a session still holds the
 * old ones. Only a ledger that outlived a restart asks: within one run of the service a changed
 * text waits until the prompt speaks again.
 */
export function holdsOlderWording(instruction: ConditionalInstruction, led: RuleSessionLedger, fullText: string): boolean {
  if (!led.recalled || led.knownText === undefined) return false
  // A text that is written from the state of the session differs at every moment.
  if (instruction.render && !isWorkingText(instruction)) return false
  return led.knownText !== digestText(fullText)
}
