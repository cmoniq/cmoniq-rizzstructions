import { cmoniqToolsPath, readCmoniqToolEntry } from "@cmoniq/cmoniq-config"
import { readFocus } from "@cmoniq/cmoniq-ide-adapter"
import { callWritesFile } from "./write-call.js"

/** The tool that holds the requests of a session. */
export const RATTORNEY_TOOL = "rattorney"

/** Whether rattorney is registered and enabled in the registry of the tools of the machine. */
export function rattorneyIsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const entry = readCmoniqToolEntry(cmoniqToolsPath(env), RATTORNEY_TOOL)
  if (!entry) return false
  return entry.enabled !== false
}

/** The facts of the tool call the gate looks at. */
export interface WriteCallFacts {
  /** The session the call belongs to. */
  readonly session: string
  /** The tool the agent called. */
  readonly tool?: string
  /** The command the agent ran. */
  readonly command?: string
}

/**
 * The refusal of a write that has no focus.
 *
 * Without rattorney the focus of the session is the only thing that names the work: a write
 * without a focus is refused, and the agent is told to name the work first.
 */
export function refusalOfWriteWithoutFocus(
  facts: WriteCallFacts,
  env: NodeJS.ProcessEnv = process.env,
): { readonly kind: "refuse"; readonly reason: string } | undefined {
  if (rattorneyIsEnabled(env)) return undefined
  if (!callWritesFile(facts.tool, facts.command)) return undefined
  if (readFocus(facts.session, env)) return undefined
  return {
    kind: "refuse",
    reason:
      "This session has no focus, and the call writes a file or runs a program that may write one: " +
      "call `focus_work` with the abilities the work needs, then repeat the call.",
  }
}
