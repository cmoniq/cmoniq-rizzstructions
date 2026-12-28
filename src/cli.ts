#!/usr/bin/env node
import { realpathSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { scoreDeterministicTargets } from "./classifier/identify.js"
import {
  asksForUsage,
  commandWords,
  levelUsage,
  readFlag,
  readMultiFlag,
  resolveLevel,
  tokenize,
  unknownFlagOf,
  unknownWordRefusal,
} from "./cli-levels.js"
import { LEVELS, VALUE_FLAGS } from "./cli-commands.js"
import { HELP_TEXT, VERSION } from "./cli-help.js"
import { runInstructionCommand } from "./cli-hook.js"
import { defaultConfigDir } from "./config-dir.js"
import { CLI_FAILED, CLI_REFUSED } from "./logging/events.js"
import { closeLogger } from "./logging/logger.js"
import { printResult, reportRefusal, reportRunStart } from "./logging/output.js"
import {
  extractAllTargetSignals,
  readTargetRegistry,
  synthesizeTargetDescription,
} from "./targets/registry.js"
import { resolveScopes } from "./targets/scopes.js"
import { governorWithTools, governedTools } from "./rizzplays/governed-prompts.js"
import { serviceStateDir } from "./service/address.js"
import { readHistoryTrace, type HistoryTraceEntry } from "./service/history-trace.js"

/**
 * One entry of the trace, with the tool that governs the prompt when there is one.
 *
 * A prompt of a rizzplay belongs to the tool that governs it: the trace names the tool, so
 * that the user sees whose words he is reading.
 */
type GovernedTraceEntry = HistoryTraceEntry & { readonly governedBy?: string }

/** How many entries the trace shows when the run names no number. */
const DEFAULT_TRACE_TAIL = 30

export async function runCli(argv: string[]): Promise<number> {
  if (argv[0] === "ide" && argv[1] !== "--help" && argv[1] !== "-h") {
    // The commands of the IDEs belong to the adapter of the IDEs: they are delegated to it.
    // The usage of the level stays the usage of rizzstructions, the way every other level of
    // the command line answers it.
    const { runIdeAdapterCli } = await import("@cmoniq/cmoniq-ide-adapter")
    return runIdeAdapterCli(argv.slice(1))
  }
  const tokens = tokenize(argv, VALUE_FLAGS)
  const { path, level, unknownCommand } = resolveLevel(LEVELS, tokens)
  // The usage of a level is asked for with `--help` and `-h`: it prints the usage of that
  // level and does nothing else.
  const usage = asksForUsage(tokens)
  // The start of the run: what the run was asked to do. The end of the run is written by the
  // library when the logger closes, so the archive of a run that goes well tells what the
  // run did — a run that writes nothing else leaves no archive at all. A run that only
  // prints a usage did nothing else, and writes no note.
  if (!usage) reportRunStart(commandWords(path, argv))

  // A word the level does not know is refused by its name, with the words of that level.
  if (unknownCommand) {
    reportRefusal(unknownWordRefusal("rizzstructions", path, level, unknownCommand, "command"), CLI_REFUSED)
    return 2
  }
  if (usage) {
    printResult(levelUsage("rizzstructions", path, level))
    return 0
  }
  const unknownFlag = unknownFlagOf(level, tokens)
  if (unknownFlag) {
    reportRefusal(unknownWordRefusal("rizzstructions", path, level, unknownFlag, "flag"), CLI_REFUSED)
    return 2
  }

  const [cmd, ...rest] = argv
  if (!cmd || cmd === "help") {
    printResult(HELP_TEXT)
    return 0
  }
  if (cmd === "version" || cmd === "--version" || cmd === "-v") {
    printResult(VERSION)
    return 0
  }
  if (cmd === "ui") {
    // The studio is loaded when it is asked for: the server pulls in `node:http`, and a
    // hook that runs on every tool call of a session must not pay for it.
    const {
      findRunningToolUi,
      openBrowserUrl,
      registerRunningToolUi,
    } = await import("@cmoniq/cmoniq-config")
    const {
      DEFAULT_RIZZSTRUCTIONS_UI_PORT,
      RIZZSTRUCTIONS_TOOL_KEY,
      RIZZSTRUCTIONS_UI_HEALTH_PATH,
      RIZZSTRUCTIONS_UI_LABEL,
    } = await import("./ui/cockpit-links.js")
    const { startRizzstructionsUiServer } = await import("./ui/server.js")
    const configDir = readFlag(rest, "--config") ?? defaultConfigDir()
    const portFlag = readFlag(rest, "--port")
    const explicitPort = portFlag !== undefined
    let port = 0
    if (explicitPort) {
      const trimmed = portFlag.trim()
      const parsedPort = Number(trimmed)
      if (!/^\d+$/.test(trimmed) || !Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
        reportRefusal(
          `REFUSED: --port must be an integer between 0 and 65535 (got "${portFlag}").\nRun: rizzstructions ui --port 4174`,
          CLI_REFUSED,
        )
        return 2
      }
      port = parsedPort
    }
    const host = readFlag(rest, "--host") ?? "127.0.0.1"
    const noOpen = rest.includes("--no-open")
    const viewOnly = rest.includes("--view-only")

    if (!noOpen && !viewOnly && !readFlag(rest, "--config")) {
      const running = await findRunningToolUi({
        tool: RIZZSTRUCTIONS_TOOL_KEY,
        expectedService: "rizzstructions",
        host,
        port: Number.isFinite(port) ? port : 0,
        explicitPort,
        defaultPort: DEFAULT_RIZZSTRUCTIONS_UI_PORT,
        healthPath: RIZZSTRUCTIONS_UI_HEALTH_PATH,
      })
      if (running.running) {
        printResult(`rizzstructions studio already running at ${running.url}`)
        openBrowserUrl(running.url)
        return 0
      }
    }

    const ui = await startRizzstructionsUiServer({
      configDir,
      host,
      port: Number.isFinite(port) ? port : 0,
      viewOnly,
    })
    const registration = await registerRunningToolUi({
      tool: RIZZSTRUCTIONS_TOOL_KEY,
      url: ui.url,
      label: RIZZSTRUCTIONS_UI_LABEL,
      healthPath: RIZZSTRUCTIONS_UI_HEALTH_PATH,
      expectedService: "rizzstructions",
      package: "@cmoniq/cmoniq-rizzstructions",
      ephemeral: ui.port !== DEFAULT_RIZZSTRUCTIONS_UI_PORT,
    })
    printResult(`rizzstructions studio running at ${ui.url}`)
    printResult(`Config: ${join(configDir, "targets.json")}`)
    if (viewOnly) {
      printResult(`View-only: the studio shows the rules and changes nothing.`)
    } else {
      printResult(`Press Ctrl+C to exit.`)
    }
    if (!noOpen) openBrowserUrl(ui.url)
    const onSignal = () => {
      void ui.close()
    }
    process.once("SIGINT", onSignal)
    process.once("SIGTERM", onSignal)
    try {
      await ui.closed
    } finally {
      process.removeListener("SIGINT", onSignal)
      process.removeListener("SIGTERM", onSignal)
      registration.cleanup()
    }
    return 0
  }
  if (cmd === "focus") {
    // The focus of a session. The CLI is the implementation behind the tool of the MCP
    // servers, and it refuses to set the focus while rattorney owns it.
    const { setFocusOfSession } = await import("./tools/focus-command.js")
    const session = readFlag(rest, "--session") ?? process.env.OPENCODE_SESSION_ID
    if (!session) {
      reportRefusal(
        "REFUSED: rizzstructions focus requires --session <id>.\nRun: rizzstructions focus --session <id> [--abilities <kind:id>...] [--requests <id>...]",
        CLI_REFUSED,
      )
      return 2
    }
    const answer = setFocusOfSession({
      session,
      abilities: readMultiFlag(rest, "--abilities"),
      requests: readMultiFlag(rest, "--requests"),
    })
    if (!answer.ok) {
      reportRefusal(answer.text, CLI_REFUSED)
      return 2
    }
    printResult(answer.text)
    return 0
  }
  if (cmd === "mcp") {
    // The MCP server of rizzstructions: the surface a host without rattorney calls. It is
    // loaded when it is asked for, like the service and the studio.
    const { runRizzstructionsMcpServer } = await import("./mcp/focus-mcp-server.js")
    const { publishAbilityCatalog } = await import("./service/ability-catalog.js")
    const configDir = readFlag(rest, "--config") ?? defaultConfigDir()
    // The catalog of the abilities is published when the server starts: rizzstructions holds
    // the registry, and a host that reads the catalog refuses a name that does not exist.
    publishAbilityCatalog(readTargetRegistry(configDir), process.env)
    await runRizzstructionsMcpServer(process.stdin, process.stdout)
    return 0
  }
  if (cmd === "serve") {
    // The service of the machine: one service for every program. It is loaded when it is asked
    // for: the server pulls in `node:http`, and a hook that runs on every tool call of a
    // session must not pay for it.
    const { startRizzstructionsService } = await import("./service/server.js")
    const { serviceAddressPath } = await import("./service/address.js")
    const configDir = readFlag(rest, "--config") ?? defaultConfigDir()
    const portFlag = readFlag(rest, "--port")
    let port = 0
    if (portFlag !== undefined) {
      const trimmed = portFlag.trim()
      const parsedPort = Number(trimmed)
      if (!/^\d+$/.test(trimmed) || !Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
        reportRefusal(
          `REFUSED: --port must be an integer between 0 and 65535 (got "${portFlag}").\nRun: rizzstructions serve --port 4174`,
          CLI_REFUSED,
        )
        return 2
      }
      port = parsedPort
    }
    const host = readFlag(rest, "--host") ?? "127.0.0.1"
    const service = await startRizzstructionsService({
      configDir,
      host,
      port,
    })
    printResult(`rizzstructions service running at ${service.url}`)
    printResult(`Address: ${serviceAddressPath(process.env)}`)
    printResult(`Config: ${join(configDir, "targets.json")}`)
    printResult(`Press Ctrl+C to stop the service.`)
    const onSignal = () => {
      void service.close()
    }
    process.once("SIGINT", onSignal)
    process.once("SIGTERM", onSignal)
    await service.closed
    return 0
  }
  if (cmd === "trace") {
    const historyDir = readFlag(rest, "--history") ?? join(serviceStateDir(), "history")
    const session = readFlag(rest, "--session")
    const tailText = readFlag(rest, "--tail") ?? String(DEFAULT_TRACE_TAIL)
    const tail = Number(tailText)
    if (!Number.isInteger(tail) || tail < 1) {
      reportRefusal(`REFUSED: --tail is "${tailText}", and it must be a whole number from 1. Run: rizzstructions trace --tail ${DEFAULT_TRACE_TAIL}`, CLI_REFUSED)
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

  if (cmd === "adherence") {
    const { runAdherenceCommand } = await import("./adherence/cli.js")
    return runAdherenceCommand(rest)
  }

  if (cmd === "hook") {
    return runInstructionCommand(rest)
  }

  if (cmd === "init" || cmd === "update" || cmd === "doctor" || cmd === "uninstall" || cmd === "packs") {
    // The lifecycle commands are loaded when they are asked for: the installer of the plugin
    // slot pulls in the interface of the agentic IDEs, and a hook that runs on every tool call
    // of a session must not pay for it.
    const { runLifecycleCommand } = await import("./lifecycle/cli-lifecycle.js")
    return runLifecycleCommand(cmd, rest)
  }

  if (cmd === "adopt" || cmd === "unadopt") {
    // The commands of the governance of the skills are loaded when they are asked for: they read
    // the registry of the tools and write into the skill folders of the IDEs, and a hook that
    // runs on every tool call of a session must not pay for it.
    const { runAdoptDispatch, runUnadoptToolCommand } = await import("./lifecycle/cli-tools.js")
    if (cmd === "unadopt") return runUnadoptToolCommand(rest)
    return runAdoptDispatch(rest)
  }

  if (cmd === "targets" || cmd === "validate" || cmd === "reminder" || cmd === "domain" || cmd === "skill") {
    // The commands on the registry are loaded when they are asked for: they carry the
    // write path of the registry, and a hook that runs on every tool call of a session
    // must not pay for it.
    const { runManageCommand } = await import("./manage/manage-cli.js")
    return runManageCommand(cmd, rest)
  }

  if (cmd === "onboard") {
    const { runOnboardCommand } = await import("./onboard/cli-onboard.js")
    return runOnboardCommand(rest)
  }

  if (cmd === "telemetry" || cmd === "feedback") {
    const { runRizzstructionsFeedbackCommand, runRizzstructionsTelemetryCommand } = await import("./lifecycle/telemetry.js")
    return cmd === "telemetry"
      ? runRizzstructionsTelemetryCommand(rest)
      : runRizzstructionsFeedbackCommand(rest)
  }

  if (cmd === "rizzplays") {
    // The compiler of the rizzplays is loaded when they are asked for: it carries the
    // compiler of the rizzler, and a hook that runs on every tool call of a session must
    // not pay for it.
    const { runRizzplaysCommand } = await import("./rizzplays/cli.js")
    return runRizzplaysCommand(rest)
  }

  // Every command of the root level is answered above: the level model refuses a command
  // it does not know before the dispatch.
  return 0
}

/**
 * Whether the process was started through the command of the CLI itself.
 *
 * A library that imports the CLI must not run its dispatch, so the guard compares the entry
 * of the process with the module of the CLI. The entry is resolved through its real path,
 * because a symlink — the usual way of installing a command — names another file.
 */
function isDirectEntrypoint(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href
  } catch {
    return false
  }
}

if (isDirectEntrypoint()) {
  const argv = process.argv.slice(2)
  runCli(argv)
    .then(async (code) => {
      if (argv[0] !== "hook") {
        const { finalizeRizzstructionsCliTelemetry } = await import("./lifecycle/telemetry.js")
        finalizeRizzstructionsCliTelemetry(argv, code)
      }
      // The logger closes with the exit code of the run, so that the end line of the run
      // carries it: a run that ends without an exit code says `exit_code=missing`.
      closeLogger(code)
      process.exit(code)
    })
    .catch((err) => {
      reportRefusal(`ERROR: ${err instanceof Error ? err.message : String(err)}`, CLI_FAILED)
      closeLogger(1)
      process.exit(1)
    })
}
