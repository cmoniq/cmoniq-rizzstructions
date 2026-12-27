import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { codexRegistrationCommands, installIdePlugin } from "@cmoniq/cmoniq-ide-adapter"
import { runDoctor } from "../src/lifecycle/doctor.js"
import { runInit } from "../src/lifecycle/init.js"
import { readCmoniqToolsRegistry } from "../src/service/cmoniq-tools.js"

/** The doctor calls a slot healthy only when the IDE runs the plugin, not when its files exist. */
test("the doctor fails a Codex slot that is written but not registered, and names what is left", async () => {
  const home = mkdtempSync(join(tmpdir(), "doctor-ide-slots-"))
  try {
    const env = { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_STATE_HOME: join(home, ".state") }
    mkdirSync(join(home, ".codex"))
    writeFileSync(join(home, ".codex", "installation_id"), "")
    const slotCheck = async () => (await runDoctor({ env })).checks.find((check) => check.name === "ide-slots:codex")

    assert.match((await slotCheck())?.remediation ?? "", /rizzstructions init --yes --ide codex/)

    installIdePlugin({ env, ides: ["codex"], registerWithIde: false })
    const written = await slotCheck()
    assert.equal(written?.ok, false)
    assert.match(written?.detail ?? "", /codex does not run this version of the plugin yet/)
    for (const command of codexRegistrationCommands(env)) assert.ok(written?.remediation?.includes(command.join(" ")))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("doctor honors single-IDE init scoping and registry IDE toggles on multi-IDE machines", async () => {
  const home = mkdtempSync(join(tmpdir(), "doctor-ide-scope-"))
  try {
    const config = join(home, ".config")
    const env: NodeJS.ProcessEnv = {
      HOME: home,
      XDG_CONFIG_HOME: config,
      XDG_STATE_HOME: join(home, ".local", "state"),
      CMONIQ_TOOLS_FILE: join(config, "cmoniq", "cmoniq-tools.json"),
    }
    mkdirSync(join(home, ".claude"), { recursive: true })
    mkdirSync(join(config, "opencode"), { recursive: true })
    writeFileSync(join(home, ".claude", "settings.json"), "{}\n")
    writeFileSync(join(config, "opencode", "opencode.json"), "{}\n")

    // Single-IDE init scopes doctor to opencode only; unselected claude-code does not fail.
    const initOpencode = runInit({ yes: true, ide: { mode: "list", ides: ["opencode"] }, env })
    assert.equal(initOpencode.ok, true)
    const afterOpencode = (await runDoctor({ env })).checks.filter((c) => c.name.startsWith("ide-slots"))
    assert.deepEqual(
      afterOpencode.map((c) => ({ name: c.name, ok: c.ok })),
      [{ name: "ide-slots:opencode", ok: true }],
    )

    // Adding claude-code via a second --ide init preserves opencode and checks both slots.
    const initClaude = runInit({ yes: true, ide: { mode: "list", ides: ["claude-code"] }, env })
    assert.equal(initClaude.ok, true)
    const afterBoth = (await runDoctor({ env })).checks.filter((c) => c.name.startsWith("ide-slots"))
    assert.deepEqual(
      afterBoth.map((c) => ({ name: c.name, ok: c.ok })).sort((a, b) => a.name.localeCompare(b.name)),
      [
        { name: "ide-slots:claude-code", ok: true },
        { name: "ide-slots:opencode", ok: true },
      ],
    )

    // Top-level registry IDE disable skips that IDE in doctor.
    const reg = readCmoniqToolsRegistry(env)
    writeFileSync(
      env.CMONIQ_TOOLS_FILE as string,
      `${JSON.stringify({ ...reg, ides: { "claude-code": { enabled: false } } }, null, 2)}\n`,
    )
    const afterDisable = (await runDoctor({ env })).checks.filter((c) => c.name.startsWith("ide-slots"))
    assert.deepEqual(
      afterDisable.map((c) => ({ name: c.name, ok: c.ok })),
      [{ name: "ide-slots:opencode", ok: true }],
    )

    // Dry-run init with --ide none keeps --ide none in the suggested wayOut command.
    const dryRunNone = runInit({ yes: false, ide: { mode: "none", ides: [] }, env })
    assert.equal(dryRunNone.ok, false)
    assert.match(dryRunNone.wayOut, /--ide none\b/)

    // Explicit --ide none passes ide-slots cleanly even when IDE folders exist on disk.
    const initNone = runInit({ yes: true, ide: { mode: "none", ides: [] }, env })
    assert.equal(initNone.ok, true)
    const afterNone = (await runDoctor({ env })).checks.filter((c) => c.name.startsWith("ide-slots"))
    assert.deepEqual(
      afterNone.map((c) => ({ name: c.name, ok: c.ok })),
      [{ name: "ide-slots", ok: true }],
    )
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
