import { endAnchorText, newMarkId, startAnchorText } from "./context-marks.js"

/**
 * The context sections rizzstructions writes.
 *
 * Every prompt that rizzstructions injects is a section of its own: the kind tells which kind
 * of prompt it is, the origin names the prompt the section came from.
 */

/** The kinds of context sections rizzstructions writes. */
export const CONTEXT_SECTION_KINDS = [
  "rizzstructions.reminder",
  "rizzstructions.handbook",
  "rizzstructions.manual",
  "rizzstructions.domain",
  "rizzstructions.skill",
  "rizzstructions.instruction",
  "rizzstructions.terraform",
] as const

/** The kind of a context section of rizzstructions. */
export type ContextSectionKind = (typeof CONTEXT_SECTION_KINDS)[number]

/**
 * The kind of the section of a prompt, from the id of the prompt.
 *
 * The id of a prompt names what it is: a reminder, a rule of a project handbook, a rule of a
 * usage manual, a rule of a craft domain or a skill. Everything else is a conditional
 * instruction.
 */
export function sectionKindOf(promptId: string): ContextSectionKind {
  if (promptId.startsWith("reminder:") || /^rizzplay:[^:]+:reminder:/.test(promptId)) {
    return "rizzstructions.reminder"
  }
  if (promptId.startsWith("rule:target:")) return "rizzstructions.handbook"
  if (promptId.startsWith("rule:use:")) return "rizzstructions.manual"
  if (promptId.startsWith("rule:domain:")) return "rizzstructions.domain"
  if (promptId.startsWith("skill:") || /^rizzplay:[^:]+:skill:/.test(promptId)) {
    return "rizzstructions.skill"
  }
  return "rizzstructions.instruction"
}

/**
 * The text of the context section of a prompt: the anchors around the title and the body.
 *
 * The section is written complete — start anchor, title, body, end anchor — so that a reader
 * of the context can take the section out of it again by its id.
 */
export function contextSectionText(promptId: string, title: string, body: string): string {
  return contextSectionTextOfKind(sectionKindOf(promptId), promptId, title, body)
}

/**
 * The text of a context section of a kind.
 *
 * The kind and the origin are given apart: a terraform is a section of its own kind, and the
 * origin it names is the rizz that left the session, not the terraform itself.
 */
export function contextSectionTextOfKind(
  kind: ContextSectionKind,
  origin: string,
  title: string,
  body: string,
): string {
  const id = newMarkId()
  const lines = [startAnchorText({ kind, origin, id })]
  const cleanTitle = title.trim()
  if (cleanTitle) lines.push(cleanTitle)
  lines.push(body.trim())
  lines.push(endAnchorText(id))
  return lines.join("\n")
}
