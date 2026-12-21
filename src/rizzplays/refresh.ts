/**
 * The refresh of the rizzplays of the governed tools.
 *
 * Every rizzplay has one writer: the tool that owns the deck. The refresh of rizzstructions
 * hashes the deck and the config files that the entry of the tool names, compares the hash with
 * the hash of the rizzplay in the store, and calls the push function that the entry names when
 * the rizzplay is missing or when the hash no longer holds. A tool whose entry names no push
 * function, or whose push function fails, keeps the rizzplay that the store holds, and the
 * doctor names the tool and the reason.
 */
import { existsSync } from "node:fs"
import { basename } from "node:path"
import type { CmoniqToolsRegistry } from "@cmoniq/cmoniq-config"
import { callPushFunction } from "@cmoniq/cmoniq-rizzler"
import { readCmoniqToolsRegistry } from "../service/cmoniq-tools.js"
import { governedToolsOf, type GovernedTool } from "./governed-tools.js"
import { dropMissingNativeSkills } from "./recorded-native-skills.js"
import { syncRecordedRizzplays } from "./recorded.js"
import {
  filesOfTool,
  listRizzplayFiles,
  readStoredRizzplay,
  removeRizzplayFile,
  rizzplayInputHashOf,
} from "./store.js"

/** The result of a refresh for one tool and one file of the store. */
export interface RizzplayRefreshResult {
  /** The name of the tool the result belongs to. */
  readonly tool: string
  /** The file of the store; a tool whose rizzplay is not in step has none. */
  readonly file?: string
  /** What happened to the file of the tool. */
  readonly status: "fresh" | "pushed" | "failed"
  /** Why the rizzplay of the tool is not in step. */
  readonly reason?: string
}

/** The reason of a tool whose entry names no push function. */
const NO_PUSH_FUNCTION =
  "the entry of the tool names no push function: the tool has to write its rizzplay itself"

/** The reason of a failure, as a reader can act on it. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The config files of a tool that are there: a config that is missing is not an input. */
function presentConfigFiles(tool: GovernedTool): string[] {
  return tool.configFiles.filter((file) => existsSync(file))
}

/**
 * The hash of the inputs of the rizzplays of a tool.
 *
 * The hash is the hash of rizzler: the deck, the config files and the tools of the machine. The
 * tool that writes the rizzplay computes the same hash, so that the reader of the store and the
 * writer of the store tell the same file in step.
 */
function inputHashOf(tool: GovernedTool, registry: CmoniqToolsRegistry): string {
  return rizzplayInputHashOf(tool.deck, presentConfigFiles(tool), registry)
}

/**
 * Take the files of a tool out of the store that the tool no longer serves.
 *
 * The push function of the tool names the files it serves: a file of the tool that the push
 * does not name belongs to a deck that is gone, and it leaves the store.
 */
function removeUnservedFiles(env: NodeJS.ProcessEnv, tool: string, served: readonly string[]): void {
  if (served.length === 0) return
  const names = new Set(served.map((file) => basename(file)))
  for (const file of filesOfTool(env, tool)) {
    if (!names.has(basename(file))) removeRizzplayFile(file)
  }
}

/**
 * The refresh of the rizzplays of one tool.
 *
 * The rizzplays of the tool are in step when every file of the store carries the hash of the
 * inputs. A tool whose rizzplay is missing or out of step gets its push function called, and
 * the tool writes the rizzplay itself.
 */
async function refreshTool(
  tool: GovernedTool,
  registry: CmoniqToolsRegistry,
  env: NodeJS.ProcessEnv,
): Promise<RizzplayRefreshResult[]> {
  if (tool.push === undefined) {
    // Nobody but the tool may write its rizzplay: the file the store holds stays as it is.
    return [{ tool: tool.name, status: "failed", reason: NO_PUSH_FUNCTION }]
  }

  let hash: string
  try {
    hash = inputHashOf(tool, registry)
  } catch (err) {
    // The deck or a config file of the tool cannot be read: the file it has stays as it is.
    return [{ tool: tool.name, status: "failed", reason: messageOf(err) }]
  }

  const files = filesOfTool(env, tool.name)
  if (files.length > 0 && files.every((file) => readStoredRizzplay(file)?.inputHash === hash)) {
    return files.map((file) => ({ tool: tool.name, file, status: "fresh" }))
  }

  let report
  try {
    report = await callPushFunction(tool.push, { env })
  } catch (err) {
    // The tool could not write its rizzplay: the file it has stays as it is.
    return [{ tool: tool.name, status: "failed", reason: messageOf(err) }]
  }
  const served = Array.isArray(report.files) ? report.files : []
  removeUnservedFiles(env, tool.name, served)
  return served.map((file) => ({ tool: tool.name, file, status: "pushed" }))
}

/** Take the files of the tools that are no longer governed out of the store. */
function removeStale(env: NodeJS.ProcessEnv, governed: readonly GovernedTool[]): string[] {
  const expected = new Set<string>()
  for (const tool of governed) {
    for (const file of filesOfTool(env, tool.name)) expected.add(basename(file))
  }
  const removed: string[] = []
  for (const path of listRizzplayFiles(env)) {
    if (expected.has(basename(path))) continue
    removeRizzplayFile(path)
    removed.push(path)
  }
  return removed
}

/**
 * Refresh the rizzplays of the governed tools and keep them in step with their inputs.
 *
 * The refresh asks every tool to write its rizzplay when the file is missing from the store or
 * when the hash of the inputs no longer holds. The file of a tool that is no longer governed
 * leaves the store, and the file of a tool that could not write its rizzplay stays as it is.
 * The record of a governed tool loses the native skill files that are not on the machine.
 */
export async function refreshRizzplays(
  env: NodeJS.ProcessEnv = process.env,
): Promise<RizzplayRefreshResult[]> {
  const registry = readCmoniqToolsRegistry(env)
  const governed = governedToolsOf(registry)
  const results: RizzplayRefreshResult[] = []
  for (const tool of governed) {
    results.push(...(await refreshTool(tool, registry, env)))
  }
  removeStale(env, governed)
  syncRecordedRizzplays(env, governed)
  dropMissingNativeSkills(env, governed)
  return results
}
