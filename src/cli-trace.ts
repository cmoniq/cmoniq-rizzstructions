import { join } from "node:path"
import { readFlag } from "./cli-levels.js"
import { CLI_REFUSED } from "./logging/events.js"
import { printResult, reportRefusal } from "./logging/output.js"
import { governorWithTools, governedTools } from "./rizzplays/governed-prompts.js"
import { serviceStateDir } from "./service/address.js"
import { readHistoryTrace, type HistoryTraceEntry } from "./service/history-trace.js"
import { formatOpeningFootprint, summarizeOpeningFootprint } from "./service/opening-footprint.js"

/**
 * One entry of the trace, with the tool that governs the prompt when there is one.
 *
 * A prompt of a rizzplay belongs to the tool that governs it: the trace names the tool, so
 * that the user sees whose words he is reading.
 */
type GovernedTraceEntry = HistoryTraceEntry & { readonly governedBy?: string }

/** How many entries the trace shows when the run names no number. */
const DEFAULT_TRACE_TAIL = 30

/** Execute `rizzstructions trace` (tail entries or `--opening` footprint summary). */
export async function runTraceCommand(rest: readonly string[]): Promise<number> {
  const historyDir = readFlag(rest, "--history") ?? join(serviceStateDir(), "history")
  const session = readFlag(rest, "--session")
  if (rest.includes("--opening")) {
    const openingFootprint = summarizeOpeningFootprint(historyDir, {
      ...(session !== undefined ? { session } : {}),
    })
    if (rest.includes("--json")) {
      printResult(JSON.stringify({ command: "trace", openingFootprint }, null, 2))
      return 0
    }
    for (const line of formatOpeningFootprint(openingFootprint)) printResult(line)
    return 0
  }
  const tailText = readFlag(rest, "--tail") ?? String(DEFAULT_TRACE_TAIL)
  const tail = Number(tailText)
  if (!Number.isInteger(tail) || tail < 1) {
    reportRefusal(
      `REFUSED: --tail is "${tailText}", and it must be a whole number from 1. Run: rizzstructions trace --tail ${DEFAULT_TRACE_TAIL}`,
      CLI_REFUSED,
    )
    return 2
  }
  const entries = readHistoryTrace(historyDir, { session, tail })
  // A prompt of a rizzplay belongs to the tool that governs it: the trace names the tool, so
  // that the user sees whose words he is reading.
  const tools = governedTools()
  const governed: GovernedTraceEntry[] = (entries ?? []).map((entry) => {
    const governedBy = governorWithTools(entry.ruleId, tools)
    return governedBy ? { ...entry, governedBy } : entry
  })
  if (rest.includes("--json")) {
    const { buildRizzstructionsDiagnosticUiLink } = await import("./ui/ui-link.js")
    const uiLink = buildRizzstructionsDiagnosticUiLink(session, process.env)
    printResult(JSON.stringify({ command: "trace", entries: governed, ...(uiLink ? { uiLink } : {}) }, null, 2))
    return 0
  }
  if (!entries) {
    printResult(`No history of a session found in ${historyDir}.`)
    return 0
  }
  for (const e of governed) {
    const extra = [
      e.form ? `form=${e.form}` : "",
      e.reason ? `reason=${e.reason}` : "",
      e.governedBy ? `governedBy=${e.governedBy}` : "",
    ]
      .filter(Boolean)
      .join(" ")
    printResult(
      `${new Date(e.at).toISOString()} [${e.action}] ${e.ruleId} on=${e.event} ses=${e.program}/${e.sessionID}${extra ? ` ${extra}` : ""}`,
    )
  }
  return 0
}
