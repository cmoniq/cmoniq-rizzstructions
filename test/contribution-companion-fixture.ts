/**
 * Neutral external fixture companions (`beacon`, `alpha`, `beta`) for verifying the generic
 * contribution contract (`SRQ-RIZ-109` – `SRQ-RIZ-111`) with zero companion branches in `src/`.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  compileRizzplay,
  rizzplayPath,
  writeStoredRizzplay,
  type Rizzdeck,
  type RizzdeckContribution,
  type RizzplayContribution,
} from "@cmoniq/cmoniq-rizzler"

export interface FixtureMachine {
  readonly dir: string
  readonly configDir: string
  readonly stateDir: string
  readonly env: NodeJS.ProcessEnv
}

/** Create an isolated temporary workstation environment for generic contribution tests. */
export function createContributionTestMachine(prefix = "riz-contrib-"): FixtureMachine {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const configDir = join(dir, "playbook")
  const stateDir = join(dir, "state")
  const toolsFile = join(dir, "cmoniq-tools.json")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(
    toolsFile,
    JSON.stringify({ version: 1, tools: { rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" } } }),
    "utf8",
  )
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: join(dir, "home"),
    XDG_CONFIG_HOME: join(dir, "xdg-config"),
    XDG_STATE_HOME: join(dir, "xdg-state"),
    RIZZSTRUCTIONS_CONFIG_DIR: configDir,
    RIZZSTRUCTIONS_STATE_DIR: stateDir,
    CMONIQ_TOOLS_FILE: toolsFile,
  }
  mkdirSync(env.HOME!, { recursive: true })
  return { dir, configDir, stateDir, env }
}

/** Write `cmoniq-tools.json` with custom tool entries (enabled/disabled/governed). */
export function writeTestToolsRegistry(
  env: NodeJS.ProcessEnv,
  tools: Record<string, Record<string, unknown>>,
  enabled?: boolean,
): void {
  writeFileSync(
    env.CMONIQ_TOOLS_FILE!,
    JSON.stringify({ version: 1, ...(enabled !== undefined ? { enabled } : {}), tools }, null, 2),
    "utf8",
  )
}

/** Compile a deck with `contributions[]` via `rizzler` and install its rizzplay in the machine store. */
export function installFixtureContributionDeck(
  env: NodeJS.ProcessEnv,
  spec: {
    readonly tool: string
    readonly version?: string
    readonly files: Readonly<Record<string, string>>
    readonly contributions: readonly RizzdeckContribution[]
  },
): ReadonlyMap<string, RizzplayContribution> {
  const deckDir = join(env.RIZZSTRUCTIONS_CONFIG_DIR!, "decks", spec.tool)
  mkdirSync(deckDir, { recursive: true })
  for (const [rel, body] of Object.entries(spec.files)) {
    const abs = join(deckDir, rel)
    mkdirSync(join(abs, ".."), { recursive: true })
    writeFileSync(abs, body, "utf8")
  }
  const deck: Rizzdeck = {
    schemaVersion: 1,
    tool: spec.tool,
    version: spec.version ?? "1.0.0",
    skills: [],
    contributions: spec.contributions,
    files: spec.files,
    source: join(deckDir, "rizzdeck.json"),
  }
  writeFileSync(
    deck.source,
    JSON.stringify({
      schemaVersion: deck.schemaVersion,
      tool: deck.tool,
      version: deck.version,
      skills: deck.skills,
      contributions: deck.contributions,
    }),
    "utf8",
  )
  const rizzplay = compileRizzplay(deck)
  const storedPath = rizzplayPath(env, spec.tool, "any")
  writeStoredRizzplay(storedPath, {
    tool: spec.tool,
    surface: "any",
    inputHash: rizzplay.inputHash,
    compiledAt: new Date().toISOString(),
    rizzplay,
  })
  // Register the tool in cmoniq-tools.json just like rizzler does so refreshRizzplays keeps its rizzplay.
  const registryPath = env.CMONIQ_TOOLS_FILE!
  const current = JSON.parse(readFileSync(registryPath, "utf8")) as {
    version: number
    enabled?: boolean
    tools: Record<string, Record<string, unknown>>
  }
  current.tools[spec.tool] = {
    ...(current.tools[spec.tool] ?? {}),
    rizzdeck: deckDir,
    governedBy: "rizzstructions",
    rizzplays: [storedPath],
  }
  writeFileSync(registryPath, JSON.stringify(current, null, 2), "utf8")
  return new Map((rizzplay.contributions ?? []).map((entry) => [entry.ref, entry]))
}

/** Build the standard `beacon` fixture contributions covering machine state, queuing, allowances, and settlement. */
export function installBeaconFixture(env: NodeJS.ProcessEnv): ReadonlyMap<string, RizzplayContribution> {
  return installFixtureContributionDeck(env, {
    tool: "beacon",
    files: {
      "files/pressure-tip.md":
        "Beacon advisory: prefer {{preferredPlan}} (urgency {{ratio}}x for {{targetSlot}}). Run `beacon ack {{targetSlot}}` once handled.",
      "files/queued-tip.md":
        "Beacon queued update: stage {{stageName}} requires `beacon sync {{stageName}}`.",
      "files/allowance-tip.md":
        "Beacon allowance test: check {{itemName}} now.",
    },
    contributions: [
      {
        id: "pressure-tip",
        label: "Beacon pressure tip",
        on: ["prompt", "tool.after"],
        priority: "low",
        factKeys: ["preferredPlan", "ratio", "targetSlot"],
        match: {
          excludePrograms: ["codex"],
          factConditions: [{ fact: "ratio", op: "gte", value: 1.25 }],
        },
        pace: { perRevision: true },
        maxAgeMs: 1_800_000,
        settledBy: [{ commandMatches: "\\bbeacon\\s+ack\\b" }],
        followUpChecks: [
          { tools: ["mcp__beacon__ack"] },
          { commandMatches: "\\bbeacon\\s+ack\\b" },
        ],
        forms: {
          fullFile: "files/pressure-tip.md",
          brief: "Prefer {{preferredPlan}} ({{ratio}}x); run `beacon ack {{targetSlot}}`.",
          nudge: "Run `beacon ack {{targetSlot}}`.",
        },
      },
      {
        id: "queued-tip",
        label: "Beacon queued tip",
        on: ["prompt"],
        priority: "low",
        factKeys: ["stageName"],
        pace: { perRevision: true },
        forms: {
          fullFile: "files/queued-tip.md",
          brief: "Run `beacon sync {{stageName}}`.",
          nudge: "Sync {{stageName}}.",
        },
      },
      {
        id: "allowance-tip",
        label: "Beacon allowance tip",
        on: ["prompt"],
        priority: "normal",
        factKeys: ["itemName"],
        pace: { maxPerTurn: 1, maxPerSession: 1 },
        forms: {
          fullFile: "files/allowance-tip.md",
          brief: "Check {{itemName}}.",
          nudge: "Check {{itemName}}.",
        },
      },
    ],
  })
}

/** HTTP helper posting JSON to a running `startRizzstructionsService` URL. */
export async function postJson(
  url: string,
  path: string,
  body: unknown,
): Promise<{ readonly status: number; readonly json: Record<string, unknown> }> {
  const response = await fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  return { status: response.status, json: (await response.json()) as Record<string, unknown> }
}

/** HTTP helper reading JSON from a running `startRizzstructionsService` URL. */
export async function getJson(
  url: string,
  path: string,
): Promise<{ readonly status: number; readonly json: Record<string, unknown> }> {
  const response = await fetch(`${url}${path}`)
  return { status: response.status, json: (await response.json()) as Record<string, unknown> }
}
