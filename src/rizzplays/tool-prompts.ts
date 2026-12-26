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
import { compileRizzplayPrompts } from "./prompts.js"
import { sessionSurface } from "./surface.js"
import { filesOfTool, pickSurface, readStoredRizzplay } from "./store.js"

/** The prompts of every governed tool, grouped by the owner that holds them. */
export function toolPromptsByOwner(
  env: NodeJS.ProcessEnv,
  program: string,
): Map<string, readonly ConditionalInstruction[]> {
  const byOwner = new Map<string, readonly ConditionalInstruction[]>()
  for (const tool of governedTools(env)) {
    const surface = sessionSurface(program, tool.name, env)
    const file = pickSurface(filesOfTool(env, tool.name), surface)
    if (file === undefined) continue
    const stored = readStoredRizzplay(file)
    if (stored === undefined) continue
    const prompts = compileRizzplayPrompts(stored.rizzplay, tool.name).map((prompt) => ({ ...prompt, source: file }))
    if (prompts.length === 0) continue
    byOwner.set(tool.name, prompts)
  }
  return byOwner
}
