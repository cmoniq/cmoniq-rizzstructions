/**
 * The unadoption of the skills of a tool: the tool delivers them itself again.
 *
 * The command gives the skills of a tool back to the tool: the governor of the tool changes, the
 * rizzplay of the tool is taken out of the store, and the tool writes its own skills into the
 * skill folders of the IDEs - through rizzler, which knows the IDEs of the machine and keeps the
 * record of the files it wrote.
 */
import type { AgenticIde } from "@cmoniq/cmoniq-ide-adapter"
import { installToolSkills } from "@cmoniq/cmoniq-rizzler"
import { filesOfTool, removeRizzplayFile } from "../rizzplays/store.js"
import { cmoniqToolsPath, readCmoniqToolsRegistry, upsertCmoniqToolEntry } from "../service/cmoniq-tools.js"
import { deckOf, governorOf } from "./tool-governance.js"

/** What the unadoption of a tool did. */
interface UnadoptToolResult {
  /** The name of the tool that was unadopted. */
  readonly tool: string
  /** The IDEs the skills were written for. */
  readonly ides: readonly AgenticIde[]
  /** The files that were written: the native skills of the tool. */
  readonly written: readonly string[]
  /** The files of the rizzplay that were taken out of the store. */
  readonly removed: readonly string[]
}

/** The answer of the unadoption of a tool. */
export type UnadoptToolOutcome =
  | { readonly ok: true; readonly result: UnadoptToolResult }
  | { readonly ok: false; readonly message: string; readonly wayOut: string }

/** The way out of a refusal that the doctor of the installation names. */
const DOCTOR_WAY_OUT = "rizzstructions doctor"

/** The reason of a failure, as a reader can act on it. */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * Unadopt the skills of a tool: the tool writes them itself again.
 *
 * The tool keeps every other field of its entry; only the governor, the recorded native skills
 * and the record of the compiled rizzplay change. A deck that cannot be compiled changes
 * nothing at all.
 */
export function unadoptTool(
  tool: string,
  ides: readonly AgenticIde[],
  env: NodeJS.ProcessEnv = process.env,
): UnadoptToolOutcome {
  let registry
  try {
    registry = readCmoniqToolsRegistry(env)
  } catch (err) {
    return { ok: false, message: messageOf(err), wayOut: DOCTOR_WAY_OUT }
  }

  const entry = registry.tools[tool]
  if (entry === undefined) {
    return {
      ok: false,
      message: `the tool "${tool}" has no entry in the registry of the tools (${cmoniqToolsPath(env)}).`,
      wayOut: DOCTOR_WAY_OUT,
    }
  }
  if (governorOf(entry, registry) !== "rizzstructions") {
    return {
      ok: false,
      message: `the tool "${tool}" is not governed by rizzstructions.`,
      wayOut: `rizzstructions adopt ${tool}`,
    }
  }
  const deck = deckOf(entry)
  if (deck === undefined) {
    return {
      ok: false,
      message: `the tool "${tool}" has no rizzdeck: there are no skills to write.`,
      wayOut: DOCTOR_WAY_OUT,
    }
  }

  // The tool takes the skills back: the governor changes first, so that rizzler writes the skill
  // files of the tool instead of a rizzplay, and the rizzplay leaves the store.
  const { rizzplay: _compiled, ...rest } = entry
  upsertCmoniqToolEntry(tool, { ...rest, governedBy: "self" }, env)
  const removed = filesOfTool(env, tool)
  for (const path of removed) removeRizzplayFile(path)

  let report
  try {
    report = installToolSkills({ tool, ides, env })
  } catch (err) {
    return {
      ok: false,
      message: `the skills of the tool "${tool}" could not be written: ${messageOf(err)}`,
      wayOut: DOCTOR_WAY_OUT,
    }
  }

  return {
    ok: true,
    result: {
      tool,
      ides: [...ides],
      // The files are named in the order of the record of the tool, so that the report and the
      // registry name the same list.
      written: [...report.written, ...report.unchanged].sort(),
      removed,
    },
  }
}
