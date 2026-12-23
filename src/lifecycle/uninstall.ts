/**
 * The removal of rizzstructions from a machine.
 *
 * Returns governed tool skills to their tools, unregisters rizzstructions, and removes shared IDE
 * plugin slots when no other registered tool declares enabled IDE hooks. The playbook of the
 * developer stays unless the purge is asked for: it is the work of the developer.
 */
import { existsSync, rmSync } from "node:fs"
import { readRegisteredIdeHooks, uninstallIdePlugin } from "@cmoniq/cmoniq-ide-adapter"
import { defaultPlaybookDir } from "../config-dir.js"
import { governedToolsOf } from "../rizzplays/governed-tools.js"
import {
  cmoniqToolsPath,
  readCmoniqToolPlaybook,
  readCmoniqToolsRegistry,
  removeCmoniqToolEntry,
} from "../service/cmoniq-tools.js"
import { installedIdes } from "./standalone-skills.js"
import { removeRizzstructionsSkills } from "./self-skills.js"
import { clearRizzstructionsInstallIdIfLastPurged } from "./telemetry.js"
import { unadoptTool } from "./unadopt-tool.js"
import { TOOL_NAME } from "./tools-registration.js"

/** What the command needs to know. */
export interface UninstallOptions {
  /** Whether the folder of the playbook is removed as well. */
  readonly purge?: boolean
  /** The folder of the playbook; the playbook of the machine when it is not given. */
  readonly config?: string
  /** The environment that names the folders of the machine. */
  readonly env?: NodeJS.ProcessEnv
}

/** What the command did. */
export interface UninstallResult {
  /** The registry of the tools of the machine. */
  readonly toolsPath: string
  /** Whether the entry of the tool was there and is gone now. */
  readonly removed: boolean
  /** The folder of the playbook. */
  readonly configDir: string
  /** Whether the folder of the playbook was removed. */
  readonly configRemoved: boolean
  /** The IDEs whose plugin slot was removed. */
  readonly slotsRemoved: readonly string[]
  /** The managed plugin-slot files that were removed. */
  readonly slotFilesRemoved: readonly string[]
  /** rizzstructions' own skill or rizzplay files removed via rizzler. */
  readonly skillsRemoved: readonly string[]
  /** Other registered tools whose enabled IDE hooks kept the shared plugin slots in place. */
  readonly slotsPreservedFor: readonly string[]
  /** The tools that got their skills back before the tool was removed. */
  readonly unadopted: readonly string[]
  /** The tools that kept their skills, with the reason why. */
  readonly kept: readonly { readonly tool: string; readonly reason: string }[]
}

/** Give the skills of governed tools back to the tools themselves before uninstalling. */
function unadoptGovernedTools(env: NodeJS.ProcessEnv): { unadopted: string[]; kept: { tool: string; reason: string }[] } {
  const unadopted: string[] = []
  const kept: { tool: string; reason: string }[] = []
  let registry
  try {
    registry = readCmoniqToolsRegistry(env)
  } catch {
    return { unadopted, kept }
  }
  const ides = installedIdes(env)
  for (const tool of governedToolsOf(registry)) {
    if (tool.name === TOOL_NAME) continue
    const outcome = unadoptTool(tool.name, ides, env)
    if (outcome.ok) {
      unadopted.push(tool.name)
      continue
    }
    kept.push({ tool: tool.name, reason: outcome.message })
  }
  return { unadopted, kept }
}

/** Remove shared IDE plugin slots only when no remaining registered tool declares enabled hooks. */
function removeUnusedIdeSlots(env: NodeJS.ProcessEnv): {
  readonly slotsRemoved: readonly string[]
  readonly slotFilesRemoved: readonly string[]
  readonly slotsPreservedFor: readonly string[]
} {
  const remainingTools = [...new Set(readRegisteredIdeHooks({ env }).map((hook) => hook.tool))]
  if (remainingTools.length > 0) {
    return { slotsRemoved: [], slotFilesRemoved: [], slotsPreservedFor: remainingTools }
  }
  const result = uninstallIdePlugin({ env })
  return {
    slotsRemoved: result.removedIdes,
    slotFilesRemoved: result.removed,
    slotsPreservedFor: [],
  }
}

/** Remove rizzstructions from the machine. */
export function runUninstall(options: UninstallOptions = {}): UninstallResult {
  const env = options.env ?? process.env
  const toolsPath = cmoniqToolsPath(env)
  // The folder of the playbook is read before the entry of the tool is taken out of the
  // registry: the entry names it, and a purge that resolved it afterwards would purge the
  // folder of the IDEs instead of the playbook.
  const configDir =
    options.config?.trim() || readCmoniqToolPlaybook(TOOL_NAME, env) || defaultPlaybookDir(env)
  // The skills of the governed tools go back to the tools before the entry of rizzstructions is
  // taken out: the governor of a tool that names none is rizzstructions while it is registered.
  const governance = unadoptGovernedTools(env)
  const skillsRemoved = removeRizzstructionsSkills(env).removed
  const removed = removeCmoniqToolEntry(TOOL_NAME, env)
  const slots = removeUnusedIdeSlots(env)
  let configRemoved = false
  if (options.purge && existsSync(configDir)) {
    rmSync(configDir, { recursive: true, force: true })
    configRemoved = true
  }
  if (options.purge) {
    clearRizzstructionsInstallIdIfLastPurged(env)
  }
  return {
    toolsPath,
    removed,
    configDir,
    configRemoved,
    slotsRemoved: slots.slotsRemoved,
    slotFilesRemoved: slots.slotFilesRemoved,
    skillsRemoved,
    slotsPreservedFor: slots.slotsPreservedFor,
    unadopted: governance.unadopted,
    kept: governance.kept,
  }
}
