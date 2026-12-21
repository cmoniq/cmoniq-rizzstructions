/**
 * The tools whose rizzplays rizzstructions delivers.
 *
 * Who governs the prompts of a tool is the decision of the registry of the tools of the machine
 * (`~/.config/cmoniq/cmoniq-tools.json`): `governedBy: "rizzstructions"` hands the rizzdeck of
 * the tool to rizzstructions, `governedBy: "self"` leaves it to the tool itself, and an entry
 * that names no governor leaves it to rizzstructions as soon as rizzstructions is registered.
 * The rule is the one rattorney keeps for its own skills (`skillGovernance` in
 * `08_devOps_projects/rattorney/src/skills/sync.ts`).
 *
 * The rules of the governor live in rizzler: rizzstructions reads the deck, the config files
 * and the push function of a tool the way the tools read them, so that both sides name the
 * inputs of a rizzplay the same way.
 */
import type { CmoniqPushFunction, CmoniqToolsRegistry } from "@cmoniq/cmoniq-config"
import { configFilesOf, deckOf, governorOf, pushFunctionOf } from "@cmoniq/cmoniq-rizzler"
import { readCmoniqToolsRegistry } from "../service/cmoniq-tools.js"

/** One tool whose rizzplay rizzstructions delivers. */
export interface GovernedTool {
  /** The name of the tool in the registry of the tools of the machine. */
  readonly name: string
  /** The folder of the rizzdeck of the tool. */
  readonly deck: string
  /** The config files of the tool, as the registry names them. */
  readonly configFiles: readonly string[]
  /** The push function of the tool: the function that writes its rizzplay. */
  readonly push?: CmoniqPushFunction
}

/**
 * The tools whose rizzplays rizzstructions delivers.
 *
 * A tool is governed when it takes part in the session, when it brings a rizzdeck and when the
 * registry hands its prompts to rizzstructions. A tool without a rizzdeck has no prompts to
 * deliver, and a disabled tool takes no part in a session at all.
 */
export function governedToolsOf(registry: CmoniqToolsRegistry): GovernedTool[] {
  const tools: GovernedTool[] = []
  for (const [name, entry] of Object.entries(registry.tools)) {
    if (entry.enabled === false) continue
    const deck = deckOf(entry)
    if (deck === undefined) continue
    if (governorOf(entry, registry) !== "rizzstructions") continue
    const push = pushFunctionOf(entry)
    tools.push({
      name,
      deck,
      configFiles: configFilesOf(entry),
      ...(push !== undefined ? { push } : {}),
    })
  }
  return tools
}

/** The tools whose rizzplays rizzstructions delivers, read from the registry of the machine. */
export function governedTools(env: NodeJS.ProcessEnv = process.env): GovernedTool[] {
  return governedToolsOf(readCmoniqToolsRegistry(env))
}
