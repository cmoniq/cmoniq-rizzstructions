/**
 * CLI handler for `rizzstructions adherence [--rizz <id>] [--since <YYYY-MM-DD>] [--history <dir>] [--config <dir>] [--json]`
 * (`SRQ-RIZ-086`, `SRQ-RIZ-071`).
 */
import { join } from "node:path"
import { defaultConfigDir } from "../config-dir.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import { serviceStateDir } from "../service/address.js"
import { AdherenceDirectoryError, evaluateAdherence, parseSinceDate, type AdherenceReport } from "./evaluate.js"

const ADHERENCE_USAGE = "rizzstructions adherence [--rizz <id>] [--since <YYYY-MM-DD>] [--history <dir>] [--config <dir>] [--json]"

interface ParsedAdherenceArgs {
  readonly rizzId?: string
  readonly since?: string
  readonly historyDir?: string
  readonly configDir?: string
  readonly json: boolean
  readonly error?: string
}

function parseAdherenceArgs(argv: readonly string[]): ParsedAdherenceArgs {
  let rizzId: string | undefined
  let since: string | undefined
  let historyDir: string | undefined
  let configDir: string | undefined
  let json = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (arg === "--json") {
      json = true
      continue
    }
    if (arg === "--rizz" || arg === "--since" || arg === "--history" || arg === "--config") {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith("-") || value.trim() === "") {
        return { json, error: `${arg} requires a value.` }
      }
      if (arg === "--rizz") rizzId = value
      else if (arg === "--since") since = value
      else if (arg === "--history") historyDir = value
      else configDir = value
      i += 1
      continue
    }
    return { json, error: `unexpected argument "${arg}".` }
  }

  return { rizzId, since, historyDir, configDir, json }
}

function formatMoment(ms: number | null): string {
  return ms === null ? "never" : new Date(ms).toISOString()
}

function formatHumanReport(report: AdherenceReport): string {
  const sinceSuffix = report.since ? ` since ${report.since}` : ""
  const lines: string[] = [
    `Adherence (${report.sessionsScanned} session histories in ${report.historyDir}${sinceSuffix})`,
    `Totals: deliveries=${report.totals.deliveries} followed=${report.totals.followed} not-followed=${report.totals.notFollowed} not-needed=${report.totals.notNeeded} unmeasurable=${report.totals.unmeasurable}`,
    `Evidence: confirmed=${report.evidence.confirmed.deliveries} (${report.evidence.confirmed.steps} steps) legacy-estimates=${report.evidence.legacyEstimates.deliveries} (${report.evidence.legacyEstimates.selectionOnlySteps} selection-only, ${report.evidence.legacyEstimates.unconfirmedLegacySteps} unconfirmed-legacy steps) unknown=${report.evidence.unknown.steps} steps`,
  ]
  if (report.rizzes.length === 0) {
    lines.push("No matching rizzes found.")
  } else {
    for (const rizz of report.rizzes) {
      lines.push(
        `  ${rizz.id}  deliveries=${rizz.deliveries} followed=${rizz.followed} not-followed=${rizz.notFollowed} not-needed=${rizz.notNeeded} unmeasurable=${rizz.unmeasurable} last-delivered=${formatMoment(rizz.lastDeliveredAt)} last-followed=${formatMoment(rizz.lastFollowedAt)}`,
      )
    }
  }
  if (report.checks.length === 0) {
    lines.push("Adherence checks: none")
  } else {
    lines.push("Adherence checks:")
    for (const check of report.checks) {
      lines.push(
        `  ${check.check} (${check.rizzId}, ${check.where})  failed-delivered=${check.failed.delivered} failed-not-delivered=${check.failed.notDelivered} passed-delivered=${check.passed.delivered} passed-not-delivered=${check.passed.notDelivered} errors=${check.errors} no-author-session=${check.noAuthorSession}`,
      )
    }
  }
  return lines.join("\n")
}

/** Run `rizzstructions adherence` and return its process exit code (`0` on success, `2` on invalid input). */
export async function runAdherenceCommand(argv: readonly string[]): Promise<number> {
  const parsed = parseAdherenceArgs(argv)
  if (parsed.error) {
    reportRefusal(`REFUSED: ${parsed.error} Run: ${ADHERENCE_USAGE}`, CLI_REFUSED)
    return 2
  }

  let sinceMs: number | undefined
  if (parsed.since !== undefined) {
    sinceMs = parseSinceDate(parsed.since)
    if (sinceMs === undefined) {
      reportRefusal(
        `REFUSED: invalid --since date "${parsed.since}" (expected YYYY-MM-DD). Run: ${ADHERENCE_USAGE}`,
        CLI_REFUSED,
      )
      return 2
    }
  }

  const historyDir = parsed.historyDir ?? join(serviceStateDir(), "history")
  const configDir = parsed.configDir ?? defaultConfigDir()

  let report: AdherenceReport
  try {
    report = await evaluateAdherence({
      historyDir,
      explicitHistoryDir: parsed.historyDir !== undefined,
      configDir,
      rizzId: parsed.rizzId,
      sinceMs,
      env: process.env,
    })
  } catch (error) {
    if (error instanceof AdherenceDirectoryError) {
      reportRefusal(
        `REFUSED: history directory "${error.dir}" cannot be read (${error.reason}). Run: ${ADHERENCE_USAGE}`,
        CLI_REFUSED,
      )
      return 2
    }
    throw error
  }

  if (parsed.json) {
    printResult(JSON.stringify({ command: "adherence", ...report }, null, 2))
    return 0
  }

  printResult(formatHumanReport(report))
  return 0
}
