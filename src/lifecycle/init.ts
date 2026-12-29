/**
 * The installation of rizzstructions on a machine.
 *
 * The command writes four things and nothing else: the starter playbook, the entry of the tool
 * in the registry of the tools of the machine, the plugin slot of every IDE that was asked for,
 * and the entry that makes the playbook ignore the generated files. The settings of an IDE are
 * never written - the slot is the place the installer owns.
 */
import { join } from "node:path"
import { AGENTIC_IDES, detectEnabledIdes, installIdePlugin, type AgenticIde } from "@cmoniq/cmoniq-ide-adapter"
import { defaultConfigDir, defaultPlaybookDir } from "../config-dir.js"
import { materializeStarterPlaybook } from "../starter/catalog.js"
import {
  cmoniqToolsPath,
  readCmoniqToolEntry,
  readCmoniqToolsRegistry,
  upsertCmoniqToolEntry,
} from "../service/cmoniq-tools.js"
import { ignoreGeneratedFolders } from "./gitignore.js"
import { idesOfSelection, type IdeSelection } from "./ide-selection.js"
import { installRizzstructionsSkills } from "./self-skills.js"
import { adoptableTools } from "./tool-governance.js"
import { TOOL_NAME, rizzstructionsToolEntry } from "./tools-registration.js"

/** What the command needs to know. */
export interface InitOptions {
  /** The folder of the playbook; `~/.config/rizzstructions` when it is not given. */
  readonly dir?: string
  /** The starter packs to write into the playbook. */
  readonly packs?: readonly string[]
  /** The IDEs whose plugin slot is installed. */
  readonly ide?: IdeSelection
  /** Whether the command may change the machine. */
  readonly yes?: boolean
  /** Whether the starter texts replace the files that the playbook already holds. */
  readonly force?: boolean
  /** The environment that names the folders of the machine. */
  readonly env?: NodeJS.ProcessEnv
  /** The build of rizzstructions the registry names. */
  readonly modulePath?: string
}

/** What the command did. */
interface InitResult {
  /** The folder of the playbook. */
  readonly playbookDir: string
  /** The file of the registry of the playbook. */
  readonly targetsPath: string
  /** Whether the registry of the playbook was kept as it was. */
  readonly targetsPreserved: boolean
  /** The files the command wrote. */
  readonly writtenFiles: readonly string[]
  /** The packs that are not in the catalogue. */
  readonly unknownPacks: readonly string[]
  /** The registry of the tools of the machine. */
  readonly toolsPath: string
  /** The IDEs whose plugin slot was installed. */
  readonly ides: readonly string[]
  /** The plugin slot of every IDE that was installed. */
  readonly slots: readonly {
    readonly ide: string
    readonly root: string
    readonly installed: boolean
    /** What is left to do before the IDE runs the plugin. */
    readonly pending: readonly string[]
  }[]
  /** Why an IDE did not register the plugin. */
  readonly slotFailures: readonly string[]
  /**
   * The tools that could be adopted: a tool with a rizzdeck that rizzstructions does not govern.
   *
   * The command leaves the tools of the machine as they are: the user chooses the tool, and
   * `rizzstructions adopt <tool>` is the command that moves it.
   */
  readonly adoptable: readonly string[]
  /**
   * Whether the playbook ignores the generated files.
   *
   * The store of the rizzplays is written into the playbook: a playbook that is a git work tree
   * must not carry the compiled files of the tools into a commit.
   */
  readonly ignored: boolean
}

/** What the command answered. */
export type InitOutcome =
  | { readonly ok: true; readonly result: InitResult }
  | { readonly ok: false; readonly message: string; readonly wayOut: string }

/**
 * Compute per-IDE enablement overrides recorded under `tools.rizzstructions.ides`.
 *
 * Explicit `--ide <list>` scopes installation additively (keeping any previously enabled IDE
 * while marking unselected IDEs `false`), `--ide none` disables all IDEs so `doctor` does not
 * flag unselected IDEs on disk, and `--ide auto` enables every detected IDE.
 */
function idesMapForInit(
  selection: IdeSelection,
  existingIdes: Readonly<Record<string, boolean>> | undefined,
  detected: readonly AgenticIde[],
): Record<string, boolean> | undefined {
  if (selection.mode === "auto") {
    if (!existingIdes) return undefined
    const merged: Record<string, boolean> = { ...existingIdes }
    for (const ide of detected) merged[ide] = true
    return Object.values(merged).some((enabled) => enabled === false) ? merged : undefined
  }
  const scoped: Record<string, boolean> = {}
  for (const ide of AGENTIC_IDES) {
    if (selection.mode === "list" && selection.ides.includes(ide)) {
      scoped[ide] = true
    } else if (selection.mode === "list" && existingIdes?.[ide] === true) {
      scoped[ide] = true
    } else {
      scoped[ide] = false
    }
  }
  return scoped
}

/**
 * Install rizzstructions on the machine.
 *
 * Without `--yes` the command changes nothing: it names what it would change and the command
 * that does it, because a command line of an agent has no one to answer a question.
 */
export function runInit(options: InitOptions = {}): InitOutcome {
  const env = options.env ?? process.env
  const playbookDir = options.dir?.trim() || defaultPlaybookDir(env)
  const targetsPath = join(playbookDir, "targets.json")
  const toolsPath = cmoniqToolsPath(env)
  const selection = options.ide ?? { mode: "auto" as const, ides: [] }
  const detected = detectEnabledIdes(env, TOOL_NAME)
  const ides = idesOfSelection(selection, detected)

  if (!options.yes) {
    const wayOut = [
      "rizzstructions init --yes",
      options.dir ? ` --dir ${options.dir}` : "",
      options.packs?.length ? ` --packs ${options.packs.join(",")}` : "",
      selection.mode === "list"
        ? ` --ide ${selection.ides.join(",")}`
        : selection.mode === "none"
          ? " --ide none"
          : "",
      options.force ? " --force" : "",
    ].join("")
    return {
      ok: false,
      message:
        `init would write the starter playbook into ${playbookDir}, register ${TOOL_NAME} in ` +
        `${toolsPath} and install the plugin slot of ${ides.length} IDE(s)` +
        `${ides.length > 0 ? ` (${ides.join(", ")})` : ""}, and make the playbook ignore the ` +
        `generated files.`,
      wayOut,
    }
  }

  const starter = materializeStarterPlaybook(playbookDir, {
    packs: options.packs,
    preserveExisting: options.force !== true,
  })
  const existing = readCmoniqToolEntry(TOOL_NAME, env)
  const scopedIdes = idesMapForInit(selection, existing?.ides, detected)
  upsertCmoniqToolEntry(
    TOOL_NAME,
    {
      ...rizzstructionsToolEntry({ playbook: playbookDir, modulePath: options.modulePath, ides: scopedIdes }),
      serviceOwner: existing?.serviceOwner ?? { kind: "tool" },
      ...(existing?.uiServiceOwner ? { uiServiceOwner: existing.uiServiceOwner } : {}),
    },
    env,
  )
  const installed = installIdePlugin({ env, ides: [...ides] })

  // The store of the rizzplays is written into the playbook: a playbook that is a git work tree
  // ignores the generated files, so that they never reach a commit by accident.
  const ignored = ignoreGeneratedFolders([playbookDir, defaultConfigDir(env), defaultPlaybookDir(env)])

  // Deliver rizzstructions' own bundled skills/rizzplay via rizzler (respecting --ide selection).
  const selfSkills = installRizzstructionsSkills(env, [...ides])
  const writtenFiles = [...starter.writtenFiles, ...(selfSkills?.written ?? []), ...(selfSkills?.rizzplays ?? [])]

  // The tools that could be adopted are read after the registration of rizzstructions: the
  // registry of the machine is the one the user reads.
  let adoptable: string[] = []
  try {
    adoptable = adoptableTools(readCmoniqToolsRegistry(env))
  } catch {
    // A registry that cannot be read tells nothing about the tools that could be adopted.
    adoptable = []
  }

  return {
    ok: true,
    result: {
      playbookDir,
      targetsPath,
      targetsPreserved: starter.targetsPreserved,
      writtenFiles,
      unknownPacks: starter.unknownPacks,
      toolsPath,
      ides: installed.slots.map((slot) => slot.ide),
      slots: installed.slots.map((slot) => ({
        ide: slot.ide,
        root: slot.root,
        installed: slot.installed,
        pending: slot.pending,
      })),
      slotFailures: installed.failures,
      adoptable,
      ignored,
    },
  }
}
