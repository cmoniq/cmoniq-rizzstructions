import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { pluginSlotRoot } from "@cmoniq/cmoniq-ide-adapter"
import { runCliInProcess, type CliRunResult } from "./in-process-cli.js"

/**
 * The update of rizzstructions on a machine.
 *
 * The update re-applies the parts of the install that an upgrade changes - the wiring of the
 * IDEs and the entry in the registry of the tools - and it writes nothing on a machine that is
 * up to date. The playbook and every file of its rules belong to the developer.
 */

interface Sandbox {
  readonly home: string
  readonly env: NodeJS.ProcessEnv
  readonly cleanup: () => void
}

/** A machine of its own for the command: the home, the configuration and the tools registry. */
function sandbox(): Sandbox {
  const home = mkdtempSync(join(tmpdir(), "rizz-update-"))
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

function run(box: Sandbox, args: readonly string[]): Promise<CliRunResult> {
  return runCliInProcess(args, { env: box.env })
}

/** The moment a file was written, precise enough to tell two writes apart. */
function stampOf(path: string): bigint {
  return statSync(path, { bigint: true }).mtimeNs
}

test("update re-applies the wiring of the installation and keeps the playbook and the rules files of the developer (WF-RIZ-10)", async () => {
  const box = sandbox()
  try {
    mkdirSync(join(box.env.XDG_CONFIG_HOME as string, "opencode"), { recursive: true })

    const installed = await run(box, [
      "init",
      "--yes",
      "--ide",
      "opencode",
      "--packs",
      "general-development",
      "--json",
    ])
    assert.equal(installed.status, 0, installed.stderr)
    const playbook = (JSON.parse(installed.stdout) as { playbookDir: string; toolsPath: string }).playbookDir
    const toolsPath = (JSON.parse(installed.stdout) as { toolsPath: string }).toolsPath

    // The machine is behind: the slot of the IDE and the build that the registry names are the
    // ones of the older version.
    const slot = pluginSlotRoot("opencode", box.env)
    writeFileSync(slot, "// the slot of the older version\n", "utf8")

    // The developer wrote a rule of their own into the rules file of a starter domain: the file
    // now differs from the catalogue, and the update leaves it alone.
    const rulesFile = join(playbook, "domains", "general-development", "AGENTS.md")
    const ownRules = `${readFileSync(rulesFile, "utf8")}\n## My own rule\n\nAlways use tabs.\n`
    writeFileSync(rulesFile, ownRules, "utf8")
    const registry = JSON.parse(readFileSync(toolsPath, "utf8")) as {
      tools: Record<string, { ideHooks?: { entry?: string }[] }>
    }
    registry.tools.rizzstructions?.ideHooks?.forEach((hook) => {
      hook.entry = "/nowhere/rizzstructions/index.js"
    })
    writeFileSync(toolsPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8")

    // The developer turned the default reminder off: that is their rule, and the update
    // leaves it alone - the way `init --force` would not.
    const targetsPath = join(playbook, "targets.json")
    const targets = JSON.parse(readFileSync(targetsPath, "utf8")) as {
      general: { reminders: unknown[] }
    }
    targets.general.reminders = []
    writeFileSync(targetsPath, `${JSON.stringify(targets, null, 2)}\n`, "utf8")

    const answer = await run(box, ["update", "--json"])

    assert.equal(answer.status, 0, answer.stderr)
    const document = JSON.parse(answer.stdout) as {
      ok: boolean
      changed: boolean
      ides: string[]
      writtenFiles: string[]
    }
    assert.equal(document.ok, true)
    assert.equal(document.changed, true)
    assert.deepEqual(document.ides, ["opencode"])
    assert.ok(document.writtenFiles.includes(slot), "the slot of the IDE is written again")
    assert.ok(!document.writtenFiles.includes(rulesFile), "the rules file of the developer is not written")

    // The slot of the IDE holds the current wiring again.
    assert.match(readFileSync(slot, "utf8"), /loadRegisteredIdeTools/)
    // The rules file holds the rule of the developer, byte for byte.
    assert.equal(readFileSync(rulesFile, "utf8"), ownRules)
    // The registry names the build of rizzstructions again.
    const after = JSON.parse(readFileSync(toolsPath, "utf8")) as {
      tools: Record<string, { ideHooks?: { entry?: string }[] }>
    }
    const entries = after.tools.rizzstructions?.ideHooks?.map((hook) => hook.entry) ?? []
    assert.ok(entries.length > 0)
    for (const entry of entries) {
      assert.notEqual(entry, "/nowhere/rizzstructions/index.js")
      assert.ok(existsSync(entry as string), `the build ${entry} is missing`)
    }
    // The rule of the developer is still the rule of the developer.
    const kept = JSON.parse(readFileSync(targetsPath, "utf8")) as { general: { reminders: unknown[] } }
    assert.deepEqual(kept.general.reminders, [])
  } finally {
    box.cleanup()
  }
})

test("update writes nothing on a machine that is up to date", async () => {
  const box = sandbox()
  try {
    mkdirSync(join(box.env.XDG_CONFIG_HOME as string, "opencode"), { recursive: true })
    const installed = await run(box, [
      "init",
      "--yes",
      "--ide",
      "opencode",
      "--packs",
      "general-development",
      "--json",
    ])
    assert.equal(installed.status, 0, installed.stderr)
    const answer = JSON.parse(installed.stdout) as { playbookDir: string; toolsPath: string }

    const first = await run(box, ["update", "--json"])

    assert.equal(first.status, 0, first.stderr)
    const document = JSON.parse(first.stdout) as {
      ok: boolean
      changed: boolean
      message: string
      writtenFiles: string[]
    }
    assert.equal(document.ok, true)
    assert.equal(document.changed, false)
    assert.equal(document.message, "nothing changed")
    assert.deepEqual(document.writtenFiles, [])

    // The second run writes nothing either: the files of the machine keep the moment they
    // were written.
    const slot = pluginSlotRoot("opencode", box.env)
    const rulesFile = join(answer.playbookDir, "domains", "general-development", "AGENTS.md")
    const before = [stampOf(slot), stampOf(rulesFile), stampOf(answer.toolsPath)]

    const second = await run(box, ["update", "--json"])

    assert.equal(second.status, 0, second.stderr)
    const again = JSON.parse(second.stdout) as { changed: boolean; message: string }
    assert.equal(again.changed, false)
    assert.equal(again.message, "nothing changed")
    assert.deepEqual([stampOf(slot), stampOf(rulesFile), stampOf(answer.toolsPath)], before)
  } finally {
    box.cleanup()
  }
})

test("update brings the entry of the tool in step, the declaration of the MCP server included", async () => {
  const box = sandbox()
  try {
    assert.equal((await run(box, ["init", "--yes", "--ide", "none", "--json"])).status, 0)
    const registryPath = box.env.CMONIQ_TOOLS_FILE as string

    // The machine was installed with an older version of the entry: it names no MCP server.
    const registry = JSON.parse(readFileSync(registryPath, "utf8")) as {
      tools: Record<string, Record<string, unknown>>
    }
    delete registry.tools.rizzstructions?.mcpServer
    writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8")

    const answer = await run(box, ["update", "--json"])
    assert.equal(answer.status, 0, answer.stderr)
    const document = JSON.parse(answer.stdout) as { changed: boolean; writtenFiles: string[] }
    assert.equal(document.changed, true)
    assert.ok(document.writtenFiles.includes(registryPath), "the entry of the tool is written again")

    const after = JSON.parse(readFileSync(registryPath, "utf8")) as {
      tools: Record<
        string,
        {
          mcpServer?: {
            command?: string
            args?: string[]
            onlyWhenAbsent?: string[]
            ideOverrides?: Record<string, { alwaysLoad?: boolean }>
          }
        }
      >
    }
    assert.deepEqual(after.tools.rizzstructions?.mcpServer, {
      command: "rizzstructions",
      args: ["mcp"],
      onlyWhenAbsent: ["rattorney"],
      ideOverrides: {
        "claude-code": {
          alwaysLoad: true,
        },
      },
    })

    // The machine is in step now: the next update writes nothing.
    const second = await run(box, ["update", "--json"])
    assert.equal(second.status, 0, second.stderr)
    const again = JSON.parse(second.stdout) as { changed: boolean; message: string }
    assert.equal(again.changed, false)
    assert.equal(again.message, "nothing changed")
  } finally {
    box.cleanup()
  }
})

test("update refuses a machine that carries no installation and names the way out", async () => {
  const box = sandbox()
  try {
    const answer = await run(box, ["update", "--json"])

    assert.equal(answer.status, 1)
    const document = JSON.parse(answer.stdout) as { ok: boolean; message: string; wayOut: string }
    assert.equal(document.ok, false)
    assert.match(document.message, /not installed/)
    assert.match(document.wayOut, /^rizzstructions init --yes/)
    assert.ok(answer.stderr.includes("REFUSED:"))
  } finally {
    box.cleanup()
  }
})

test("update refuses an unknown flag and names it", async () => {
  const box = sandbox()
  try {
    const answer = await run(box, ["update", "--force", "--json"])

    assert.equal(answer.status, 2)
    assert.ok(answer.stderr.includes("REFUSED:"))
    assert.ok(answer.stderr.includes('"--force"'))
  } finally {
    box.cleanup()
  }
})

test("init, update, and doctor skip IDEs disabled in cmoniq-tools.json even when stale slot files exist", async () => {
  const box = sandbox()
  try {
    mkdirSync(join(box.env.XDG_CONFIG_HOME as string, "opencode", "plugins"), { recursive: true })
    mkdirSync(join(box.home, ".codex", "plugins", "cmoniq"), { recursive: true })
    writeFileSync(join(box.home, ".codex", "installation_id"), "codex-host\n", "utf8")
    const codexSlot = pluginSlotRoot("codex", box.env)
    const staleCodexManifest = join(codexSlot, ".codex-plugin", "marketplace.json")
    mkdirSync(join(codexSlot, ".codex-plugin"), { recursive: true })
    writeFileSync(staleCodexManifest, "// stale codex slot\n", "utf8")

    const toolsPath = box.env.CMONIQ_TOOLS_FILE as string
    mkdirSync(join(box.env.XDG_CONFIG_HOME as string, "cmoniq"), { recursive: true })
    writeFileSync(
      toolsPath,
      JSON.stringify({ version: 1, ides: { codex: { enabled: false } }, tools: {} }, null, 2),
      "utf8",
    )

    const initAnswer = await run(box, ["init", "--yes", "--json"])
    assert.equal(initAnswer.status, 0, initAnswer.stderr)
    const initDoc = JSON.parse(initAnswer.stdout) as { ok: boolean; ides: string[] }
    assert.equal(initDoc.ok, true)
    assert.deepEqual(initDoc.ides, ["opencode"])
    assert.equal(readFileSync(staleCodexManifest, "utf8"), "// stale codex slot\n")

    const updateAnswer = await run(box, ["update", "--json"])
    assert.equal(updateAnswer.status, 0, updateAnswer.stderr)
    const updateDoc = JSON.parse(updateAnswer.stdout) as { ok: boolean; ides: string[]; writtenFiles: string[] }
    assert.equal(updateDoc.ok, true)
    assert.deepEqual(updateDoc.ides, ["opencode"])
    assert.equal(readFileSync(staleCodexManifest, "utf8"), "// stale codex slot\n")

    const doctorAnswer = await run(box, ["doctor", "--json"])
    const doctorDoc = JSON.parse(doctorAnswer.stdout) as {
      checks: Array<{ name: string; ok: boolean }>
    }
    assert.equal(
      doctorDoc.checks.some((check) => check.name === "ide-slots:codex"),
      false,
      "doctor must not fail on disabled codex slot",
    )
    const opencodeCheck = doctorDoc.checks.find((check) => check.name === "ide-slots:opencode")
    assert.equal(opencodeCheck?.ok, true)
  } finally {
    box.cleanup()
  }
})
