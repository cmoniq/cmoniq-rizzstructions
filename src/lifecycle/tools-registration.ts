/**
 * The registration of rizzstructions in the registry of the tools of the machine.
 *
 * The registry (`~/.config/cmoniq/cmoniq-tools.json`) tells the interface of the agentic IDEs
 * which module answers the events of a session. The entry of rizzstructions names the build of
 * this package, its bundled rizzdeck, and the folder of its playbook.
 */
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { CmoniqMcpServer, CmoniqToolEntry } from "@cmoniq/cmoniq-config"

/** The name of the tool in the registry of the tools of the machine. */
export const TOOL_NAME = "rizzstructions"

const TOOL_PACKAGE = "@cmoniq/cmoniq-rizzstructions"
const SELF_PUSH_EXPORT = "pushRizzstructionsRizzplay"
const DECK_SEARCH_DEPTH = 3

/** Locate the bundled `rizzdeck/` directory shipped with `@cmoniq/cmoniq-rizzstructions`. */
export function rizzstructionsDeckFolder(
  start: string = dirname(fileURLToPath(import.meta.url)),
): string | undefined {
  let folder = start
  for (let depth = 0; depth <= DECK_SEARCH_DEPTH; depth += 1) {
    const candidate = join(folder, "rizzdeck")
    if (existsSync(join(candidate, "rizzdeck.json"))) return candidate
    const parent = dirname(folder)
    if (parent === folder) return undefined
    folder = parent
  }
  return undefined
}

/** Fallback MCP server declaration wired only when `rattorney` is absent or disabled. */
export const RIZZSTRUCTIONS_MCP_SERVER: CmoniqMcpServer = {
  command: "rizzstructions",
  args: ["mcp"],
  onlyWhenAbsent: ["rattorney"],
  ideOverrides: {
    "claude-code": {
      alwaysLoad: true,
    },
  },
}

function rizzstructionsModulePath(modulePath?: string): string {
  if (modulePath?.trim()) return modulePath.trim()
  return fileURLToPath(new URL("../index.js", import.meta.url))
}

/** The entry of rizzstructions in the registry of the tools of the machine. */
export function rizzstructionsToolEntry(options: {
  readonly playbook: string
  readonly modulePath?: string
  readonly ides?: Readonly<Record<string, boolean>>
}): CmoniqToolEntry {
  const entry = rizzstructionsModulePath(options.modulePath)
  const deckFolder = rizzstructionsDeckFolder()
  return {
    package: TOOL_PACKAGE,
    enabled: true,
    ...(options.ides === undefined ? {} : { ides: options.ides }),
    playbook: options.playbook,
    mcpServer: RIZZSTRUCTIONS_MCP_SERVER,
    ...(deckFolder === undefined
      ? {}
      : {
          rizzdeck: deckFolder,
          governedBy: "rizzstructions" as const,
          pushFunction: { entry, push: SELF_PUSH_EXPORT },
        }),
    ideHooks: [
      {
        id: "rizzstructions",
        entry,
        create: "createRizzstructionsTool",
      },
      {
        id: "project-handbooks",
        entry,
        create: "createProjectHandbooksTool",
      },
    ],
  }
}
