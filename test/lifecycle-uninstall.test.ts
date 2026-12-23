import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { pluginAreaDir, pluginSlotRoot } from "@cmoniq/cmoniq-ide-adapter"

/** Tests for rizzstructions uninstall slot cleanup and default --purge behavior (SRQ-RIZ-068/069). */

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

interface Sandbox {
  readonly home: string
  readonly env: NodeJS.ProcessEnv
  readonly cleanup: () => void
}

function createSandbox(): Sandbox {
  const home = mkdtempSync(join(tmpdir(), "rizz-uninstall-"))
  const config = join(home, ".config")
  mkdirSync(config, { recursive: true })
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    XDG_CONFIG_HOME: config,
    XDG_STATE_HOME: join(home, ".local", "state"),
    CMONIQ_TOOLS_FILE: join(config, "cmoniq", "cmoniq-tools.json"),
  }
  return { home, env, cleanup: () => rmSync(home, { recursive: true, force: true }) }
}

function run(box: Sandbox, args: readonly string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: box.env })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test("rizzstructions uninstall removes installed IDE plugin slots and leaves editor settings untouched", () => {
  const box = createSandbox()
  try {
    const opencodeDir = join(box.env.XDG_CONFIG_HOME as string, "opencode")
    mkdirSync(join(opencodeDir, "plugins"), { recursive: true })
    const opencodeSettings = join(opencodeDir, "opencode.json")
    const beforeSettings = '{\n  "model": "keep-me"\n}\n'
    writeFileSync(opencodeSettings, beforeSettings, "utf8")

    const init = run(box, ["init", "--yes", "--ide", "opencode", "--json"])
    assert.equal(init.status, 0, init.stderr)
    const slot = pluginSlotRoot("opencode", box.env)
    assert.equal(existsSync(slot), true)

    const uninstall = run(box, ["uninstall", "--json"])
    assert.equal(uninstall.status, 0, uninstall.stderr)
    const payload = JSON.parse(uninstall.stdout) as {
      ok: boolean
      removed: boolean
      slotsRemoved: string[]
      slotsPreservedFor: string[]
      configRemoved: boolean
    }
    assert.equal(payload.ok, true)
    assert.equal(payload.removed, true)
    assert.deepEqual(payload.slotsRemoved, ["opencode"])
    assert.deepEqual(payload.slotsPreservedFor, [])
    assert.equal(payload.configRemoved, false)
    assert.equal(existsSync(slot), false, "OpenCode plugin slot should be removed")
    assert.equal(
      existsSync(join(pluginAreaDir("opencode", box.env), "cmoniq-ide-adapter-tui")),
      false,
      "OpenCode TUI plugin folder should be removed",
    )
    assert.equal(readFileSync(opencodeSettings, "utf8"), beforeSettings)
    assert.equal(existsSync(join(box.env.XDG_CONFIG_HOME as string, "rizzstructions", "targets.json")), true)
  } finally {
    box.cleanup()
  }
})

test("rizzstructions uninstall preserves shared IDE plugin slots when another hooked tool remains registered", () => {
  const box = createSandbox()
  try {
    const opencodeDir = join(box.env.XDG_CONFIG_HOME as string, "opencode")
    mkdirSync(join(opencodeDir, "plugins"), { recursive: true })
    assert.equal(run(box, ["init", "--yes", "--ide", "opencode"]).status, 0)

    const registryPath = box.env.CMONIQ_TOOLS_FILE as string
    const registry = JSON.parse(readFileSync(registryPath, "utf8")) as { tools: Record<string, unknown> }
    registry.tools["rattorney"] = {
      package: "@cmoniq/cmoniq-rattorney",
      ideHooks: [{ id: "rattorney", entry: "/fake/rattorney.js", create: "createDefaultSessionContractTool" }],
    }
    writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8")

    const uninstall = run(box, ["uninstall", "--json"])
    assert.equal(uninstall.status, 0, uninstall.stderr)
    const payload = JSON.parse(uninstall.stdout) as {
      slotsRemoved: string[]
      slotsPreservedFor: string[]
    }
    assert.deepEqual(payload.slotsRemoved, [])
    assert.deepEqual(payload.slotsPreservedFor, ["rattorney"])
    assert.equal(existsSync(pluginSlotRoot("opencode", box.env)), true, "shared plugin slot should stay for rattorney")
  } finally {
    box.cleanup()
  }
})

test("rizzstructions uninstall --purge deletes the default playbook directory without --config", () => {
  const box = createSandbox()
  try {
    const defaultPlaybook = join(box.env.XDG_CONFIG_HOME as string, "rizzstructions")
    assert.equal(run(box, ["init", "--yes", "--ide", "none"]).status, 0)
    assert.equal(existsSync(join(defaultPlaybook, "targets.json")), true)

    const uninstall = run(box, ["uninstall", "--purge", "--json"])
    assert.equal(uninstall.status, 0, uninstall.stderr)
    const payload = JSON.parse(uninstall.stdout) as { configDir: string; configRemoved: boolean }
    assert.equal(payload.configDir, defaultPlaybook)
    assert.equal(payload.configRemoved, true)
    assert.equal(existsSync(defaultPlaybook), false, "default playbook directory should be deleted")
  } finally {
    box.cleanup()
  }
})

test("rizzstructions uninstall --purge removes the playbook the registry names and never the folder of the IDEs", () => {
  const box = createSandbox()
  try {
    const playbook = join(box.home, "playbook")
    const opencodeDir = join(box.env.XDG_CONFIG_HOME as string, "opencode")
    mkdirSync(opencodeDir, { recursive: true })
    const settings = join(opencodeDir, "opencode.json")
    const ownSettings = '{\n  "model": "keep-me"\n}\n'
    writeFileSync(settings, ownSettings, "utf8")

    assert.equal(run(box, ["init", "--yes", "--ide", "none", "--dir", playbook]).status, 0)
    assert.equal(existsSync(join(playbook, "targets.json")), true)

    const uninstall = run(box, ["uninstall", "--purge", "--json"])
    assert.equal(uninstall.status, 0, uninstall.stderr)
    const payload = JSON.parse(uninstall.stdout) as { configDir: string; configRemoved: boolean }
    assert.equal(payload.configDir, playbook)
    assert.equal(payload.configRemoved, true)
    assert.equal(existsSync(playbook), false, "the playbook the registry names should be deleted")
    // The folder of the IDEs belongs to the developer: the purge never touches it.
    assert.equal(existsSync(settings), true, "the settings of the IDE should be kept")
    assert.equal(readFileSync(settings, "utf8"), ownSettings)
  } finally {
    box.cleanup()
  }
})
