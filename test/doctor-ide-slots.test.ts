import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { codexRegistrationCommands, installIdePlugin } from "@cmoniq/cmoniq-ide-adapter"
import { runDoctor } from "../src/lifecycle/doctor.js"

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
