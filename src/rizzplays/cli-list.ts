/**
 * The command that refreshes the rizzplays of the governed tools and lists them.
 *
 * The command refreshes first, so that the list is never older than the decks of the machine.
 */
import { RIZZPLAYS_LISTED } from "../logging/events.js"
import { printResult, reportNote } from "../logging/output.js"
import { refreshRizzplays, type RizzplayRefreshResult } from "./refresh.js"
import { listRizzplayFiles, readStoredRizzplay } from "./store.js"

/** One rizzplay of the list: the tool, the surface, the file and what is in it. */
interface RizzplayListEntry {
  readonly tool: string
  readonly surface: string | null
  readonly file: string | null
  readonly status: "fresh" | "pushed" | "failed"
  readonly skills: number | null
  readonly reminders: number | null
  readonly conditionalInstructions: number | null
  readonly reason?: string
}

/** The status of every file of the refresh, by the path of the file. */
function statusesOf(
  results: readonly RizzplayRefreshResult[],
): Map<string, "fresh" | "pushed" | "failed"> {
  const statuses = new Map<string, "fresh" | "pushed" | "failed">()
  for (const result of results) {
    if (result.file !== undefined) statuses.set(result.file, result.status)
  }
  return statuses
}

/** The entry of a file of the store. */
function entryOf(path: string, status: "fresh" | "pushed" | "failed"): RizzplayListEntry | undefined {
  const stored = readStoredRizzplay(path)
  if (!stored) return undefined
  return {
    tool: stored.tool,
    surface: stored.surface,
    file: path,
    status,
    skills: stored.rizzplay.skills.length,
    reminders: stored.rizzplay.reminders.length,
    conditionalInstructions: stored.rizzplay.conditionalInstructions.length,
  }
}

/** The entry of a tool whose rizzplay is not in step. */
function failedEntry(result: RizzplayRefreshResult): RizzplayListEntry {
  return {
    tool: result.tool,
    surface: null,
    file: null,
    status: "failed",
    skills: null,
    reminders: null,
    conditionalInstructions: null,
    ...(result.reason !== undefined ? { reason: result.reason } : {}),
  }
}

/**
 * The `rizzplays list` command.
 *
 * The answer is the exit code: 0 when every rizzplay of the machine is in step, 1 when a tool
 * could not write its rizzplay.
 */
export async function runRizzplaysList(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<number> {
  const asJson = args.includes("--json")
  const before = new Set(listRizzplayFiles(env))
  const results = await refreshRizzplays(env)
  const after = listRizzplayFiles(env)
  const statuses = statusesOf(results)

  const entries: RizzplayListEntry[] = []
  for (const path of after) {
    const entry = entryOf(path, statuses.get(path) ?? "fresh")
    if (entry) entries.push(entry)
  }
  for (const result of results) {
    if (result.status !== "failed") continue
    if (result.file !== undefined && after.includes(result.file)) continue
    entries.push(failedEntry(result))
  }

  for (const path of [...before].filter((file) => !after.includes(file))) {
    reportNote(`the rizzplay ${path} was taken out of the store`, RIZZPLAYS_LISTED, { file: path })
  }
  for (const entry of entries) {
    reportNote(`${entry.tool} (${entry.surface ?? "no surface"}): ${entry.status}`, RIZZPLAYS_LISTED, {
      tool: entry.tool,
      surface: entry.surface ?? "",
      status: entry.status,
      file: entry.file ?? "",
    })
  }

  const failed = entries.filter((entry) => entry.status === "failed")
  if (asJson) {
    printResult(
      JSON.stringify({ command: "rizzplays list", ok: failed.length === 0, rizzplays: entries }, null, 2),
    )
    return failed.length === 0 ? 0 : 1
  }
  for (const entry of entries) {
    const counts = `skills=${entry.skills ?? "-"} reminders=${entry.reminders ?? "-"} instructions=${entry.conditionalInstructions ?? "-"}`
    printResult(`${entry.tool}  ${entry.surface ?? "-"}  ${entry.status}  ${entry.file ?? "-"}  ${counts}`)
  }
  return failed.length === 0 ? 0 : 1
}
