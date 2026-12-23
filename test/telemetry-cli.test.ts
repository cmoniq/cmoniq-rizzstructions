import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  cmoniqToolsPath,
  readCmoniqToolsRegistry,
  readUsageState,
  resolveTelemetryConfig,
  telemetryUsageStatePath,
  type TelemetryFetch,
} from "@cmoniq/cmoniq-config"
import { runDoctor } from "../src/lifecycle/doctor.js"
import { runInit } from "../src/lifecycle/init.js"
import {
  maybeDispatchRizzstructionsDailyPulse,
  maybeDispatchRizzstructionsUninstallPulse,
  recordRizzstructionsUsage,
  runRizzstructionsFeedbackCommand,
  runRizzstructionsTelemetryCommand,
} from "../src/lifecycle/telemetry.js"
import { runUninstall } from "../src/lifecycle/uninstall.js"

function captureStdout(fn: () => number | Promise<number>): Promise<{ code: number; stdout: string }> {
  let stdout = ""
  const orig = process.stdout.write.bind(process.stdout)
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")
    return true
  }) as typeof process.stdout.write
  return Promise.resolve()
    .then(fn)
    .then((code) => ({ code, stdout }))
    .finally(() => {
      process.stdout.write = orig
    })
}

test("rizzstructions telemetry, feedback, doctor status, pulses, and purge honor SRQ-RIZ-078", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-telemetry-"))
  const env: NodeJS.ProcessEnv = {
    HOME: dir,
    XDG_CONFIG_HOME: join(dir, ".config"),
    XDG_STATE_HOME: join(dir, ".local", "state"),
    XDG_CACHE_HOME: join(dir, ".cache"),
  }
  try {
    const init = runInit({ yes: true, ide: { mode: "none", ides: [] }, env })
    assert.equal(init.ok, true)

    const docBefore = await runDoctor({ env })
    assert.deepEqual(docBefore.telemetry, { dailyPulse: false, checkIns: true })

    let hits = 0
    const fetchImpl: TelemetryFetch = async () => {
      hits += 1
      return new Response(JSON.stringify({ ok: true, recorded: true }), { status: 201 })
    }
    assert.equal((await maybeDispatchRizzstructionsDailyPulse({ env, fetchImpl })).sent, false)
    assert.equal((await maybeDispatchRizzstructionsUninstallPulse({ env, fetchImpl })).sent, false)
    assert.equal(hits, 0)

    const preview = await captureStdout(() => runRizzstructionsTelemetryCommand(["preview", "--json"], { env }))
    assert.equal(preview.code, 0)
    const payload = JSON.parse(preview.stdout)
    assert.equal(payload.event, "daily_pulse")
    assert.ok(payload.tools.rizzstructions)

    const enabled = await captureStdout(() => runRizzstructionsTelemetryCommand(["enable", "--json"], { env }))
    assert.equal(enabled.code, 0)
    assert.equal((await runDoctor({ env })).telemetry.dailyPulse, true)

    const daily = await maybeDispatchRizzstructionsDailyPulse({ env, now: "2026-12-23T12:00:00Z", fetchImpl })
    assert.equal(daily.sent, true)
    assert.equal(hits, 1)

    recordRizzstructionsUsage({ env, now: "2026-12-23T12:00:00Z", runs: 2, errors: 1 })
    assert.equal(readUsageState(telemetryUsageStatePath(env)).days["2026-12-23"]?.runs, 2)

    const email = ["dev", "example.com"].join("@")
    const sampleValue = ["sk", "9876543210abcdefghijklmnop"].join("-")
    const dry = await captureStdout(() =>
      runRizzstructionsFeedbackCommand(
        ["--origin", "agent_assisted", "--category", "cli_error", "--summary", `Hit ${email} ${sampleValue}`, "--json"],
        { env, fetchImpl },
      ),
    )
    assert.equal(dry.code, 0)
    assert.equal(hits, 1)
    const dryDoc = JSON.parse(dry.stdout)
    assert.equal(dryDoc.dryRun, true)
    assert.equal(dryDoc.payload.summary.includes(email), false)

    const sent = await captureStdout(() =>
      runRizzstructionsFeedbackCommand(["--rating", "5", "--category", "praise", "--summary", "Clean", "--send", "--json"], { env, fetchImpl }),
    )
    assert.equal(sent.code, 0)
    assert.equal(hits, 2)

    const uninst = await maybeDispatchRizzstructionsUninstallPulse({ env, now: "2026-12-23T15:00:00Z", fetchImpl })
    assert.equal(uninst.sent, true)
    assert.equal(hits, 3)

    runUninstall({ env, purge: true })
    assert.equal(resolveTelemetryConfig(readCmoniqToolsRegistry(cmoniqToolsPath(env))).installId, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
