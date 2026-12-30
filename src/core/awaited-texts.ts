import type { PromptCondition } from "./prompt.js"
import type { ConditionalInstruction } from "./types.js"

/** The texts that open or close the window of a prompt as soon as an agent has written them into a file. */
export function awaitedTextsOf({ trigger, until }: ConditionalInstruction): string[] {
  const conditions: readonly (PromptCondition | undefined)[] = [trigger?.when, ...(trigger?.any ?? []), typeof until === "object" ? until : undefined]
  return conditions.flatMap((condition) => condition?.addsText ?? [])
}
