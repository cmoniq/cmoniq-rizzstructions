/**
 * The adoption of the skills of a tool: rizzstructions takes them over.
 *
 * The command moves the tool into the hands of rizzstructions: the registry names
 * `governedBy: "rizzstructions"`, the rizzplay of the tool is written by the tool itself, and
 * the native skills the tool had written are deleted - only those, and only the ones that lie in
 * the skill folder of an IDE. A tool that cannot write its rizzplay leaves the machine as it was.
 */
import type { CmoniqToolEntry, CmoniqToolsRegistry } from "@cmoniq/cmoniq-config"
import { removeSkillFilesOfIdes } from "@cmoniq/cmoniq-rizzler"
import { defaultConfigDir, defaultPlaybookDir } from "../config-dir.js"
import { refreshRizzplays, type RizzplayRefreshResult } from "../rizzplays/refresh.js"
import { primaryRizzplayFile } from "../rizzplays/recorded.js"
import { cmoniqToolsPath, readCmoniqToolsRegistry, upsertCmoniqToolEntry } from "../service/cmoniq-tools.js"
import { ignoreGeneratedFolders } from "./gitignore.js"
import { deckOf, nativeSkillsOf, namedGovernor } from "./tool-governance.js"

/** What the adoption of a tool did. */
interface AdoptToolResult {
  /** The name of the tool that was adopted. */
  readonly tool: string
  /** The rizzdeck the rizzplay was compiled from. */
  readonly deck: string
  /** The files of the rizzplay of the tool. */
  readonly rizzplays: readonly string[]
  /** The file of the rizzplay that the registry of the tools names. */
  readonly rizzplay: string
  /** The native skills that were deleted. */
  readonly removed: readonly string[]
  /** The recorded files that were kept: they are not the skill file of an IDE. */
  readonly kept: readonly string[]
  /** Whether the playbook ignores the generated files. */
  readonly ignored: boolean
}

/** The answer of the adoption of a tool. */
export type AdoptToolOutcome =
  | { readonly ok: true; readonly result: AdoptToolResult }
  | { readonly ok: false; readonly message: string; readonly wayOut: string }

/** The way out of a refusal that the doctor of the installation names. */
const DOCTOR_WAY_OUT = "rizzstructions doctor"

/** The reason of a failure, as a reader can act on it. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** The registry of the tools of the machine, or the reason why it cannot be read. */
function readRegistry(env: NodeJS.ProcessEnv): { ok: true; registry: CmoniqToolsRegistry } | { ok: false; message: string } {
  try {
    return { ok: true, registry: readCmoniqToolsRegistry(env) }
  } catch (err) {
    return { ok: false, message: messageOf(err) }
  }
}

/**
 * Make the playbook ignore the generated files.
 *
 * The store of the rizzplays is generated, and the folder that holds it is the one the machine
 * reads the playbook from.
 */
function ignoreGenerated(env: NodeJS.ProcessEnv): boolean {
  return ignoreGeneratedFolders([defaultConfigDir(env), defaultPlaybookDir(env)])
}

/**
 * Adopt the skills of a tool: rizzstructions delivers them from the rizzplay.
 *
 * The tool keeps every other field of its entry and every other tool of the registry; only the
 * governor, the recorded native skills and the record of the rizzplay change. A tool that
 * cannot write its rizzplay restores the entry of the tool and refuses, so that a broken deck
 * never takes the prompts of a tool away.
 */
export async function adoptTool(
  tool: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AdoptToolOutcome> {
  const read = readRegistry(env)
  if (!read.ok) return { ok: false, message: read.message, wayOut: DOCTOR_WAY_OUT }

  const entry = read.registry.tools[tool]
  if (entry === undefined) {
    return {
      ok: false,
      message: `the tool "${tool}" has no entry in the registry of the tools (${cmoniqToolsPath(env)}).`,
      wayOut: DOCTOR_WAY_OUT,
    }
  }
  const deck = deckOf(entry)
  if (deck === undefined) {
    return {
      ok: false,
      message: `the tool "${tool}" has no rizzdeck in the registry of the tools.`,
      wayOut: DOCTOR_WAY_OUT,
    }
  }
  if (namedGovernor(entry) === "rizzstructions") {
    return {
      ok: false,
      message: `the tool "${tool}" is already governed by rizzstructions.`,
      wayOut: `rizzstructions unadopt ${tool}`,
    }
  }

  const before = { ...entry }
  upsertCmoniqToolEntry(tool, { ...entry, governedBy: "rizzstructions", nativeSkills: [] }, env)

  let refresh: RizzplayRefreshResult[]
  try {
    refresh = await refreshRizzplays(env)
  } catch (err) {
    // The machine cannot answer the refresh: the entry of the tool is put back, so that the
    // machine is as it was before the adoption.
    upsertCmoniqToolEntry(tool, before, env)
    return {
      ok: false,
      message: `the rizzplay of the tool "${tool}" could not be written: ${messageOf(err)}`,
      wayOut: DOCTOR_WAY_OUT,
    }
  }
  const failure = refresh.find((result) => result.tool === tool && result.status === "failed")
  if (failure !== undefined) {
    // The tool could not write its rizzplay: the entry of the tool is put back, so that the
    // machine is as it was before the adoption.
    upsertCmoniqToolEntry(tool, before, env)
    return {
      ok: false,
      message: `the rizzplay of the tool "${tool}" could not be written: ${failure.reason ?? "the tool could not write its rizzplay"}.`,
      wayOut: DOCTOR_WAY_OUT,
    }
  }

  // The skill files the tool wrote go: rizzler knows the skill folders of the IDEs and removes
  // the files of a tool that lie in them.
  const removal = removeSkillFilesOfIdes(nativeSkillsOf(before), env)
  const rizzplays = refresh.filter((result) => result.tool === tool).map((result) => result.file ?? "")
  const rizzplay = primaryRizzplayFile(env, tool) ?? rizzplays[0] ?? ""

  // The registry names the file of the rizzplay, so that a reader of the registry knows where
  // the prompts of the tool live without knowing the rules of the store.
  const adopted: CmoniqToolEntry = { ...entry, governedBy: "rizzstructions", nativeSkills: [] }
  upsertCmoniqToolEntry(
    tool,
    rizzplay.length > 0 ? { ...adopted, rizzplay } : adopted,
    env,
  )

  return {
    ok: true,
    result: {
      tool,
      deck,
      rizzplays,
      rizzplay,
      removed: removal.removed,
      kept: removal.kept,
      ignored: ignoreGenerated(env),
    },
  }
}
