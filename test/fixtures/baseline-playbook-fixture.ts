import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { isolatedIdeEnv } from "@cmoniq/cmoniq-ide-adapter"
import { pushEntry } from "../rizzplays-test-machine.js"
import { MACHINE_SERVICE_ENV } from "../suite-setup.js"
import {
  BASELINE_EPOCH_MS,
  BASELINE_IDS,
  createCrowdedBaselinePlaybook,
  createDeterministicClock,
  type BaselinePlaybookSpec,
  type CrowdedPlaybookOptions,
  type DeterministicClock,
} from "./baseline-playbook-spec.js"

export {
  BASELINE_CLOCK_STEP_MS,
  BASELINE_EPOCH_MS,
  BASELINE_IDS,
  createCrowdedBaselinePlaybook,
  createDeterministicClock,
  createDormantDeckFixture,
  createGovernedRizzplayDeckFixture,
  createMomentaryInstructionFixture,
  createRegistrySkillFixture,
  createReminderFixture,
  EQUIVALENT_DEPLOY_TRIGGERS,
  OVERFLOW_SKILL_IDS,
  SANITIZED_HOST,
  type BaselinePlaybookSpec,
  type CrowdedPlaybookOptions,
  type DeterministicClock,
} from "./baseline-playbook-spec.js"

/**
 * Isolated on-disk workspace materializer for the Phase 1 behavioural baseline.
 *
 * Isolates HOME, XDG dirs, CMONIQ_TOOLS_FILE, RIZZSTRUCTIONS_CONFIG_DIR, state, session memory,
 * contracts, and history per run so zero state leaks between tests or into live machine config.
 */

const MTIME_BUMP_SECONDS = 5

/** Fully isolated on-disk workspace for one baseline test run. */
export interface BaselineWorkspace {
  readonly root: string
  readonly playbookDir: string
  readonly beaconDeckDir: string
  readonly dormantDeckDir: string
  readonly memoryDir: string
  readonly contractFile: string
  readonly historyDir: string
  readonly stateDir: string
  readonly env: NodeJS.ProcessEnv
  readonly clock: DeterministicClock
  readonly spec: BaselinePlaybookSpec
  rewritePlaybook(relativePath: string, content: string): void
  rewriteBeaconDeck(relativePath: string, content: string): void
  cleanup(): void
}

export interface MaterializeWorkspaceOptions extends CrowdedPlaybookOptions {
  readonly hasRattorney?: boolean
  readonly enableSquirrelevant?: boolean
  readonly enableBeaconTool?: boolean
  readonly includeDisabledTool?: boolean
  readonly clockStartMs?: number
}

function buildIsolatedEnv(root: string, playbookDir: string, toolsFile: string): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...process.env }
  for (const name of MACHINE_SERVICE_ENV) delete clean[name]
  return {
    ...clean,
    ...isolatedIdeEnv(root),
    HOME: root,
    XDG_CONFIG_HOME: join(root, "xdg-config"),
    XDG_STATE_HOME: join(root, "xdg-state"),
    XDG_DATA_HOME: join(root, "xdg-data"),
    CMONIQ_TOOLS_FILE: toolsFile,
    RIZZSTRUCTIONS_CONFIG_DIR: playbookDir,
    RIZZSTRUCTIONS_STATE_DIR: join(root, "state"),
    RIZZSTRUCTIONS_SERVICE_AUTOSTART: "0",
  }
}

function writeTree(baseDir: string, files: Readonly<Record<string, string>>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(baseDir, rel)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content, "utf8")
  }
}

/** Materialize an isolated baseline workspace with deterministic clock, playbook, decks, and tool registry. */
export function materializeBaselineWorkspace(options: MaterializeWorkspaceOptions = {}): BaselineWorkspace {
  const root = mkdtempSync(join(tmpdir(), "rizz-baseline-"))
  const playbookDir = join(root, "playbook")
  const beaconDeckDir = join(root, "decks", BASELINE_IDS.governedTool)
  const dormantDeckDir = join(root, "decks", BASELINE_IDS.disabledTool)
  const configDir = join(root, "xdg-config", "cmoniq")
  const toolsFile = join(configDir, "cmoniq-tools.json")
  const clock = createDeterministicClock(options.clockStartMs ?? BASELINE_EPOCH_MS)
  const spec = createCrowdedBaselinePlaybook({ includeOversizedSkill: options.includeOversizedSkill === true })

  mkdirSync(playbookDir, { recursive: true })
  mkdirSync(configDir, { recursive: true })
  writeFileSync(join(playbookDir, "targets.json"), `${JSON.stringify(spec.registry, null, 2)}\n`, "utf8")
  writeTree(playbookDir, spec.playbookFiles)
  writeTree(beaconDeckDir, spec.beaconDeckFiles)
  writeTree(dormantDeckDir, spec.dormantDeckFiles)

  const tools: Record<string, unknown> = {
    rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions", enabled: true },
    ...(options.enableSquirrelevant !== false ? { squirrelevant: { enabled: true } } : {}),
    ...(options.hasRattorney === true ? { rattorney: { package: "@cmoniq/cmoniq-rattorney", enabled: true } } : {}),
    ...(options.enableBeaconTool !== false
      ? {
          [BASELINE_IDS.governedTool]: {
            rizzdeck: beaconDeckDir,
            governedBy: "rizzstructions",
            enabled: true,
            pushFunction: pushEntry(root, BASELINE_IDS.governedTool),
          },
        }
      : {}),
    ...(options.includeDisabledTool !== false
      ? {
          [BASELINE_IDS.disabledTool]: {
            rizzdeck: dormantDeckDir,
            governedBy: "rizzstructions",
            enabled: false,
            pushFunction: pushEntry(root, BASELINE_IDS.disabledTool),
          },
        }
      : {}),
  }
  writeFileSync(toolsFile, `${JSON.stringify({ version: 1, tools }, null, 2)}\n`, "utf8")

  const env = buildIsolatedEnv(root, playbookDir, toolsFile)
  let rewriteCount = 0
  const writeWithBumpedMtime = (baseDir: string, rel: string, content: string): void => {
    const full = join(baseDir, rel)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content, "utf8")
    rewriteCount += 1
    const stampSeconds = Math.floor(Date.now() / 1000) + rewriteCount * MTIME_BUMP_SECONDS
    utimesSync(full, stampSeconds, stampSeconds)
  }

  return {
    root,
    playbookDir,
    beaconDeckDir,
    dormantDeckDir,
    memoryDir: join(root, "session-memory"),
    contractFile: join(root, "contracts.json"),
    historyDir: join(root, "history"),
    stateDir: join(root, "state"),
    env,
    clock,
    spec,
    rewritePlaybook: (rel, content) => writeWithBumpedMtime(playbookDir, rel, content),
    rewriteBeaconDeck: (rel, content) => writeWithBumpedMtime(beaconDeckDir, rel, content),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

/** Snapshot all fixture files inside a workspace with root-relative paths normalized for equality checks. */
export function snapshotWorkspaceFixture(workspace: BaselineWorkspace): Readonly<Record<string, string>> {
  const entries: Record<string, string> = {}
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return
    for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, item.name)
      if (item.isDirectory()) {
        walk(full)
        continue
      }
      const rel = relative(workspace.root, full).replace(/\\/g, "/")
      if (rel.endsWith(".mjs") || rel.endsWith(".log")) continue
      entries[rel] = readFileSync(full, "utf8").split(workspace.root).join("<WORKSPACE_ROOT>")
    }
  }
  walk(workspace.playbookDir)
  walk(join(workspace.root, "decks"))
  walk(join(workspace.root, "xdg-config"))
  return entries
}
