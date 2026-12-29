/**
 * The update of rizzstructions on the machine.
 *
 * The update is the composition of the steps of the install that an upgrade changes: the
 * wiring of the IDEs and the entry of rizzstructions in the registry of the tools. Every step
 * keeps what is already in place, so an update of a machine that is up to date writes no file
 * at all.
 *
 * The playbook is the work of the developer - the registry `targets.json` and every file of its
 * rules, the `AGENTS.md` of a domain included: the update never writes any of them, the way
 * `init --force` does. A rules file that still holds the text of a starter pack cannot be told
 * apart from one the developer edited, so the update leaves both alone. The update also never
 * wires an IDE that the installation does not carry - it refreshes the wiring of the
 * installation, it does not extend it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { isPlainObject } from "@cmoniq/cmoniq-config"
import {
  detectEnabledIdes,
  IDE_PLUGIN_DESCRIPTIONS,
  resolveInterfaceModulePath,
  runRegistrationCommands,
} from "@cmoniq/cmoniq-ide-adapter"
import { defaultConfigDir } from "../config-dir.js"
import { cmoniqToolsPath, readCmoniqToolEntry, upsertCmoniqToolEntry } from "../service/cmoniq-tools.js"
import { readTargetRegistry } from "../targets/registry.js"
import { damagedPlaybook } from "./damaged-playbook.js"
import { syncRizzstructionsSkills } from "./self-skills.js"
import { TOOL_NAME, rizzstructionsToolEntry } from "./tools-registration.js"

/** What the update needs to know. */
export interface UpdateOptions {
  /** The folder of the playbook; the playbook of the machine when it is not given. */
  readonly config?: string
  /** The environment that names the folders of the machine. */
  readonly env?: NodeJS.ProcessEnv
  /** The build of rizzstructions the registry names. */
  readonly modulePath?: string
}

/** What the update did. */
export interface UpdateResult {
  /** The folder of the playbook. */
  readonly configDir: string
  /** The registry of the tools of the machine. */
  readonly toolsPath: string
  /** The IDEs whose wiring the update re-applied. */
  readonly ides: readonly string[]
  /** The files the update wrote. */
  readonly writtenFiles: readonly string[]
  /** The IDEs that registered the plugin again. */
  readonly registeredIdes: readonly string[]
  /** Why an IDE did not register the plugin; empty when every IDE did. */
  readonly slotFailures: readonly string[]
  /** What the user has to do before an IDE runs the plugin again. */
  readonly leftToDo: readonly string[]
  /** Whether the machine was changed. */
  readonly changed: boolean
}

/** What the update answered. */
export type UpdateOutcome =
  | { readonly ok: true; readonly result: UpdateResult }
  | { readonly ok: false; readonly message: string; readonly wayOut: string }

/**
 * Write a file only when its content differs from the one on disk.
 *
 * The update of a machine that is up to date writes nothing: a file that holds the content it
 * should hold keeps its bytes and its timestamp.
 */
function writeWhenDifferent(path: string, content: string): boolean {
  if (existsSync(path) && readFileSync(path, "utf8") === content) return false
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, "utf8")
  return true
}

/** Whether two values are the same, whatever the order of their keys. */
function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => sameValue(item, right[index]))
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const keys = Object.keys(left)
    if (keys.length !== Object.keys(right).length) return false
    return keys.every((key) => key in right && sameValue(left[key], right[key]))
  }
  return false
}

/** What the refresh of the wiring did. */
interface IdeWiring {
  /** The IDEs that carry the slot. */
  readonly ides: readonly string[]
  /** The files it wrote. */
  readonly written: readonly string[]
  /** The IDEs that registered the plugin again, because they did not run this version of it. */
  readonly registered: readonly string[]
  /** Why an IDE did not register the plugin. */
  readonly failures: readonly string[]
  /** What the user has to do after the registration. */
  readonly leftToDo: readonly string[]
}

/**
 * The wiring of the IDEs, brought to the current version.
 *
 * Only the IDEs that carry the slot are touched: an update refreshes the wiring of the
 * installation, it does not wire an IDE that the installation does not carry.
 */
function refreshIdeWiring(env: NodeJS.ProcessEnv): IdeWiring {
  const interfacePath = resolveInterfaceModulePath()
  const wiring = { ides: [] as string[], written: [] as string[], registered: [] as string[], failures: [] as string[], leftToDo: [] as string[] }
  for (const ide of detectEnabledIdes(env, TOOL_NAME)) {
    const { listSlotFiles, listExtraCopies, registration, userSteps } = IDE_PLUGIN_DESCRIPTIONS[ide]
    const files = [...listSlotFiles(interfacePath, env), ...listExtraCopies(interfacePath, env)]
    if (!files.some((file) => existsSync(file.path))) continue
    wiring.ides.push(ide)
    for (const file of files) {
      if (writeWhenDifferent(file.path, file.content)) wiring.written.push(file.path)
    }
    if (registration.isDone(interfacePath, env)) continue
    // An approval that the IDE recorded before now belongs to the older version of the plugin.
    const steps = userSteps.map((step) => (step.readApprovals(env)?.length ? step.expiredText : step.text))
    const failure = runRegistrationCommands(registration.listCommands(env), env)
    if (failure) {
      wiring.failures.push(failure)
      continue
    }
    wiring.registered.push(ide)
    wiring.leftToDo.push(...steps.map((step) => `${ide}: ${step}`))
  }
  return wiring
}

/**
 * The entry of rizzstructions in the registry of the tools, brought to the current version.
 *
 * The entry names the build of rizzstructions that the IDEs load: an upgrade that moves the
 * build writes the hooks again. Every other field that an upgrade owns - the deck of the tool,
 * the governor of its prompts, the function that writes its rizzplay and the declaration of its
 * MCP server - is brought in step as well: a machine that was installed with an older version
 * of the entry gets the fields it never knew. The playbook of the developer is his own.
 */
function refreshToolEntry(
  env: NodeJS.ProcessEnv,
  configDir: string,
  modulePath: string | undefined,
): { toolsPath: string; written: boolean } {
  const toolsPath = cmoniqToolsPath(env)
  const stored = readCmoniqToolEntry(TOOL_NAME, env)
  const desired = rizzstructionsToolEntry({ playbook: configDir, modulePath })
  const inStep =
    stored !== undefined &&
    sameValue(stored.ideHooks, desired.ideHooks) &&
    sameValue(stored.rizzdeck, desired.rizzdeck) &&
    sameValue(stored.governedBy, desired.governedBy) &&
    sameValue(stored.pushFunction, desired.pushFunction) &&
    sameValue(stored.mcpServer, desired.mcpServer)
  if (inStep) return { toolsPath, written: false }
  upsertCmoniqToolEntry(
    TOOL_NAME,
    {
      ...(stored ?? {}),
      ideHooks: desired.ideHooks,
      ...(desired.mcpServer === undefined ? {} : { mcpServer: desired.mcpServer }),
      ...(desired.rizzdeck === undefined ? {} : { rizzdeck: desired.rizzdeck }),
      ...(desired.governedBy === undefined ? {} : { governedBy: desired.governedBy }),
      ...(desired.pushFunction === undefined ? {} : { pushFunction: desired.pushFunction }),
    },
    env,
  )
  return { toolsPath, written: true }
}

/**
 * Bring the machine to the current version of rizzstructions.
 *
 * The command refuses a machine that carries no installation: an update brings an
 * installation up to date, it does not make one - `init` does that.
 */
export function runUpdate(options: UpdateOptions = {}): UpdateOutcome {
  const env = options.env ?? process.env
  const named = options.config?.trim()
  const configDir = named || defaultConfigDir(env)
  const targetsPath = join(configDir, "targets.json")
  const install = named ? `rizzstructions init --yes --dir ${configDir}` : "rizzstructions init --yes"

  if (!existsSync(targetsPath)) {
    return {
      ok: false,
      message: `rizzstructions is not installed in ${configDir}`,
      wayOut: install,
    }
  }

  if (!readTargetRegistry(configDir)) {
    const { detail, wayOut } = damagedPlaybook(configDir)
    return { ok: false, message: detail, wayOut }
  }

  const toolsPath = cmoniqToolsPath(env)
  const stored = readCmoniqToolEntry(TOOL_NAME, env)
  if (!stored) {
    return {
      ok: false,
      message: `rizzstructions is not registered in ${toolsPath}`,
      wayOut: install,
    }
  }

  const wiring = refreshIdeWiring(env)
  let entry: { toolsPath: string; written: boolean }
  try {
    entry = refreshToolEntry(env, configDir, options.modulePath)
  } catch (error) {
    return {
      ok: false,
      message: `the registry of the tools ${toolsPath} cannot be read: ${
        error instanceof Error ? error.message : String(error)
      }`,
      wayOut: `repair ${toolsPath} — it must hold a numeric "version" and a "tools" object`,
    }
  }

  const selfSkills = syncRizzstructionsSkills(env)
  const writtenFiles = [...wiring.written, ...(selfSkills?.written ?? []), ...(selfSkills?.removed ?? [])]
  if (entry.written) writtenFiles.push(toolsPath)
  return {
    ok: true,
    result: {
      configDir,
      toolsPath,
      ides: wiring.ides,
      writtenFiles,
      registeredIdes: wiring.registered,
      slotFailures: wiring.failures,
      leftToDo: wiring.leftToDo,
      changed: writtenFiles.length > 0 || wiring.registered.length > 0,
    },
  }
}
