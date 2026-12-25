/**
 * A playbook whose `targets.json` cannot be read, and the commands that meet it.
 *
 * The file is the work of the developer: no command may advise to replace it.
 */
import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

/** A comma is missing at the end of the second line, so the reader stops in the third. */
const DAMAGED = '{\n  "general": { "description": "My own rules." }\n  "targets": {}\n}\n'

/** A machine with an installed playbook, whose registry holds the given text. */
function withMachine(text: string, run: (machine: { targetsPath: string; command: (...args: string[]) => { status: number | null; stdout: string; stderr: string } }) => void): void {
  const home = mkdtempSync(join(tmpdir(), "rizz-damaged-"))
  const config = join(home, ".config")
  const env = { PATH: process.env.PATH ?? "", HOME: home, XDG_CONFIG_HOME: config, XDG_STATE_HOME: join(home, ".local", "state"), CMONIQ_TOOLS_FILE: join(config, "cmoniq", "cmoniq-tools.json") }
  const command = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env })
  try {
    mkdirSync(config, { recursive: true })
    const { playbookDir } = JSON.parse(command("init", "--yes", "--ide", "none", "--json").stdout) as { playbookDir: string }
    const targetsPath = join(playbookDir, "targets.json")
    writeFileSync(targetsPath, text)
    run({ targetsPath, command })
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

test("doctor names the place of the error and never advises to replace the playbook", () =>
  withMachine(DAMAGED, ({ targetsPath, command }) => {
    const { checks } = JSON.parse(command("doctor", "--json").stdout) as { checks: { name: string; ok: boolean; detail: string; remediation?: string }[] }
    const playbook = checks.find(({ name }) => name === "playbook")!
    assert.equal(playbook.ok, false)
    assert.ok(playbook.detail.includes(targetsPath) && playbook.detail.includes("line 3"), playbook.detail)
    assert.doesNotMatch(playbook.remediation ?? "", /init|--force/)
    assert.equal(readFileSync(targetsPath, "utf8"), DAMAGED)
  }))

test("update names the place of the error and never advises to replace the playbook", () =>
  withMachine(DAMAGED, ({ targetsPath, command }) => {
    const answer = command("update", "--json")
    assert.notEqual(answer.status, 0)
    assert.match(answer.stderr, /line 3/)
    assert.doesNotMatch(answer.stderr + answer.stdout, /init --yes|--force/)
    assert.equal(readFileSync(targetsPath, "utf8"), DAMAGED)
  }))
