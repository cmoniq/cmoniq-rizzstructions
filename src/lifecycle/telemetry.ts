/**
 * Telemetry CLI handlers and fail-open lifecycle telemetry wiring for rizzstructions (SRQ-RIZ-078).
 */
import { join } from "node:path"
import {
  clearInstallIdIfLastToolPurged,
  finalizeToolCliTelemetry,
  maybeDispatchToolDailyPulse,
  maybeDispatchToolUninstallPulse,
  readTelemetryDoctorStatus,
  recordToolUsageActivity,
  runFeedbackCliCommand,
  runTelemetryCliCommand,
  type PulseSendResult,
  type TelemetryDoctorStatus,
  type TelemetryFetch,
  type ToolTelemetryIdentity,
} from "@cmoniq/cmoniq-config"
import { collectProblemEventCounts, redactText } from "@cmoniq/cmoniq-logging"
import { VERSION } from "../cli-help.js"
import type { LevelNode } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"

const RIZZSTRUCTIONS_TOOL = "rizzstructions"
const SKIP_CLI_TELEMETRY = new Set(["hook", "serve", "mcp", "ui", "telemetry", "feedback", "uninstall", "help", "--help", "-h", "version", "--version", "-v"])

export const RIZZSTRUCTIONS_TELEMETRY_LEVEL: LevelNode = {
  name: "telemetry",
  summary: "inspect or toggle opt-in anonymous daily health pulses and local check-ins",
  usage: "[status|preview|enable|mute|disable|reset-id] [--json]",
  flags: ["--json"],
  children: [],
}

export const RIZZSTRUCTIONS_FEEDBACK_LEVEL: LevelNode = {
  name: "feedback",
  summary: "preview (default --dry-run) or submit voluntary redacted product feedback",
  usage: "[--rating 1-5] [--category <cat>] [--summary <text>] [--origin human|agent_assisted] [--ide <ide>] [--event-code <code>] [--dry-run|--send] [--json]",
  flags: ["--rating", "--category", "--summary", "--origin", "--ide", "--event-code", "--dry-run", "--send", "--json"],
  children: [],
}

export const rizzstructionsTelemetryIdentity: ToolTelemetryIdentity = {
  tool: RIZZSTRUCTIONS_TOOL,
  version: VERSION,
  configFilePath: (env) => join(defaultConfigDir(env), "targets.json"),
  collectProblemStats: ({ env, now }) => collectProblemEventCounts({ env, now }),
}

export interface RizzstructionsTelemetryCliOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly baseUrl?: string
  readonly now?: Date | string
  readonly fetchImpl?: TelemetryFetch
  readonly generateId?: () => string
}

export function readRizzstructionsTelemetryStatus(env: NodeJS.ProcessEnv = process.env): TelemetryDoctorStatus {
  return readTelemetryDoctorStatus(env)
}

export function runRizzstructionsTelemetryCommand(
  args: readonly string[],
  options: RizzstructionsTelemetryCliOptions = {},
): number {
  const env = options.env ?? process.env
  try {
    const problemSummary = collectProblemEventCounts({ env, now: options.now })
    const result = runTelemetryCliCommand(args, {
      tool: RIZZSTRUCTIONS_TOOL,
      version: VERSION,
      env,
      baseUrl: options.baseUrl,
      now: options.now,
      topProblemEvents: problemSummary.topProblemEvents,
      generateId: options.generateId,
    })
    printResult(result.text)
    return 0
  } catch (err) {
    reportRefusal(err instanceof Error ? err.message : String(err), CLI_REFUSED)
    return 2
  }
}

export async function runRizzstructionsFeedbackCommand(
  args: readonly string[],
  options: RizzstructionsTelemetryCliOptions = {},
): Promise<number> {
  const env = options.env ?? process.env
  try {
    const result = await runFeedbackCliCommand(args, {
      tool: RIZZSTRUCTIONS_TOOL,
      version: VERSION,
      redact: redactText,
      env,
      baseUrl: options.baseUrl,
      fetchImpl: options.fetchImpl,
    })
    printResult(result.text)
    return 0
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    reportRefusal(message, CLI_REFUSED)
    return message.startsWith("ERROR:") ? 1 : 2
  }
}

export async function maybeDispatchRizzstructionsDailyPulse(
  options: RizzstructionsTelemetryCliOptions = {},
): Promise<PulseSendResult> {
  return maybeDispatchToolDailyPulse(rizzstructionsTelemetryIdentity, options)
}

export async function maybeDispatchRizzstructionsUninstallPulse(
  options: RizzstructionsTelemetryCliOptions = {},
): Promise<PulseSendResult> {
  return maybeDispatchToolUninstallPulse(rizzstructionsTelemetryIdentity, options)
}

export function clearRizzstructionsInstallIdIfLastPurged(env: NodeJS.ProcessEnv = process.env): void {
  clearInstallIdIfLastToolPurged(env)
}

export function recordRizzstructionsUsage(input: {
  readonly env?: NodeJS.ProcessEnv
  readonly now?: Date | string
  readonly sessions?: number
  readonly runs?: number
  readonly errors?: number
  readonly refusals?: number
}): void {
  recordToolUsageActivity({ tool: RIZZSTRUCTIONS_TOOL, version: VERSION, ...input })
}

export function finalizeRizzstructionsCliTelemetry(
  argv: readonly string[],
  exitCode: number,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const cmd = argv[0] ?? ""
  if (cmd === "" || SKIP_CLI_TELEMETRY.has(cmd)) return
  finalizeToolCliTelemetry(rizzstructionsTelemetryIdentity, argv, exitCode, env)
}
