/**
 * The machine the tests of the governance of the skills run against.
 *
 * Every test runs on a machine of its own: a temp home with the skill folders of the IDEs in
 * it, a temp registry of the tools and a temp playbook. Nothing of the machine of the developer
 * is read or written.
 */
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { isolatedIdeEnv } from "@cmoniq/cmoniq-ide-adapter"
import { fileURLToPath } from "node:url"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

/** A machine of its own: the env that names its folders and its registry of the tools. */
export interface Machine {
  /** The folder of the machine. */
  readonly dir: string
  /** The home folder of the user of the machine. */
  readonly home: string
  /** The folder of the playbook. */
  readonly playbook: string
  /** The environment that names the folders of the machine. */
  readonly env: NodeJS.ProcessEnv
}

/** The answer of the command line of the tool. */
export interface Answer {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
}

/** The entry of a tool in the registry of the tools of the machine. */
export interface ToolEntry {
  readonly package?: string
  readonly rizzdeck?: string
  readonly configFiles?: string[]
  readonly governedBy?: string
  readonly nativeSkills?: string[]
  readonly rizzplay?: string
  readonly pushFunction?: { readonly entry: string; readonly push: string }
  readonly enabled?: boolean
}

/** The registry of the tools of the machine. */
export interface Registry {
  readonly version: number
  readonly tools: Record<string, ToolEntry>
}

/**
 * A machine of the test: a home folder, a playbook of its own, and the environment that names them.
 *
 * The home folder holds the skill folder of Claude Code, so that the IDE is on the machine: a
 * skill of a tool is written into the skill folder of an IDE that is there.
 */
export function machine(): Machine {
  const dir = mkdtempSync(join(tmpdir(), "rizz-governance-"))
  // Every IDE of the machine lives in the folder of the test, whatever the shell pins.
  const ideEnv = isolatedIdeEnv(dir)
  const home = ideEnv.HOME
  const config = ideEnv.XDG_CONFIG_HOME
  const playbook = join(dir, "playbook")
  mkdirSync(join(home, ".claude", "skills"), { recursive: true })
  mkdirSync(config, { recursive: true })
  mkdirSync(playbook, { recursive: true })
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...ideEnv,
    CMONIQ_TOOLS_FILE: join(config, "cmoniq-tools.json"),
    RIZZSTRUCTIONS_CONFIG_DIR: playbook,
  }
  delete env["RIZZSTRUCTIONS_PLAYBOOK"]
  return { dir, home, playbook, env }
}

/** Run the command line of the tool. */
export function run(args: readonly string[], env: NodeJS.ProcessEnv): Answer {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** Write the registry of the tools of the machine. */
export function writeRegistry(env: NodeJS.ProcessEnv, tools: Record<string, ToolEntry>): void {
  writeFileSync(env["CMONIQ_TOOLS_FILE"]!, JSON.stringify({ version: 1, tools }, null, 2), "utf8")
}

/** The registry of the tools of the machine, as it stands on the disk. */
export function registryOf(env: NodeJS.ProcessEnv): Registry {
  return JSON.parse(readFileSync(env["CMONIQ_TOOLS_FILE"]!, "utf8")) as Registry
}

let fallbackRattorneyDeck: string | undefined

/** Create a self-contained fallback rattorney rizzdeck for standalone checkouts without sibling repos. */
function ensureFallbackRattorneyDeck(): string {
  if (fallbackRattorneyDeck !== undefined && existsSync(fallbackRattorneyDeck)) return fallbackRattorneyDeck
  const dir = mkdtempSync(join(tmpdir(), "rizz-rattorney-deck-"))
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, "slices"), { recursive: true })
  writeFileSync(join(dir, "slices", "overview.md"), "# Rattorney\n\nRecord readings and validate work.\n", "utf8")
  writeFileSync(join(dir, "slices", "cli.md"), "Use the rattorney CLI on the cli surface.\n", "utf8")
  writeFileSync(
    join(dir, "rizzdeck.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        tool: "rattorney",
        version: "0.1.0",
        configDefaults: { features: { requests: true } },
        conditions: { cliOnly: { eq: { path: "target.surface", value: "cli" } } },
        skills: [
          {
            id: "use-rattorney",
            license: "Apache-2.0",
            title: "Using rattorney",
            description: { base: "Record request readings and validate completed work." },
            rizzplay: {
              priority: "normal",
              forms: { brief: "Use rattorney.", nudge: "Record a reading first." },
              triggers: [{ promptMatches: "rattorney" }],
            },
            sections: [
              {
                id: "overview",
                heading: "Overview",
                slices: [
                  { file: "slices/overview.md" },
                  { file: "slices/cli.md", when: { condition: { name: "cliOnly" } } },
                ],
              },
            ],
          },
        ],
      },
      null,
      2,
    ),
    "utf8",
  )
  fallbackRattorneyDeck = dir
  return dir
}

/** The deck of rattorney: the sibling monorepo deck when present, else a self-contained fixture deck. */
export function rattorneyDeck(): string {
  let folder = dirname(fileURLToPath(import.meta.url))
  while (!existsSync(join(folder, "package.json"))) folder = dirname(folder)
  const deck = join(dirname(folder), "rattorney", "rizzdeck")
  return existsSync(deck) ? deck : ensureFallbackRattorneyDeck()
}

/**
 * The push function of a tool: the module that writes the rizzplay of the tool.
 *
 * The module is what a tool exports: rizzstructions calls the push function that the entry of
 * the tool names, and the tool writes its rizzplay through rizzler.
 */
export function writePushModule(box: Machine, tool: string): string {
  const path = join(box.dir, `push-${tool}.mjs`)
  const source = [
    `import { createPushFunction } from ${JSON.stringify(import.meta.resolve("@cmoniq/cmoniq-rizzler"))}`,
    "",
    `const push = createPushFunction(${JSON.stringify(tool)})`,
    "",
    "export function pushRizzplay(options) {",
    "  return push(options)",
    "}",
    "",
  ].join("\n")
  writeFileSync(path, source, "utf8")
  return path
}

/** The entry of the registry that names the push function of a tool. */
export function pushEntry(box: Machine, tool: string): { entry: string; push: string } {
  return { entry: writePushModule(box, tool), push: "pushRizzplay" }
}

/** A native skill in the skill folder of Claude Code, as an IDE writes it. */
export function nativeSkill(home: string, id: string): string {
  const folder = join(home, ".claude", "skills", id)
  mkdirSync(folder, { recursive: true })
  const path = join(folder, "SKILL.md")
  writeFileSync(path, `---\nname: ${id}\ndescription: The craft of ${id}.\n---\n# ${id}\n\nThe body.\n`, "utf8")
  return path
}

/** The files of the store of the rizzplays of the machine. */
export function rizzplayFiles(box: Machine): string[] {
  const dir = join(box.playbook, ".generated", "rizzplays")
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .sort()
    .map((name) => join(dir, name))
}
