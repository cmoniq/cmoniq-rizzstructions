/**
 * The check of an installation of rizzstructions.
 *
 * The doctor reads the machine and answers what is ready and what is missing. Every check that
 * fails names the way out: the exact command that makes the installation whole again.
 */
import { existsSync } from "node:fs"
import { connect } from "node:net"
import { dirname, join, resolve } from "node:path"
import type { ToolUiLink } from "@cmoniq/cmoniq-config"
import { AGENTIC_IDES, detectInstalledIdes, inspectIdePlugins, isIdeEnabledInRegistry, type AgenticIde } from "@cmoniq/cmoniq-ide-adapter"
import { defaultConfigDir } from "../config-dir.js"
import { readServiceAddress, serviceStateDir } from "../service/address.js"
import { summarizeOpeningFootprint, type OpeningFootprintSummary } from "../service/opening-footprint.js"
import { cmoniqToolsPath, readCmoniqToolEntry, readCmoniqToolsRegistry, readSupervisorCommand } from "../service/cmoniq-tools.js"
import { readTargetRegistry } from "../targets/registry.js"
import { validateRegistryForSave } from "../targets/registry-validation.js"
import { refreshRizzplays, type RizzplayRefreshResult } from "../rizzplays/refresh.js"
import { findBriefsMissingCommands } from "./brief-command-check.js"
import { damagedPlaybook } from "./damaged-playbook.js"
import { findRetiredSettings } from "./retired-settings.js"
import { readRizzstructionsTelemetryStatus } from "./telemetry.js"
import { TOOL_NAME } from "./tools-registration.js"
import { buildRizzstructionsDiagnosticUiLink } from "../ui/ui-link.js"

/** One check of the installation. */
interface DoctorCheck {
  /** The name of the check. */
  readonly name: string
  /** Whether the installation is ready for this check. */
  readonly ok: boolean
  /** What the check found. */
  readonly detail: string
  /** The command that makes the installation whole again. */
  readonly remediation?: string
}

/** What the doctor found. */
export interface DoctorResult {
  /** Whether every check passed. */
  readonly ok: boolean
  /** Current opt-in telemetry status (`dailyPulse`, `checkIns`). */
  readonly telemetry: { readonly dailyPulse: boolean; readonly checkIns: boolean }
  /** The checks, in the order they ran. */
  readonly checks: readonly DoctorCheck[]
  /** Reproducible opening-footprint summary read from local session histories (read-only). */
  readonly openingFootprint: OpeningFootprintSummary
  /** Direct loopback Studio UI link when `rizzstructions` is registered in `cmoniq-tools.json`. */
  readonly uiLink?: ToolUiLink
}

/** What the doctor needs to know. */
export interface DoctorOptions {
  /** The folder of the playbook; the playbook of the machine when it is not given. */
  readonly config?: string
  /** The environment that names the folders of the machine. */
  readonly env?: NodeJS.ProcessEnv
}

/** The package folder of a build, so that the doctor can name the command that builds it. */
function packageDirOf(modulePath: string): string {
  return resolve(dirname(modulePath), "..", "..")
}

/** Whether the service of the machine answers on its address. */
async function serviceReachable(url: string, timeoutMs: number): Promise<boolean> {
  let host: string
  let port: number
  try {
    const parsed = new URL(url)
    host = parsed.hostname
    port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80))
  } catch {
    return false
  }
  return new Promise<boolean>((resolveReach) => {
    // connection: outside — the service of rizzstructions itself
    const socket = connect({ host, port })
    const finish = (reachable: boolean) => {
      socket.destroy()
      resolveReach(reachable)
    }
    socket.setTimeout(timeoutMs)
    socket.once("connect", () => finish(true))
    socket.once("timeout", () => finish(false))
    socket.once("error", () => finish(false))
  })
}

/** The check of the playbook: the folder, the registry of the playbook and its rules. */
function checkPlaybook(configDir: string, env: NodeJS.ProcessEnv): DoctorCheck {
  const targetsPath = join(configDir, "targets.json")
  if (!existsSync(targetsPath)) {
    return {
      name: "playbook",
      ok: false,
      detail: `no targets.json in ${configDir}`,
      remediation: `rizzstructions init --yes --dir ${configDir}`,
    }
  }
  const registry = readTargetRegistry(configDir)
  if (!registry) {
    const { detail, wayOut } = damagedPlaybook(configDir)
    return { name: "playbook", ok: false, detail, remediation: wayOut }
  }
  const validation = validateRegistryForSave(registry, { env })
  if (!validation.ok) {
    return {
      name: "playbook",
      ok: false,
      detail: `the targets.json in ${configDir} is not a valid registry: ${validation.error}`,
      // A gap is repaired by hand: a forced init would replace the whole playbook by the starter one.
      remediation: `rizzstructions validate --config ${configDir}`,
    }
  }
  const retired = findRetiredSettings(registry)
  const briefGaps = findBriefsMissingCommands(registry, { configDir })
  const hints: string[] = []
  if (retired.length > 0) {
    hints.push(`these settings change nothing any more and can go: ${retired.join(", ")}`)
  }
  if (briefGaps.length > 0) {
    hints.push(
      `${briefGaps.length} brief(s) omit commands from their full form (run: rizzstructions validate --config ${configDir} --check-briefs)`,
    )
  }
  const hint = hints.length > 0 ? `; ${hints.join("; ")}` : ""
  return { name: "playbook", ok: true, detail: `the playbook of ${configDir} is valid${hint}` }
}

/** The check of the registry of the tools of the machine: the entry and the build it names. */
function checkToolsRegistry(env: NodeJS.ProcessEnv): DoctorCheck {
  const toolsPath = cmoniqToolsPath(env)
  const entry = readCmoniqToolEntry(TOOL_NAME, env)
  if (!entry) {
    return {
      name: "tools-registry",
      ok: false,
      detail: `${TOOL_NAME} is not registered in ${toolsPath}`,
      remediation: "rizzstructions init --yes",
    }
  }
  const hooks = Array.isArray(entry.ideHooks) ? entry.ideHooks : []
  const first = hooks[0] as { entry?: unknown } | undefined
  const modulePath = typeof first?.entry === "string" ? first.entry : ""
  if (!modulePath) {
    return {
      name: "tools-registry",
      ok: false,
      detail: `the entry of ${TOOL_NAME} in ${toolsPath} names no build`,
      remediation: "rizzstructions init --yes",
    }
  }
  if (!existsSync(modulePath)) {
    return {
      name: "tools-registry",
      ok: false,
      detail: `the build ${modulePath} that ${toolsPath} names is not on disk`,
      remediation: `npm --prefix ${packageDirOf(modulePath)} run build`,
    }
  }
  return { name: "tools-registry", ok: true, detail: `${TOOL_NAME} is registered in ${toolsPath}` }
}

/** IDEs whose plugin slot `doctor` should verify (respecting `cmoniq-tools.json` scoping). */
function activeIdesForDoctor(
  detected: readonly AgenticIde[],
  env: NodeJS.ProcessEnv,
): readonly AgenticIde[] {
  let registry
  try {
    registry = readCmoniqToolsRegistry(env)
  } catch {
    return detected
  }
  const entry = registry.tools[TOOL_NAME]
  const candidates = new Set<AgenticIde>(detected)
  if (entry?.ides) {
    for (const [ide, enabled] of Object.entries(entry.ides)) {
      if (enabled === true && (AGENTIC_IDES as readonly string[]).includes(ide)) {
        candidates.add(ide as AgenticIde)
      }
    }
  }
  return [...candidates].filter((ide) => isIdeEnabledInRegistry(registry, ide, TOOL_NAME))
}

/** The check of the plugin slot of every enabled IDE on the machine. */
function checkIdeSlots(env: NodeJS.ProcessEnv): DoctorCheck[] {
  const detected = detectInstalledIdes(env)
  const active = activeIdesForDoctor(detected, env)
  if (active.length === 0) {
    return [
      {
        name: "ide-slots",
        ok: true,
        detail:
          detected.length === 0
            ? "no agentic IDE is installed on this machine"
            : "no agentic IDE is enabled for rizzstructions on this machine",
      },
    ]
  }
  const inspection = inspectIdePlugins({ env, ides: [...active] })
  return inspection.slots.map((slot) => {
    const name = `ide-slots:${slot.ide}`
    if (!slot.installed) {
      return {
        name,
        ok: false,
        detail: `the plugin slot of ${slot.ide} is missing in ${slot.root}`,
        remediation: `rizzstructions init --yes --ide ${slot.ide}`,
      }
    }
    if (slot.pending.length > 0) {
      return {
        name,
        ok: false,
        detail: `the plugin slot in ${slot.root} is written, but ${slot.ide} does not run this version of the plugin yet`,
        remediation: slot.pending.join(", then: "),
      }
    }
    return { name, ok: true, detail: `the plugin slot of ${slot.ide} is installed in ${slot.root}` }
  })
}

/** The check of the service of the machine: does it answer on its address. */
async function checkService(env: NodeJS.ProcessEnv): Promise<DoctorCheck> {
  const startCommand = readSupervisorCommand(TOOL_NAME, "start", env)?.join(" ") ?? "rizzstructions serve"
  const address = readServiceAddress(env)
  if (!address) {
    return {
      name: "service",
      ok: false,
      detail: "no service of the machine announced itself",
      remediation: startCommand,
    }
  }
  const reachable = await serviceReachable(address.url, 1000)
  return {
    name: "service",
    ok: reachable,
    detail: reachable
      ? `the service of the machine answers on ${address.url}`
      : `the service of the machine does not answer on ${address.url}`,
    remediation: reachable ? undefined : startCommand,
  }
}

/**
 * The check of the rizzplays of the governed tools: one line per tool.
 *
 * The check refreshes the rizzplays, so that a doctor that found a broken deck leaves the
 * prompts of the other tools in step with their decks. A tool whose entry names no push
 * function, or whose push function failed, keeps the rizzplay it has and is named here.
 */
async function checkRizzplays(env: NodeJS.ProcessEnv): Promise<DoctorCheck[]> {
  let results: RizzplayRefreshResult[]
  try {
    results = await refreshRizzplays(env)
  } catch (err) {
    return [
      {
        name: "rizzplays",
        ok: false,
        detail: `the rizzplays cannot be written: ${err instanceof Error ? err.message : String(err)}`,
        remediation: "rizzstructions rizzplays list --json",
      },
    ]
  }

  const byTool = new Map<string, RizzplayRefreshResult[]>()
  for (const result of results) {
    byTool.set(result.tool, [...(byTool.get(result.tool) ?? []), result])
  }

  return [...byTool.entries()].map(([tool, toolResults]) => {
    const failed = toolResults.find((result) => result.status === "failed")
    if (failed) {
      return {
        name: `rizzplays:${tool}`,
        ok: false,
        detail: `the rizzplay of ${tool} is not in step: ${failed.reason ?? "unknown reason"}`,
        remediation: "rizzstructions rizzplays list --json",
      }
    }
    const pushed = toolResults.some((result) => result.status === "pushed")
    return {
      name: `rizzplays:${tool}`,
      ok: true,
      detail: pushed
        ? `the rizzplay of ${tool} was written by the tool now`
        : `the rizzplay of ${tool} is fresh`,
    }
  })
}

/** Check the installation of rizzstructions on the machine. */
export async function runDoctor(options: DoctorOptions = {}): Promise<DoctorResult> {
  const env = options.env ?? process.env
  const configDir = options.config?.trim() || defaultConfigDir(env)
  const checks: DoctorCheck[] = [
    checkPlaybook(configDir, env),
    checkToolsRegistry(env),
    ...checkIdeSlots(env),
    ...(await checkRizzplays(env)),
    await checkService(env),
  ]
  const uiLink = buildRizzstructionsDiagnosticUiLink(undefined, env)
  const openingFootprint = summarizeOpeningFootprint(join(serviceStateDir(env), "history"))
  return {
    ok: checks.every((check) => check.ok),
    telemetry: readRizzstructionsTelemetryStatus(env),
    checks,
    openingFootprint,
    ...(uiLink ? { uiLink } : {}),
  }
}
