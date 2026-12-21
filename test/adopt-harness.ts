import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { isolatedIdeEnv } from "@cmoniq/cmoniq-ide-adapter"
import { fileURLToPath } from "node:url"
import type { TargetRegistry } from "../src/index.js"

/**
 * The machine the tests of the `adopt` command run against.
 *
 * Every test gets a home folder with the skill folders of the IDEs in it and a playbook with
 * a registry in it. Nothing of the machine of the developer is read or written.
 */

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

/** A machine of the test: a home folder, a playbook of its own, and the environment that names them. */
export interface Sandbox {
  readonly home: string
  readonly configDir: string
  readonly env: NodeJS.ProcessEnv
}

/** The answer of the command line of the tool. */
export interface Answer {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
}

/** Run the command line of the tool. */
export function run(args: readonly string[], env: NodeJS.ProcessEnv): Answer {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** A sandbox with a registry in it. */
export function sandbox(registry: unknown = {}): Sandbox {
  // Every IDE of the machine lives in the folder of the test, whatever the shell pins.
  const ideEnv = isolatedIdeEnv(mkdtempSync(join(tmpdir(), "rizz-adopt-home-")))
  const home = ideEnv.HOME
  mkdirSync(home, { recursive: true })
  const configDir = mkdtempSync(join(tmpdir(), "rizz-adopt-config-"))
  writeFileSync(join(configDir, "targets.json"), `${JSON.stringify(registry, null, 2)}\n`, "utf8")
  return {
    home,
    configDir,
    env: {
      ...process.env,
      ...ideEnv,
      RIZZSTRUCTIONS_CONFIG_DIR: configDir,
    },
  }
}

/** The registry as it stands on the disk. */
export function onDisk(dir: string): TargetRegistry {
  return JSON.parse(readFileSync(join(dir, "targets.json"), "utf8")) as TargetRegistry
}

/** A native skill in the skill folder of Claude Code, as an IDE writes it. */
export function nativeSkill(home: string, id: string, frontMatter = ""): string {
  const folder = join(home, ".claude", "skills", id)
  mkdirSync(folder, { recursive: true })
  const path = join(folder, "SKILL.md")
  const front = frontMatter || `name: ${id}\ndescription: The craft of ${id}.`
  writeFileSync(path, `---\n${front}\n---\n# ${id}\n\nThe body of ${id}.\n`, "utf8")
  return path
}
