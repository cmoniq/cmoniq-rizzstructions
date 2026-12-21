/**
 * The record of the native skills of a governed tool in the registry of the tools of the machine.
 *
 * `nativeSkills` names the skill files rizzler wrote for a tool. A tool that rizzstructions
 * governs gets its prompts from the rizzplay, and its skill files go - by `rizzstructions adopt`
 * for a tool adopted by name, and by hand or by an earlier layout for a tool that rizzstructions
 * governs because the entry names no governor. Only the adoption cleared the record, so a tool
 * governed without a name kept the names of files that were no longer on the machine.
 *
 * The machine is the truth: the refresh drops from the record of a governed tool every file that
 * is not on the machine. It deletes no file - a file that is there stays recorded, and taking it
 * away stays the decision of the adoption.
 */
import { existsSync } from "node:fs"
import { nativeSkillsOf } from "@cmoniq/cmoniq-rizzler"
import { readCmoniqToolEntry, upsertCmoniqToolEntry } from "../service/cmoniq-tools.js"
import type { GovernedTool } from "./governed-tools.js"

/** The native skills that one governed tool lost from its record. */
export interface DroppedNativeSkills {
  /** The name of the tool. */
  readonly tool: string
  /** The recorded files that were not on the machine. */
  readonly dropped: readonly string[]
}

/**
 * Drop the recorded native skills of every governed tool that are not on the machine.
 *
 * A registry that cannot be written leaves the record as it is - a record that is out of date is
 * better than a refresh that fails - and the tool is not named among the dropped ones.
 */
export function dropMissingNativeSkills(
  env: NodeJS.ProcessEnv,
  tools: readonly GovernedTool[],
): DroppedNativeSkills[] {
  const results: DroppedNativeSkills[] = []
  for (const tool of tools) {
    const entry = readCmoniqToolEntry(tool.name, env)
    if (entry === undefined) continue
    const recorded = nativeSkillsOf(entry)
    const dropped = recorded.filter((path) => !existsSync(path))
    if (dropped.length === 0) continue
    try {
      upsertCmoniqToolEntry(tool.name, { ...entry, nativeSkills: recorded.filter((path) => existsSync(path)) }, env)
    } catch {
      // The registry cannot be written: the record of the tool stays as it is.
      continue
    }
    results.push({ tool: tool.name, dropped })
  }
  return results
}
