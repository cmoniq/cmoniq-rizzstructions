import { existsSync, statSync } from "node:fs"
import { basename } from "node:path"
import type { CmoniqToolsRegistry } from "@cmoniq/cmoniq-config"
import { governedToolsOf, type GovernedTool } from "../rizzplays/governed-tools.js"
import { filesOfTool, listRizzplayFiles, rizzplayInputHashOf } from "../rizzplays/store.js"
import { sessionSurface } from "../rizzplays/surface.js"
import type { TargetRegistry } from "../targets/types.js"
import { readCmoniqToolsRegistry } from "./cmoniq-tools.js"

/**
 * Deterministic, fault-tolerant input revision fingerprint for `RuleCache`.
 *
 * Covers every stable input that feeds `compileRuntimeCatalogue`: playbook `targets.json`,
 * machine environment, `cmoniq-tools.json`, per-IDE rizzplay surface, governed tool
 * deck/config hashes, and stored rizzplay files.
 *
 * A broken or unreadable deck never throws: its failure token is folded into the revision so
 * healthy neighbour tools and playbook rules continue to refresh and serve uninterrupted.
 */

function fileStamp(path: string): string {
  try {
    const stat = statSync(path)
    return `${basename(path)}:${stat.mtimeMs}:${stat.size}`
  } catch {
    return `${basename(path)}:missing`
  }
}

function presentConfigFiles(tool: GovernedTool): string[] {
  return tool.configFiles.filter((file) => existsSync(file))
}

function deckInputToken(tool: GovernedTool, registry: CmoniqToolsRegistry): string {
  try {
    return rizzplayInputHashOf(tool.deck, presentConfigFiles(tool), registry)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return `error:${message}`
  }
}

function governedToolToken(
  tool: GovernedTool,
  registry: CmoniqToolsRegistry,
  program: string,
  env: NodeJS.ProcessEnv,
): Record<string, unknown> {
  return {
    name: tool.name,
    surface: sessionSurface(program, tool.name, env),
    deck: deckInputToken(tool, registry),
    stored: filesOfTool(env, tool.name).map(fileStamp).sort(),
  }
}

/**
 * Compute the cache revision token for one `(configDir, program)` runtime catalogue.
 *
 * Pure read-only inspection: never invokes push functions or mutates session state.
 */
export function catalogueInputRevision(
  registry: TargetRegistry | undefined,
  _configDir: string,
  program: string,
  machineEnv: readonly string[],
  env: NodeJS.ProcessEnv,
): string {
  const toolsRegistry = readCmoniqToolsRegistry(env)
  const governed = governedToolsOf(toolsRegistry)
  return JSON.stringify({
    registry: registry ?? null,
    machineEnv,
    tools: toolsRegistry,
    governed: governed.map((tool) => governedToolToken(tool, toolsRegistry, program, env)),
    storedRizzplays: listRizzplayFiles(env).map(fileStamp).sort(),
  })
}
