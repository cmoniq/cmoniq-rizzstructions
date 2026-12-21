/**
 * The removal of rizzstructions from a machine.
 *
 * The command gives the skills of the tools it governs back to the tools themselves, takes the
 * entry of the tool out of the registry of the tools of the machine and keeps every other tool
 * as it is. The playbook of the developer stays unless it is asked for: the rules of a session
 * are the developer's own work.
 */
import { existsSync, rmSync } from "node:fs"
import { governedToolsOf } from "../rizzplays/governed-tools.js"
import { cmoniqToolsPath, readCmoniqToolsRegistry, removeCmoniqToolEntry } from "../service/cmoniq-tools.js"
import { installedIdes } from "./standalone-skills.js"
import { unadoptTool } from "./unadopt-tool.js"
import { TOOL_NAME } from "./tools-registration.js"

/** What the command needs to know. */
export interface UninstallOptions {
  /** Whether the folder of the playbook is removed as well. */
  readonly removeConfig?: boolean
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
  /** The tools that got their skills back before the tool was removed. */
  readonly unadopted: readonly string[]
  /** The tools that kept their skills, with the reason why. */
  readonly kept: readonly { readonly tool: string; readonly reason: string }[]
}

/**
 * Give the skills of the tools rizzstructions governs back to the tools themselves.
 *
 * A tool that writes its own skills again is a tool that does not need rizzstructions: the
 * removal of rizzstructions must not take the skills of a tool away.
 */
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
    const outcome = unadoptTool(tool.name, ides, env)
    if (outcome.ok) {
      unadopted.push(tool.name)
      continue
    }
    kept.push({ tool: tool.name, reason: outcome.message })
  }
  return { unadopted, kept }
}

/** Remove rizzstructions from the machine. */
export function runUninstall(options: UninstallOptions = {}): UninstallResult {
  const env = options.env ?? process.env
  const toolsPath = cmoniqToolsPath(env)
  // The skills of the governed tools go back to the tools before the entry of rizzstructions is
  // taken out: the governor of a tool that names none is rizzstructions while it is registered.
  const governance = unadoptGovernedTools(env)
  const removed = removeCmoniqToolEntry(TOOL_NAME, env)
  const configDir = options.config?.trim() || ""
  let configRemoved = false
  if (options.removeConfig && configDir && existsSync(configDir)) {
    rmSync(configDir, { recursive: true, force: true })
    configRemoved = true
  }
  return {
    toolsPath,
    removed,
    configDir,
    configRemoved,
    unadopted: governance.unadopted,
    kept: governance.kept,
  }
}
