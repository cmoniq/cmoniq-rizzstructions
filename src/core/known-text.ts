import { createHash } from "node:crypto"
import type { EmissionStatus, KnownForm, RuleSessionLedger } from "./ledger.js"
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

/** Optional metadata recorded when marking a wording as held in context. */
export interface HeldTextMetadata {
  readonly form?: KnownForm
  readonly emissionStatus?: EmissionStatus
}

/** Note that a prompt arrived in the context of a session. */
export function noteHeldText(led: RuleSessionLedger, fullText: string, metadata?: HeldTextMetadata): void {
  noteHeldDigest(led, digestText(fullText), metadata)
}

/** Note that a prompt whose full wording has `digest` arrived in the context of a session. */
export function noteHeldDigest(led: RuleSessionLedger, digest: string, metadata?: HeldTextMetadata): void {
  led.knownText = digest
  led.isLostByCompaction = false
  if (metadata?.form !== undefined) led.knownForm = metadata.form
  if (metadata?.emissionStatus !== undefined) led.emissionStatus = metadata.emissionStatus
}

/** A prompt that left the session is taken out of the context: when it is back, it is new to the session. */
export function forgetWithdrawnText(led: RuleSessionLedger): void {
  led.knownText = undefined
  led.knownForm = undefined
  led.emissionStatus = undefined
  led.isLostByCompaction = false
}

/** A compaction drops every text that the context of the session held. */
export function forgetHeldTexts(rules: ReadonlyMap<string, RuleSessionLedger>): void {
  for (const led of rules.values()) {
    if (led.knownText === undefined) continue
    led.knownText = undefined
    led.knownForm = undefined
    led.emissionStatus = undefined
    led.isLostByCompaction = true
  }
}
