/**
 * The machine of the tests of the rizzplays.
 *
 * Every test runs on a machine of its own: a temp config dir, a temp registry of the tools and
 * a temp playbook. The deck of the tests is written into the temp folder, and the push function
 * of the tool is a module of its own that counts the calls it received.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { refreshRizzplays, type RizzplayRefreshResult } from "../src/rizzplays/refresh.js"

/** A machine of its own: the env that names its folders and its registry of the tools. */
export function machine(): { readonly env: NodeJS.ProcessEnv; readonly dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "rizz-rizzplays-"))
  const configDir = join(dir, "config")
  const playbook = join(dir, "playbook")
  mkdirSync(configDir, { recursive: true })
  mkdirSync(playbook, { recursive: true })
  return {
    dir,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: configDir,
      CMONIQ_TOOLS_FILE: join(configDir, "cmoniq-tools.json"),
      RIZZSTRUCTIONS_CONFIG_DIR: playbook,
    },
  }
}

/** The registry of the tools of the machine. */
export function writeRegistry(env: NodeJS.ProcessEnv, tools: Record<string, unknown>): void {
  writeFileSync(env["CMONIQ_TOOLS_FILE"]!, JSON.stringify({ version: 1, tools }, null, 2), "utf8")
}

/**
 * The push function of a tool: the module that writes the rizzplay of the tool.
 *
 * The module is what a tool exports: it counts the calls it received, so that a test can tell
 * that the refresh called the push function of the tool, and it pushes through rizzler.
 */
export function writePushModule(dir: string, tool: string): string {
  const path = join(dir, `push-${tool}.mjs`)
  const source = [
    'import { appendFileSync } from "node:fs"',
    'import { fileURLToPath } from "node:url"',
    `import { createPushFunction } from ${JSON.stringify(import.meta.resolve("@cmoniq/cmoniq-rizzler"))}`,
    "",
    `const calls = fileURLToPath(new URL("./push-${tool}.calls.log", import.meta.url))`,
    `const push = createPushFunction(${JSON.stringify(tool)})`,
    "",
    "export function pushRizzplay(options) {",
    '  appendFileSync(calls, "push\\n")',
    "  return push(options)",
    "}",
    "",
  ].join("\n")
  writeFileSync(path, source, "utf8")
  return path
}

/**
 * A push function that fails: the module throws before the tool writes anything.
 *
 * The module has a name of its own: Node keeps a module that was loaded once, so a module that
 * fails has to be another file than the module that worked.
 */
export function writeFailingPushModule(dir: string, tool: string): string {
  const path = join(dir, `push-${tool}-failing.mjs`)
  const source = [
    "export function pushRizzplay() {",
    `  throw new Error("the push function of ${tool} cannot write its rizzplay")`,
    "}",
    "",
  ].join("\n")
  writeFileSync(path, source, "utf8")
  return path
}

/** The number of calls the push function of a tool received. */
export function pushCalls(dir: string, tool: string): number {
  const path = join(dir, `push-${tool}.calls.log`)
  if (!existsSync(path)) return 0
  return readFileSync(path, "utf8").split("\n").filter((line) => line !== "").length
}

/** The entry of the registry that names the push function of a tool. */
export function pushEntry(dir: string, tool: string): { entry: string; push: string } {
  return { entry: writePushModule(dir, tool), push: "pushRizzplay" }
}

/** A small deck: one skill with a rizzplay part, one reminder and one conditional instruction. */
export function writeDeck(folder: string, tool: string, readsSurface = false): void {
  mkdirSync(join(folder, "slices"), { recursive: true })
  mkdirSync(join(folder, "files"), { recursive: true })
  writeFileSync(join(folder, "slices", "overview.md"), "# Overview\n\nThe demo tool.\n", "utf8")
  writeFileSync(join(folder, "files", "reminder.md"), "Keep the demo small.\n", "utf8")
  const skill: Record<string, unknown> = {
    id: `use-${tool}`,
    license: "FSL-1.1-ALv2",
    title: `Using ${tool}`,
    description: { base: `Use ${tool} through its command line.` },
    rizzplay: {
      priority: "normal",
      forms: { brief: `Use the ${tool} CLI.`, nudge: `The ${tool} CLI is the way.` },
      triggers: [{ promptMatches: tool }],
    },
    sections: [{ id: "overview", heading: "Overview", slices: [{ file: "slices/overview.md" }] }],
  }
  if (readsSurface) skill["when"] = { eq: { path: "target.surface", value: "cli" } }
  const deck: Record<string, unknown> = {
    schemaVersion: 1,
    tool,
    version: "1.0.0",
    configDefaults: { features: { demo: true } },
    conditions: { demoOn: { eq: { path: "config.features.demo", value: true } } },
    skills: [skill],
    reminders: [
      {
        id: "demo-reminder",
        title: "The demo reminder",
        when: { condition: { name: "demoOn" } },
        forms: {
          fullFile: "files/reminder.md",
          brief: "Keep the demo small.",
          nudge: "Keep the demo small.",
        },
      },
    ],
    conditionalInstructions: [
      {
        id: "demo-instruction",
        label: "The demo instruction",
        on: ["tool.before"],
        forms: {
          fullFile: "files/reminder.md",
          brief: "Check the demo.",
          nudge: "Check the demo.",
        },
      },
    ],
  }
  writeFileSync(join(folder, "rizzdeck.json"), JSON.stringify(deck, null, 2), "utf8")
}

let fallbackRattorneyDeck: string | undefined

/** The deck of rattorney: the sibling monorepo deck when present, else a self-contained surface-aware fixture. */
export function rattorneyDeck(): string {
  let folder = dirname(fileURLToPath(import.meta.url))
  while (!existsSync(join(folder, "package.json"))) folder = dirname(folder)
  const deck = join(dirname(folder), "rattorney", "rizzdeck")
  if (existsSync(deck)) return deck
  if (fallbackRattorneyDeck === undefined || !existsSync(fallbackRattorneyDeck)) {
    const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-surface-deck-"))
    process.once("exit", () => rmSync(dir, { recursive: true, force: true }))
    writeDeck(dir, "rattorney", true)
    fallbackRattorneyDeck = dir
  }
  return fallbackRattorneyDeck
}

/** The statuses of a tool in the results of a refresh. */
export function statusOf(results: readonly RizzplayRefreshResult[], tool: string): string[] {
  return results.filter((result) => result.tool === tool).map((result) => result.status)
}

/** The reason of a tool in the results of a refresh. */
export function reasonOf(results: readonly RizzplayRefreshResult[], tool: string): string {
  return results.find((result) => result.tool === tool)?.reason ?? ""
}

/** The file of the rizzplay that the registry of the tools names for a tool. */
export function recordedRizzplay(env: NodeJS.ProcessEnv, tool: string): string | undefined {
  const path = env["CMONIQ_TOOLS_FILE"]!
  const registry = JSON.parse(readFileSync(path, "utf8")) as {
    tools: Record<string, { rizzplay?: string }>
  }
  return registry.tools[tool]?.rizzplay
}

/** The refresh of the rizzplays of a machine. */
export function refresh(env: NodeJS.ProcessEnv): Promise<RizzplayRefreshResult[]> {
  return refreshRizzplays(env)
}
