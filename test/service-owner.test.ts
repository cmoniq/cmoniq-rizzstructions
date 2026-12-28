/**
 * The service of rizzstructions starts through the owner that the tools registry names — SRQ-RZL-014 to SRQ-RZL-016.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { test, type TestContext } from "node:test"
import { fileURLToPath } from "node:url"
import { runDoctor } from "../src/lifecycle/doctor.js"
import { runInit } from "../src/lifecycle/init.js"
import { serviceStartLockPath } from "../src/service/address.js"
import { startServiceOnDemand } from "../src/service/client.js"
import { readCmoniqToolEntry, upsertCmoniqToolEntry } from "../src/service/cmoniq-tools.js"

const UNIT_SCRIPT = fileURLToPath(new URL("../../scripts/install_systemd_unit.sh", import.meta.url))
const UNIT_OWNER = { kind: "systemd-user", unit: "rizz.service" } as const
const PAGE_OWNER = { kind: "systemd-user", unit: "rizzstructions-ui.service" } as const
const SERVICE_URL = "http://127.0.0.1:9"

/** A machine whose `systemctl` writes down what it was asked and then runs `systemctlBody`. */
function prepareMachine(t: TestContext, systemctlBody: string) {
  const home = mkdtempSync(join(tmpdir(), "rizz-owner-"))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bin = join(home, "bin")
  const calls = join(home, "calls.log")
  mkdirSync(bin)
  mkdirSync(join(home, "state"))
  for (const [name, body] of [["systemctl", systemctlBody], ["node", "exit 1"]] as const) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >>"${calls}"\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    CMONIQ_TOOLS_FILE: join(home, "cmoniq-tools.json"),
    RIZZSTRUCTIONS_STATE_DIR: join(home, "state"),
    PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
  }
  upsertCmoniqToolEntry("rizzstructions", { package: "p", enabled: true, serviceOwner: UNIT_OWNER }, env)
  return { home, env, readCalls: () => readFileSync(calls, "utf8") }
}

test("TST-RZL-015: a missing service starts through its unit, also when systemctl ends before the service answers", async (t) => {
  const address = JSON.stringify({ url: SERVICE_URL, pid: process.pid, startedAt: "" })
  const { env, readCalls } = prepareMachine(t, `(sleep 0.3; echo '${address}' >"$RIZZSTRUCTIONS_STATE_DIR/service.json") >/dev/null 2>&1 &`)
  assert.equal(await startServiceOnDemand(env), SERVICE_URL)
  assert.equal(readCalls(), "systemctl --user start rizz.service\n")
})

test("TST-RZL-015: a unit that refuses the start is reported at once, and no second process is started", async (t) => {
  const { env, readCalls } = prepareMachine(t, "exit 5")
  const startedAt = Date.now()
  assert.equal(await startServiceOnDemand(env), undefined)
  assert.ok(Date.now() - startedAt < 2000)
  assert.equal(readCalls(), "systemctl --user start rizz.service\n")
  assert.equal(existsSync(serviceStartLockPath(env)), false)
  const service = (await runDoctor({ env })).checks.find((check) => check.name === "service")
  assert.equal(service?.remediation, "systemctl --user start rizz.service")
})

test("TST-RZL-014: init records rizzstructions as the owner and keeps a recorded unit", (t) => {
  const { env } = prepareMachine(t, "exit 0")
  const init = () => assert.ok(runInit({ yes: true, env, ide: { mode: "none", ides: [] } }).ok)
  init()
  assert.deepEqual(readCmoniqToolEntry("rizzstructions", env)?.serviceOwner, UNIT_OWNER)
  rmSync(env["CMONIQ_TOOLS_FILE"] ?? "")
  init()
  assert.deepEqual(readCmoniqToolEntry("rizzstructions", env)?.serviceOwner, { kind: "tool" })
})

test("TST-RZL-016: the unit of the Studio page owns the page and not the service", (t) => {
  const { env } = prepareMachine(t, "exit 0")
  const installed = spawnSync("bash", [UNIT_SCRIPT, "--no-start", "--node", process.execPath], { env, encoding: "utf8" })
  assert.equal(installed.status, 0, installed.stderr)
  assert.deepEqual(readCmoniqToolEntry("rizzstructions", env)?.serviceOwner, UNIT_OWNER)
  assert.deepEqual(readCmoniqToolEntry("rizzstructions", env)?.uiServiceOwner, PAGE_OWNER)
  assert.ok(runInit({ yes: true, env, ide: { mode: "none", ides: [] } }).ok)
  assert.deepEqual(readCmoniqToolEntry("rizzstructions", env)?.uiServiceOwner, PAGE_OWNER, "a repeated init keeps the unit of the page")
})
