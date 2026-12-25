import { mcpServerOf } from "@cmoniq/cmoniq-ide-adapter"
import { matchUseScopes } from "../classifier/identify.js"
import { escapeRegExp } from "../targets/helpers.js"
import { hasUsageManual } from "../targets/registry.js"
import type { TargetRegistry } from "../targets/types.js"
import { commandsRunBy } from "./run-commands.js"

/**
 * The usage manuals that a tool call selects (SRQ-RIZ-003).
 *
 * A call uses another project when it runs a command of the project, calls an MCP server of the
 * project, names a host of the project or changes a path of the usage manual. What somebody only
 * writes, reads or searches for selects nothing: a message, the text of a file, a pattern.
 */

/** What a tool call shows of the projects it uses. */
export interface UsingCall {
  readonly tool?: string
  /** The shell command that the call runs. */
  readonly command?: string
  /** The arguments that can be an address, of a call that runs no command. */
  readonly addresses?: readonly string[]
  /** Where the files that the call changed really lie. */
  readonly changed: readonly string[]
}

/** What shows that a call uses the project of a usage manual. */
interface ManualHints {
  readonly id: string
  readonly commands: readonly string[]
  /** The MCP servers that the usage manual brings along, and the ones it only names. */
  readonly mcpServers: readonly string[]
  readonly hosts: readonly string[]
  readonly paths: readonly string[]
}

/** The programs whose words are texts to print or to look for: a host among them is not reached. */
const TEXT_PROGRAMS: ReadonlySet<string> = new Set(["echo", "printf", "grep", "egrep", "fgrep", "rg"])

/** The ids of the usage manuals that the call selects; only one with something to deliver can be selected. */
export function manualsUsedBy(call: UsingCall, registry: TargetRegistry): readonly string[] {
  const commands = call.command ? commandsRunBy(call.command) : []
  const programs = new Set(commands.map(({ program }) => program))
  const reached = commands.filter(({ program }) => !program || !TEXT_PROGRAMS.has(program)).flatMap(({ words }) => words)
  const addresses = [...reached, ...(call.addresses ?? [])].filter((word) => !/\s/.test(word))
  const server = plainServerName(mcpServerOf(call.tool) ?? "")
  return manualHintsOf(registry)
    .filter(
      (manual) =>
        manual.commands.some((command) => programs.has(command)) ||
        manual.mcpServers.some((name) => plainServerName(name) === server) ||
        manual.hosts.some((host) => addresses.some((address) => leadsToHost(address, host))) ||
        changesPathOf(manual, call.changed),
    )
    .map(({ id }) => id)
}

function manualHintsOf(registry: TargetRegistry): readonly ManualHints[] {
  return Object.entries(registry.targets ?? {})
    .filter(([, spec]) => hasUsageManual(spec))
    .map(([id, { scopes }]) => {
      const { match, mcpServers } = scopes?.use ?? {}
      return {
        id,
        commands: namesIn(match?.commands),
        mcpServers: [...namesIn(mcpServers?.map((server) => server.name)), ...namesIn(match?.mcpServers)],
        hosts: namesIn(match?.hosts),
        paths: namesIn(match?.paths),
      }
    })
}

/** The names of a hint. A hint in another shape names nothing: the validation reports it, and the session goes on. */
function namesIn(hint: unknown): readonly string[] {
  return Array.isArray(hint) ? hint.filter((name): name is string => typeof name === "string" && name !== "") : []
}

/** The IDEs put `_` for the signs that the name of a tool may not hold. */
function plainServerName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "_")
}

/** Whether a word leads to the host: `host`, `user@host:path`, `https://host/page` or `NAME=host`. */
function leadsToHost(word: string, host: string): boolean {
  return new RegExp(`(?:^|://|[@=,])${escapeRegExp(host)}(?:$|[:/?#,])`, "i").test(word)
}

function changesPathOf({ id, paths }: ManualHints, changed: readonly string[]): boolean {
  if (paths.length === 0 || changed.length === 0) return false
  const onlyPaths = new Map([[id, { id, repos: [], paths: [...paths], hosts: [], keywords: [] }]])
  return matchUseScopes({ paths: changed }, onlyPaths).length > 0
}
