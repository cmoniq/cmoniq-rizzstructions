/**
 * The registration of rizzstructions in the registry of the tools of the machine.
 *
 * The registry (`~/.config/cmoniq/cmoniq-tools.json`) tells the interface of the agentic IDEs
 * which module answers the events of a session. The entry of rizzstructions names the build of
 * this package and the folder of its playbook; the interface reads the entry and loads it.
 */
import { fileURLToPath } from "node:url"
import type { CmoniqToolEntry } from "@cmoniq/cmoniq-config"

/** The name of the tool in the registry of the tools of the machine. */
export const TOOL_NAME = "rizzstructions"

/** The name of the package in the registry of the tools of the machine. */
const TOOL_PACKAGE = "@cmoniq/cmoniq-rizzstructions"

/**
 * The build of rizzstructions that the registry names.
 *
 * The registry points at `dist/src/index.js` beside the running module; a caller that keeps the
 * build elsewhere names it.
 */
function rizzstructionsModulePath(modulePath?: string): string {
  if (modulePath?.trim()) return modulePath.trim()
  return fileURLToPath(new URL("../index.js", import.meta.url))
}

/** The entry of rizzstructions in the registry of the tools of the machine. */
export function rizzstructionsToolEntry(options: {
  readonly playbook: string
  readonly modulePath?: string
}): CmoniqToolEntry {
  const entry = rizzstructionsModulePath(options.modulePath)
  return {
    package: TOOL_PACKAGE,
    enabled: true,
    playbook: options.playbook,
    // Both tools of rizzstructions answer the events of a session: the instructions that are
    // due, and the project handbook that fits the work. The registry names them both, so
    // that the interface of the agentic IDEs loads them both.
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
