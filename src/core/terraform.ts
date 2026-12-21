import { contextSectionTextOfKind } from "./context-sections.js"

/** The kind of the context section of a terraform. */
export const TERRAFORM_SECTION_KIND = "rizzstructions.terraform" as const

/**
 * The text of the terraform of a rizz that left the session.
 *
 * A withdrawal notice says that a rizz is void; a terraform changes the context the reader
 * works in: it names the rizz that left and tells the reader to take its earlier sections out.
 */
export function terraformText(origin: string, label?: string): string {
  const name = label ? `"${origin}" (${label})` : `"${origin}"`
  return `[terraform] ${name} does not belong to this session any more — take its earlier sections out of your context.`
}

/**
 * The context section of the terraform.
 *
 * The section names the rizz that left as its origin, so that the reader of the context can
 * take out every section that came from it.
 */
export function terraformSection(origin: string, title: string, label?: string): string {
  return contextSectionTextOfKind(TERRAFORM_SECTION_KIND, origin, title, terraformText(origin, label))
}
