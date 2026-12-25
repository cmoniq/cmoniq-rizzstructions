import { isShellTool, isWritingTool } from "@cmoniq/cmoniq-ide-adapter"
import type { HookFactOverrides } from "../service/protocol.js"

/** A tool call, as the event before and the event after it carry it. */
export interface CallOfEvent {
  readonly tool?: string
  readonly path?: string
  readonly command?: string
  readonly input?: unknown
}

/** The arguments that hold what a call looks for: a host in them is not opened. */
const SEARCH_ARGUMENTS: ReadonlySet<string> = new Set(["pattern", "query"])

/** How much of an address reaches the service: its host stands at the start. */
const MAX_ADDRESS_LENGTH = 300

/** How many addresses of one call reach the service. */
const MAX_ADDRESSES = 20

/**
 * The facts of a tool call, as the triggers and the selection of the usage manuals read them.
 *
 * A shell command and a written file are read by what they do. Every other call opens what its
 * arguments name, so they travel as addresses - its file, a search and a text with blanks do not.
 */
export function factsOfCall({ tool, path, command, input }: CallOfEvent): HookFactOverrides {
  const opens = !isShellTool(tool) && !isWritingTool(tool)
  const addresses = opens ? addressesIn(input).filter((address) => address !== path).slice(0, MAX_ADDRESSES) : []
  return {
    ...(tool ? { tool } : {}),
    ...(path ? { path } : {}),
    ...(command ? { command } : {}),
    ...(addresses.length > 0 ? { addresses } : {}),
  }
}

/** The words without a blank in an argument, its inner arguments included. */
function addressesIn(argument: unknown): string[] {
  if (typeof argument === "string") return /^\S+$/.test(argument) ? [argument.slice(0, MAX_ADDRESS_LENGTH)] : []
  if (typeof argument !== "object" || argument === null) return []
  return Object.entries(argument).flatMap(([name, inner]) => (SEARCH_ARGUMENTS.has(name) ? [] : addressesIn(inner)))
}
