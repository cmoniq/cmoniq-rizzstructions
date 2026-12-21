/**
 * The record of the rizzplay of a tool in the registry of the tools of the machine.
 *
 * The entry of a tool names the file of its rizzplay, so that a reader of the registry knows
 * where the prompts of the tool live without knowing the rules of the store. The store is the
 * truth: a deck that starts or stops reading the surface of the session changes the files of the
 * tool, and the record follows.
 */
import { readCmoniqToolEntry, upsertCmoniqToolEntry } from "../service/cmoniq-tools.js"
import type { GovernedTool } from "./governed-tools.js"
import { filesOfTool } from "./store.js"

/**
 * The file of the rizzplay that the store serves first for a tool.
 *
 * The store holds one file per surface of a deck that reads the surface of the session, and one
 * file for a deck that does not. The file that comes first is the one the sessions of an IDE
 * read, and the one the registry names.
 */
export function primaryRizzplayFile(env: NodeJS.ProcessEnv, tool: string): string | undefined {
  return filesOfTool(env, tool)[0]
}

/**
 * Keep the record of the rizzplay of every governed tool in step with the store.
 *
 * The record follows the files of the tool: the file that the store serves first is the one the
 * registry names. A registry that cannot be written leaves the record as it is - a record that is
 * out of date is better than a load that fails.
 */
export function syncRecordedRizzplays(
  env: NodeJS.ProcessEnv,
  tools: readonly GovernedTool[],
): void {
  for (const tool of tools) {
    const entry = readCmoniqToolEntry(tool.name, env)
    if (entry === undefined) continue
    const primary = primaryRizzplayFile(env, tool.name)
    if (primary === undefined || entry.rizzplay === primary) continue
    try {
      upsertCmoniqToolEntry(tool.name, { ...entry, rizzplay: primary }, env)
    } catch {
      // The registry cannot be written: the record of the tool stays as it is.
    }
  }
}
