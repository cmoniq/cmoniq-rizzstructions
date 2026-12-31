/**
 * The lifecycle commands of the command line: init, update, doctor, uninstall and packs.
 *
 * Every one of them answers with a result on the standard output and keeps its diagnostics on
 * the error output. With `--json` the result is a JSON document, so that an agent reads the
 * machine-readable answer and the human-readable notes stay on the side.
 */
import { readConnectionData, readMapExtension } from "@cmoniq/cmoniq-config"
import { formatDoctorConnectionLines, inspectDoctorConnections } from "@cmoniq/cmoniq-map"
import { listStarterPacks } from "../starter/catalog.js"
import {
  CLI_REFUSED,
  LIFECYCLE_DOCTOR,
  LIFECYCLE_INIT,
  LIFECYCLE_PACKS,
  LIFECYCLE_UNINSTALL,
  LIFECYCLE_UPDATE,
} from "../logging/events.js"
import { getLogger } from "../logging/logger.js"
import { printResult, reportNote, reportRefusal } from "../logging/output.js"
import { shellQuote } from "../onboard/shell-quote.js"
import { runDoctor } from "./doctor.js"
import { runInit } from "./init.js"
import { parseIdeSelection } from "./ide-selection.js"
import { maybeDispatchRizzstructionsUninstallPulse } from "./telemetry.js"
import { runUninstall } from "./uninstall.js"
import { runUpdate } from "./update.js"

/** The value of a flag of the command line. */
function flagValue(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name)
  if (index < 0 || index + 1 >= args.length) return undefined
  return args[index + 1]
}

/** Whether the command line carries a flag. */
function hasFlag(args: readonly string[], name: string): boolean {
  return args.includes(name)
}

/** The packs of the `--packs` flag: a list of ids separated by commas. */
function packList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((pack) => pack.trim())
    .filter((pack) => pack.length > 0)
}

/**
 * The result of a command on the standard output.
 *
 * With `--json` the result is the JSON document; without it, the lines a person reads.
 */
function printDocument(document: unknown, lines: readonly string[], json: boolean): void {
  if (json) {
    printResult(JSON.stringify(document, null, 2))
    return
  }
  for (const line of lines) printResult(line)
}

/** The command that installs rizzstructions on the machine. */
function runInitCommand(args: readonly string[], json: boolean): number {
  const selection = parseIdeSelection(flagValue(args, "--ide"))
  if ("error" in selection) {
    reportRefusal(
      `REFUSED: ${selection.error}\n  The way out: rizzstructions init --ide <ide>`,
      CLI_REFUSED,
    )
    printDocument({ command: "init", ok: false, message: selection.error }, [], json)
    return 1
  }

  const outcome = runInit({
    dir: flagValue(args, "--dir"),
    packs: packList(flagValue(args, "--packs")),
    ide: selection,
    yes: hasFlag(args, "--yes"),
    force: hasFlag(args, "--force"),
  })

  if (!outcome.ok) {
    reportRefusal(
      `REFUSED: ${outcome.message}\n  The way out: ${outcome.wayOut}`,
      CLI_REFUSED,
    )
    printDocument(
      { command: "init", ok: false, message: outcome.message, wayOut: outcome.wayOut },
      [],
      json,
    )
    return 1
  }

  const result = outcome.result
  reportNote(`the starter playbook of ${result.playbookDir} is ready`, LIFECYCLE_INIT, {
    playbook: result.playbookDir,
    targets: result.targetsPath,
  })
  reportNote(`rizzstructions is registered in ${result.toolsPath}`, LIFECYCLE_INIT, {
    tools: result.toolsPath,
  })
  for (const slot of result.slots) {
    reportNote(`the plugin slot of ${slot.ide} is installed in ${slot.root}`, LIFECYCLE_INIT, {
      ide: slot.ide,
      slot: slot.root,
    })
  }
  // What is left to do; the scope `project` stands for once in each project (`SRQ-RIZ-091`). The
  // command names a playbook that the developer put at another place, else it would not find it.
  const configFlag = flagValue(args, "--dir") ? ` --config ${shellQuote(result.playbookDir)}` : ""
  const nextSteps = [{ scope: "project", command: `rizzstructions onboard${configFlag}` }]
  printDocument(
    {
      command: "init",
      ok: true,
      playbookDir: result.playbookDir,
      targetsPath: result.targetsPath,
      targetsPreserved: result.targetsPreserved,
      writtenFiles: result.writtenFiles,
      unknownPacks: result.unknownPacks,
      toolsPath: result.toolsPath,
      ides: result.ides,
      slots: result.slots,
      slotFailures: result.slotFailures,
      adoptable: result.adoptable,
      ignored: result.ignored,
      nextSteps,
    },
    [
      `playbook: ${result.playbookDir}`,
      `targets: ${result.targetsPath}${result.targetsPreserved ? " (kept)" : ""}`,
      `tools: ${result.toolsPath}`,
      `ide slots: ${result.ides.length > 0 ? result.ides.join(", ") : "none"}`,
      ...result.slotFailures.map((failure) => `WARNING: ${failure}`),
      ...result.slots.flatMap((slot) => slot.pending.map((step) => `left to do for ${slot.ide}: ${step}`)),
      `generated files: ${result.ignored ? "ignored" : "not ignored (the playbook is no git work tree)"}`,
      ...result.adoptable.map((tool) => `  rizzstructions adopt ${tool}`),
      ...nextSteps.map((step) => `next step, once in each ${step.scope}: ${step.command}`),
    ],
    json,
  )
  return 0
}

/** The command that brings the machine to the current version of rizzstructions. */
function runUpdateCommand(args: readonly string[], json: boolean): number {
  const outcome = runUpdate({ config: flagValue(args, "--config") })

  if (!outcome.ok) {
    reportRefusal(`REFUSED: ${outcome.message}\n  The way out: ${outcome.wayOut}`, CLI_REFUSED)
    printDocument(
      { command: "update", ok: false, message: outcome.message, wayOut: outcome.wayOut },
      [],
      json,
    )
    return 1
  }

  const result = outcome.result
  const registered = result.registeredIdes.length > 0 ? `, registered again in ${result.registeredIdes.join(", ")}` : ""
  const message = result.changed
    ? `${result.writtenFiles.length} file(s) written${registered}`
    : "nothing changed"
  reportNote(`the update of rizzstructions: ${message}`, LIFECYCLE_UPDATE, {
    config: result.configDir,
    ides: result.ides.join(","),
    written: result.writtenFiles.length,
  })
  printDocument(
    {
      command: "update",
      ok: true,
      changed: result.changed,
      message,
      configDir: result.configDir,
      toolsPath: result.toolsPath,
      ides: result.ides,
      writtenFiles: result.writtenFiles,
      registeredIdes: result.registeredIdes,
      slotFailures: result.slotFailures,
      leftToDo: result.leftToDo,
    },
    [
      `playbook: ${result.configDir}`,
      `tools: ${result.toolsPath}`,
      `ide slots: ${result.ides.length > 0 ? result.ides.join(", ") : "none"}`,
      ...result.slotFailures.map((failure) => `WARNING: ${failure}`),
      ...result.leftToDo.map((step) => `left to do for ${step}`),
      message,
    ],
    json,
  )
  return 0
}

/** The command that checks the installation of rizzstructions. */
async function runDoctorCommand(args: readonly string[], json: boolean): Promise<number> {
  const result = await runDoctor({ config: flagValue(args, "--config") })
  for (const check of result.checks) {
    getLogger().debug(`${check.name}: ${check.detail}`, {
      event: LIFECYCLE_DOCTOR,
      check: check.name,
      ok: check.ok,
      remediation: check.remediation ?? "",
    })
  }
  const connections = inspectDoctorConnections(
    "rizzstructions",
    () => readConnectionData(process.env),
    () => readMapExtension(process.env),
  )
  printDocument(
    {
      command: "doctor",
      ok: result.ok,
      telemetry: result.telemetry,
      checks: result.checks,
      connections,
      openingFootprint: result.openingFootprint,
      ...(result.uiLink ? { uiLink: result.uiLink } : {}),
    },
    [
      ...result.checks.map((check) => {
        const way = check.remediation ? ` -> ${check.remediation}` : ""
        return `${check.ok ? "ok  " : "FAIL"} ${check.name}: ${check.detail}${way}`
      }),
      ...formatDoctorConnectionLines(connections).map((line) => `map  ${line}`),
    ],
    json,
  )
  return result.ok ? 0 : 1
}

/** The command that removes rizzstructions from the machine. */
async function runUninstallCommand(args: readonly string[], json: boolean): Promise<number> {
  await maybeDispatchRizzstructionsUninstallPulse()
  const result = runUninstall({
    purge: hasFlag(args, "--purge"),
    config: flagValue(args, "--config"),
  })
  reportNote(
    result.removed
      ? `rizzstructions is no longer registered in ${result.toolsPath}`
      : `rizzstructions was not registered in ${result.toolsPath}`,
    LIFECYCLE_UNINSTALL,
    { tools: result.toolsPath, removed: result.removed },
  )
  if (result.configRemoved) {
    reportNote(`the playbook in ${result.configDir} is removed`, LIFECYCLE_UNINSTALL, {
      config: result.configDir,
    })
  }
  if (result.slotsRemoved.length > 0) {
    reportNote(`removed IDE plugin slots for ${result.slotsRemoved.join(", ")}`, LIFECYCLE_UNINSTALL, {
      ides: result.slotsRemoved.join(","),
    })
  } else if (result.slotsPreservedFor.length > 0) {
    reportNote(
      `kept shared IDE plugin slots for ${result.slotsPreservedFor.join(", ")}`,
      LIFECYCLE_UNINSTALL,
      { tools: result.slotsPreservedFor.join(",") },
    )
  }
  for (const tool of result.unadopted) {
    reportNote(`the tool "${tool}" writes its skills itself again`, LIFECYCLE_UNINSTALL, { tool })
  }
  for (const kept of result.kept) {
    reportNote(`the tool "${kept.tool}" keeps its skills: ${kept.reason}`, LIFECYCLE_UNINSTALL, {
      tool: kept.tool,
    })
  }
  const slotLine =
    result.slotsRemoved.length > 0
      ? `ide slots: removed (${result.slotsRemoved.join(", ")})`
      : result.slotsPreservedFor.length > 0
        ? `ide slots: preserved for ${result.slotsPreservedFor.join(", ")}`
        : "ide slots: none removed"
  printDocument(
    {
      command: "uninstall",
      ok: true,
      toolsPath: result.toolsPath,
      removed: result.removed,
      configDir: result.configDir,
      configRemoved: result.configRemoved,
      slotsRemoved: result.slotsRemoved,
      slotFilesRemoved: result.slotFilesRemoved,
      skillsRemoved: result.skillsRemoved,
      slotsPreservedFor: result.slotsPreservedFor,
      unadopted: result.unadopted,
      kept: result.kept,
    },
    [
      `tools: ${result.toolsPath} (${result.removed ? "entry removed" : "no entry"})`,
      slotLine,
      `config: ${result.configDir}${result.configRemoved ? " (removed)" : " (kept)"}`,
      ...result.unadopted.map((tool) => `unadopted: ${tool}`),
      ...result.kept.map((kept) => `kept: ${kept.tool} (${kept.reason})`),
    ],
    json,
  )
  return 0
}

/** The command that prints the catalogue of the starter packs. */
function runPacksCommand(json: boolean): number {
  const packs = listStarterPacks()
  for (const pack of packs) {
    reportNote(`${pack.id} (${pack.kind}): ${pack.summary}`, LIFECYCLE_PACKS, {
      pack: pack.id,
      kind: pack.kind,
    })
  }
  printDocument(
    { command: "packs", ok: true, packs },
    packs.map((pack) => `${pack.id} (${pack.kind}): ${pack.summary}`),
    json,
  )
  return 0
}

/**
 * Run a lifecycle command of the command line.
 *
 * The answer is the exit code of the command: 0 when it did what it was asked, 1 when it
 * refused, 2 when the command line named a command that does not exist.
 */
export async function runLifecycleCommand(command: string, args: readonly string[]): Promise<number> {
  const json = hasFlag(args, "--json")
  if (command === "init") return runInitCommand(args, json)
  if (command === "update") return runUpdateCommand(args, json)
  if (command === "doctor") return runDoctorCommand(args, json)
  if (command === "uninstall") return runUninstallCommand(args, json)
  if (command === "packs") return runPacksCommand(json)
  return 2
}
