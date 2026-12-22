/**
 * The governance of the skills of a tool.
 *
 * Who writes the native skills of a tool is the decision of the registry of the tools of the
 * machine (`~/.config/cmoniq/cmoniq-tools.json`): `governedBy: "self"` leaves the skills to the
 * tool itself, `governedBy: "rizzstructions"` hands them to rizzstructions, and an entry that
 * names no governor leaves them to rizzstructions as soon as rizzstructions is registered.
 *
 * The user moves a tool between the two with `rizzstructions adopt` and `rizzstructions
 * unadopt`; nothing else changes the field.
 *
 * The rules of the governor live in rizzler: rizzler reads them when it installs the skills of
 * a tool, and `rizzstructions` reads the same rules when it moves a tool between the two.
 */
import { type CmoniqToolsRegistry } from "@cmoniq/cmoniq-config"
import { deckOf, namedGovernor } from "@cmoniq/cmoniq-rizzler"
import { TOOL_NAME } from "./tools-registration.js"

export { deckOf, governorOf, namedGovernor, nativeSkillsOf } from "@cmoniq/cmoniq-rizzler"

/**
 * The tools that could be adopted: a tool with a rizzdeck that rizzstructions does not govern.
 *
 * The list is read-only: the user chooses the tool, and `rizzstructions adopt <tool>` is the
 * command that moves it. A tool that rizzstructions governs already is not on the list.
 */
export function adoptableTools(registry: CmoniqToolsRegistry): string[] {
  const names: string[] = []
  for (const [name, entry] of Object.entries(registry.tools)) {
    if (name === TOOL_NAME) continue
    if (entry.enabled === false) continue
    if (deckOf(entry) === undefined) continue
    if (namedGovernor(entry) === "rizzstructions") continue
    names.push(name)
  }
  return names.sort()
}
