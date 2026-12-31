/**
 * The prompts of the governed tools of the machine, for the surface of a session.
 *
 * A session reaches the tools of a tool differently from one another: the surface of the
 * session decides which rizzplay of the tool it gets. A tool whose rizzplay is missing or
 * broken adds nothing — a broken deck must not take the prompts of a tool away from the
 * sessions, and it must not break them either.
 */
import type { ConditionalInstruction } from "../core/types.js"
import { governedTools } from "./governed-tools.js"
import { compileRizzplayEntries, type CompiledRizzplayEntry } from "./prompts.js"
import { sessionSurface } from "./surface.js"
import { filesOfTool, pickSurface, readStoredRizzplay } from "./store.js"

/** One compiled rizzplay entry paired with its owning tool, selected IDE surface, and backing file. */
export interface CompiledToolRizzplayEntry extends CompiledRizzplayEntry {
  readonly tool: string
  readonly surface: string
  readonly source: string
}

/** All normalized rizzplay entries of every enabled governed tool for the session's IDE surface. */
export function toolCatalogueEntries(
  env: NodeJS.ProcessEnv,
  program: string,
): CompiledToolRizzplayEntry[] {
  const all: CompiledToolRizzplayEntry[] = []
  for (const tool of governedTools(env)) {
    const surface = sessionSurface(program, tool.name, env)
    const file = pickSurface(filesOfTool(env, tool.name), surface)
    if (file === undefined) continue
    const stored = readStoredRizzplay(file)
    if (stored === undefined) continue
    for (const entry of compileRizzplayEntries(stored.rizzplay, tool.name, { source: file })) {
      all.push({ ...entry, tool: tool.name, surface, source: file })
    }
  }
  return all
}

/** The prompts of every governed tool, grouped by the owner that holds them. */
export function toolPromptsByOwner(
  env: NodeJS.ProcessEnv,
  program: string,
): Map<string, readonly ConditionalInstruction[]> {
  const byOwner = new Map<string, ConditionalInstruction[]>()
  for (const entry of toolCatalogueEntries(env, program)) {
    const list = byOwner.get(entry.tool) ?? []
    list.push(entry.instruction)
    byOwner.set(entry.tool, list)
  }
  return byOwner
}
