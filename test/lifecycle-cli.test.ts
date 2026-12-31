import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { pluginSlotRoot } from "@cmoniq/cmoniq-ide-adapter"
import { runCliInProcess, type CliRunResult } from "./in-process-cli.js"

/**
 * The lifecycle commands of the command line.
 *
 * Every command answers with a result on the standard output and keeps its notes on the error
 * output. With `--json` the result is a JSON document an agent can read.
 */

interface Sandbox {
  readonly home: string
  readonly env: NodeJS.ProcessEnv
  readonly cleanup: () => void
}

/** A machine of its own for the command: the home, the configuration and the tools registry. */
function sandbox(): Sandbox {
  const home = mkdtempSync(join(tmpdir(), "rizz-lifecycle-"))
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

test("packs prints the catalogue of the starter packs as a JSON document on stdout (WF-RIZ-10)", async () => {
  const box = sandbox()
  try {
    const answer = await run(box, ["packs", "--json"])

    assert.equal(answer.status, 0)
    const document = JSON.parse(answer.stdout) as { command: string; packs: { id: string }[] }
    assert.equal(document.command, "packs")
    assert.ok(document.packs.length > 0)
    assert.ok(document.packs.some((pack) => pack.id === "breath-and-align"))
    // The notes of the run stay on the error output.
    assert.ok(answer.stderr.includes("breath-and-align"))
    assert.doesNotMatch(answer.stdout, /breath-and-align \(reminder\)/)
  } finally {
    box.cleanup()
  }
})

test("init refuses without --yes and names the command that installs it", async () => {
  const box = sandbox()
  try {
    const answer = await run(box, ["init", "--json"])

    assert.equal(answer.status, 1)
    const document = JSON.parse(answer.stdout) as { ok: boolean; wayOut: string }
    assert.equal(document.ok, false)
    assert.match(document.wayOut, /^rizzstructions init --yes/)
    assert.ok(answer.stderr.includes("REFUSED:"))
    // Nothing was written.
    assert.equal(existsSync(join(box.env.XDG_CONFIG_HOME as string, "rizzstructions")), false)
  } finally {
    box.cleanup()
  }
})

test("init writes the playbook, registers the tool and installs the plugin slot of the IDE", async () => {
  const box = sandbox()
  try {
    const opencodeConfig = join(box.env.XDG_CONFIG_HOME as string, "opencode")
    mkdirSync(opencodeConfig, { recursive: true })
    const opencodeSettings = join(opencodeConfig, "opencode.json")
    const opencodeExtraFile = join(opencodeConfig, "user-notes.txt")
    const claudeSettings = join(box.home, ".claude", "settings.json")
    const claudeExtraSkill = join(box.home, ".claude", "skills", "user-custom", "SKILL.md")
    mkdirSync(join(box.home, ".claude", "skills", "user-custom"), { recursive: true })
    const opencodeSettingsContent = `${JSON.stringify({ model: "a-model" }, null, 2)}\n`
    const opencodeExtraContent = "user-authored file outside the plugin slot\n"
    const claudeSettingsContent = `${JSON.stringify({ theme: "dark" }, null, 2)}\n`
    const claudeExtraContent = "---\nname: user-custom\n---\nKeep untouched.\n"
    writeFileSync(opencodeSettings, opencodeSettingsContent, "utf8")
    writeFileSync(opencodeExtraFile, opencodeExtraContent, "utf8")
    writeFileSync(claudeSettings, claudeSettingsContent, "utf8")
    writeFileSync(claudeExtraSkill, claudeExtraContent, "utf8")

    // Pre-existing sibling Cmoniq tool entry in cmoniq-tools.json must stay unchanged.
    const toolsPath = box.env.CMONIQ_TOOLS_FILE as string
    mkdirSync(join(box.env.XDG_CONFIG_HOME as string, "cmoniq"), { recursive: true })
    const siblingEntry = { enabled: true, package: "@cmoniq/cmoniq-rattorney", marker: "preserve-sibling" }
    writeFileSync(toolsPath, `${JSON.stringify({ version: 1, tools: { rattorney: siblingEntry } }, null, 2)}\n`, "utf8")

    const answer = await run(box, ["init", "--yes", "--ide", "opencode", "--json"])

    assert.equal(answer.status, 0)
    // Pure JSON on stdout, run notes only on stderr (SRQ-RIZ-069).
    assert.ok(answer.stdout.trim().startsWith("{"), "init --json must emit JSON only on stdout")
    assert.ok(answer.stderr.length > 0, "init --json must keep run notes on stderr")
    const document = JSON.parse(answer.stdout) as {
      ok: boolean
      playbookDir: string
      toolsPath: string
      ides: string[]
    }
    assert.equal(document.ok, true)
    assert.deepEqual(document.ides, ["opencode"])

    // The playbook of the starter is there.
    assert.ok(existsSync(join(document.playbookDir, "targets.json")))

    // The tool is registered in the registry of the tools of the machine, and sibling entries stay untouched.
    const registry = JSON.parse(readFileSync(document.toolsPath, "utf8")) as {
      tools: Record<
        string,
        {
          playbook?: string
          enabled?: boolean
          package?: string
          marker?: string
          mcpServer?: {
            command?: string
            args?: string[]
            onlyWhenAbsent?: string[]
            ideOverrides?: Record<string, { alwaysLoad?: boolean }>
          }
          ideHooks?: { id?: string; entry?: string; create?: string }[]
        }
      >
    }
    assert.deepEqual(registry.tools.rattorney, siblingEntry, "init must not modify sibling Cmoniq tool entries")
    assert.equal(registry.tools.rizzstructions?.playbook, document.playbookDir)
    assert.deepEqual(registry.tools.rizzstructions?.mcpServer, {
      command: "rizzstructions",
      args: ["mcp"],
      onlyWhenAbsent: ["rattorney"],
      ideOverrides: {
        "claude-code": {
          alwaysLoad: true,
        },
      },
    })
    assert.ok(registry.tools.rizzstructions?.ideHooks?.[0]?.entry)

    // Both tools of rizzstructions answer the events of a session: the registry names them
    // both, next to each other, so that the interface of the agentic IDEs loads them both.
    const hooks = registry.tools.rizzstructions?.ideHooks ?? []
    assert.deepEqual(
      hooks.map((hook) => hook.create),
      ["createRizzstructionsTool", "createProjectHandbooksTool"],
    )
    assert.deepEqual(
      hooks.map((hook) => hook.id),
      ["rizzstructions", "project-handbooks"],
    )
    // Both come from the same module: the build of rizzstructions itself.
    assert.equal(hooks[0]?.entry, hooks[1]?.entry)

    // The plugin slot of OpenCode is installed, where ide-adapter says it lives.
    const slot = pluginSlotRoot("opencode", box.env)
    assert.ok(existsSync(slot), "the plugin slot of OpenCode is missing")
    assert.match(readFileSync(slot, "utf8"), /loadRegisteredIdeTools/)

    // IDE settings and unrelated non-slot IDE files are byte-for-byte identical before and after init.
    assert.equal(readFileSync(opencodeSettings, "utf8"), opencodeSettingsContent)
    assert.equal(readFileSync(opencodeExtraFile, "utf8"), opencodeExtraContent)
    assert.equal(readFileSync(claudeSettings, "utf8"), claudeSettingsContent)
    assert.equal(readFileSync(claudeExtraSkill, "utf8"), claudeExtraContent)

    // rizzstructions registered its own rizzdeck and delivered its own rizzplay into the store.
    const selfEntry = registry.tools.rizzstructions as {
      rizzdeck?: string
      pushFunction?: { entry?: string; push?: string }
    }
    assert.ok(selfEntry.rizzdeck?.endsWith("rizzdeck"), "rizzstructions must record its own rizzdeck")
    assert.equal(selfEntry.pushFunction?.push, "pushRizzstructionsRizzplay")
    const selfRizzplay = join(document.playbookDir, ".generated", "rizzplays", "rizzstructions.json")
    assert.ok(existsSync(selfRizzplay), "init must deliver rizzstructions' own rizzplay")

    // Uninstall removes rizzstructions' own rizzplay cleanly alongside its registry entry.
    const uninstalled = await run(box, ["uninstall", "--json"])
    assert.equal(uninstalled.status, 0, uninstalled.stderr)
    assert.equal(existsSync(selfRizzplay), false, "uninstall must remove rizzstructions' own rizzplay")
  } finally {
    box.cleanup()
  }
})

test("init keeps an existing targets.json unless --force is given", async () => {
  const box = sandbox()
  try {
    const playbookDir = join(box.home, "playbook")
    mkdirSync(playbookDir, { recursive: true })
    const targetsPath = join(playbookDir, "targets.json")
    writeFileSync(targetsPath, `${JSON.stringify({ general: { reminders: [] } }, null, 2)}\n`, "utf8")

    const kept = await run(box, ["init", "--yes", "--dir", playbookDir, "--ide", "none", "--json"])
    assert.equal(kept.status, 0)
    assert.equal((JSON.parse(kept.stdout) as { targetsPreserved: boolean }).targetsPreserved, true)
    assert.match(readFileSync(targetsPath, "utf8"), /"reminders": \[\]/)

    const replaced = await run(box, ["init", "--yes", "--dir", playbookDir, "--ide", "none", "--force", "--json"])
    assert.equal(replaced.status, 0)
    assert.equal((JSON.parse(replaced.stdout) as { targetsPreserved: boolean }).targetsPreserved, false)
    assert.match(readFileSync(targetsPath, "utf8"), /breath-and-align/)
  } finally {
    box.cleanup()
  }
})

test("init makes the playbook ignore the generated files of the store", async () => {
  const box = sandbox()
  try {
    // The playbook of the machine lies in a git work tree: the store of the rizzplays is
    // written into it, and the work of the developer must stay clean of it.
    writeFileSync(join(box.env.XDG_CONFIG_HOME as string, ".git"), "gitdir: /nowhere\n", "utf8")

    const answer = await run(box, ["init", "--yes", "--ide", "none", "--json"])

    assert.equal(answer.status, 0, answer.stderr)
    const document = JSON.parse(answer.stdout) as { ok: boolean; playbookDir: string; ignored: boolean }
    assert.equal(document.ok, true)
    assert.equal(document.ignored, true, "the playbook ignores the generated files")
    const ignore = readFileSync(join(document.playbookDir, ".gitignore"), "utf8")
    assert.match(ignore, /^\.generated\/$/m)
  } finally {
    box.cleanup()
  }
})

test("doctor reports every check of the installation with the way out of a missing one", async () => {
  const box = sandbox()
  try {
    const answer = await run(box, ["doctor", "--json"])

    assert.equal(answer.status, 1)
    const document = JSON.parse(answer.stdout) as {
      ok: boolean
      checks: { name: string; ok: boolean; detail: string; remediation?: string }[]
    }
    assert.equal(document.ok, false)
    const names = document.checks.map((check) => check.name)
    assert.ok(names.includes("playbook"))
    assert.ok(names.includes("tools-registry"))
    assert.ok(names.includes("service"))
    const playbook = document.checks.find((check) => check.name === "playbook")
    assert.equal(playbook?.ok, false)
    assert.match(playbook?.remediation ?? "", /rizzstructions init --yes/)
  } finally {
    box.cleanup()
  }
})

test("doctor names a gap of the playbook and never advises to replace the playbook for it", async () => {
  const box = sandbox()
  try {
    const init = await run(box, ["init", "--yes", "--ide", "none", "--json"])
    const { playbookDir } = JSON.parse(init.stdout) as { playbookDir: string }
    const path = join(playbookDir, "targets.json")
    const registry = JSON.parse(readFileSync(path, "utf8")) as { general?: Record<string, unknown> }
    registry.general = { ...registry.general, skills: ["a-skill-without-an-entry"] }
    writeFileSync(path, JSON.stringify(registry), "utf8")

    const answer = await run(box, ["doctor", "--json"])
    const { checks } = JSON.parse(answer.stdout) as { checks: { name: string; ok: boolean; detail: string; remediation?: string }[] }
    const playbook = checks.find((check) => check.name === "playbook")
    assert.equal(playbook?.ok, false)
    assert.match(playbook?.detail ?? "", /a-skill-without-an-entry/)
    assert.match(playbook?.remediation ?? "", /^rizzstructions validate/)
    assert.doesNotMatch(playbook?.remediation ?? "", /--force/)
  } finally {
    box.cleanup()
  }
})

test("doctor prints every check once without duplicating results on stderr", async () => {
  const box = sandbox()
  try {
    assert.equal((await run(box, ["init", "--yes", "--ide", "none"])).status, 0)
    const answer = await run(box, ["doctor"])
    const combined = `${answer.stdout}\n${answer.stderr}`
    for (const name of ["playbook", "tools-registry", "service"]) {
      const matches = combined.match(new RegExp(`\\b${name}:`, "g")) ?? []
      assert.equal(matches.length, 1, `expected "${name}:" once across stdout+stderr, got ${matches.length}:\n${combined}`)
    }
  } finally {
    box.cleanup()
  }
})

test("doctor passes once the playbook and the registration of the tool are there", async () => {
  const box = sandbox()
  try {
    assert.equal((await run(box, ["init", "--yes", "--ide", "none"])).status, 0)

    const answer = await run(box, ["doctor", "--json"])
    const document = JSON.parse(answer.stdout) as {
      checks: { name: string; ok: boolean }[]
    }
    const playbook = document.checks.find((check) => check.name === "playbook")
    const tools = document.checks.find((check) => check.name === "tools-registry")
    assert.equal(playbook?.ok, true)
    assert.equal(tools?.ok, true)
  } finally {
    box.cleanup()
  }
})

test("uninstall takes the entry of the tool out and keeps the other tools", async () => {
  const box = sandbox()
  try {
    assert.equal((await run(box, ["init", "--yes", "--ide", "none"])).status, 0)

    const registryPath = join(box.env.CMONIQ_TOOLS_FILE as string)
    const registry = JSON.parse(readFileSync(registryPath, "utf8")) as {
      tools: Record<string, unknown>
    }
    registry.tools["another-tool"] = { package: "@cmoniq/cmoniq-another" }
    writeFileSync(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8")

    // Both tools of rizzstructions were registered.
    const hooks = (registry.tools.rizzstructions as { ideHooks?: { create?: string }[] }).ideHooks ?? []
    assert.deepEqual(
      hooks.map((hook) => hook.create),
      ["createRizzstructionsTool", "createProjectHandbooksTool"],
    )

    const answer = await run(box, ["uninstall", "--json"])

    assert.equal(answer.status, 0)
    const document = JSON.parse(answer.stdout) as { removed: boolean }
    assert.equal(document.removed, true)
    const after = JSON.parse(readFileSync(registryPath, "utf8")) as {
      tools: Record<string, unknown>
    }
    // The entry of rizzstructions is gone: both of its tools are gone with it.
    assert.equal(after.tools.rizzstructions, undefined)
    assert.deepEqual(after.tools["another-tool"], { package: "@cmoniq/cmoniq-another" })
  } finally {
    box.cleanup()
  }
})

test("uninstall keeps the playbook unless --purge is given", async () => {
  const box = sandbox()
  try {
    const playbookDir = join(box.home, "playbook")
    assert.equal((await run(box, ["init", "--yes", "--dir", playbookDir, "--ide", "none"])).status, 0)
    assert.ok(existsSync(join(playbookDir, "targets.json")))

    const kept = await run(box, ["uninstall", "--config", playbookDir, "--json"])
    assert.equal(kept.status, 0)
    assert.ok(existsSync(join(playbookDir, "targets.json")))

    const removed = await run(box, ["uninstall", "--config", playbookDir, "--purge", "--json"])
    assert.equal(removed.status, 0)
    assert.equal(existsSync(playbookDir), false)
  } finally {
    box.cleanup()
  }
})

test("an IDE that does not exist is refused by its name", async () => {
  const box = sandbox()
  try {
    const answer = await run(box, ["init", "--yes", "--ide", "vscode"])

    assert.equal(answer.status, 1)
    assert.ok(answer.stderr.includes('unknown IDE "vscode"'))
    assert.ok(answer.stderr.includes("opencode, claude-code, antigravity"))
  } finally {
    box.cleanup()
  }
})

test("rizzstructions ide delegates the tools and the MCP commands cleanly", async () => {
  const box = sandbox()
  try {
    assert.equal((await run(box, ["init", "--yes", "--ide", "none"])).status, 0)
    const disable = await run(box, ["ide", "tools", "disable", "--ide", "opencode", "--json"])
    assert.equal(disable.status, 0)
    assert.equal(JSON.parse(disable.stdout).scope, "ide:opencode")
    const status = await run(box, ["ide", "tools", "status", "--json"])
    assert.equal(status.status, 0)
    const doc = JSON.parse(status.stdout) as { ides: Record<string, { enabled: boolean }> }
    assert.equal(doc.ides["opencode"]?.enabled, false)

    // The MCP commands are delegated as well: the MCP server of rizzstructions is declared.
    const mcp = await run(box, ["ide", "mcp", "status", "--json"])
    assert.equal(mcp.status, 0)
    const mcpDoc = JSON.parse(mcp.stdout) as { declared: { name: string }[] }
    assert.ok(
      mcpDoc.declared.some((server) => server.name === "rizzstructions"),
      `the MCP server of rizzstructions is declared: ${mcp.stdout}`,
    )
  } finally {
    box.cleanup()
  }
})

test("rizzstructions ide --help prints the usage of rizzstructions", async () => {
  const box = sandbox()
  try {
    const answer = await run(box, ["ide", "--help"])

    assert.equal(answer.status, 0)
    assert.match(answer.stdout, /rizzstructions ide <mcp\|tools\|settings> <command> \[options\]/)
    assert.doesNotMatch(answer.stdout, /ide-adapter/, "the usage of another tool is not the usage of this one")
  } finally {
    box.cleanup()
  }
})
