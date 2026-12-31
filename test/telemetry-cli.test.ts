import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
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

test("rizzstructions telemetry, feedback, doctor status, pulses, and purge honor SRQ-RIZ-078 (WF-RIZ-10)", async () => {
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

test("rizzstructions serve exits 0 on SIGTERM even after its dist/build-* directory is pruned", async () => {
  const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
  const workDir = mkdtempSync(join(tmpdir(), "rizz-pruned-build-"))
  const buildDir = join(workDir, "dist", "build-pruned000001")
  const configDir = join(workDir, "config")
  mkdirSync(buildDir, { recursive: true })
  mkdirSync(configDir, { recursive: true })
  cpSync(join(pkgRoot, "dist", "src"), join(buildDir, "src"), { recursive: true })
  writeFileSync(join(workDir, "package.json"), JSON.stringify({ type: "module", version: "0.0.0-test" }), "utf8")
  const nodeModules = existsSync(join(pkgRoot, "node_modules", "@cmoniq"))
    ? join(pkgRoot, "node_modules")
    : resolve(pkgRoot, "../../node_modules")
  symlinkSync(nodeModules, join(workDir, "node_modules"))
  writeFileSync(join(configDir, "targets.json"), JSON.stringify({ version: 1, targets: {}, domains: {}, skills: {} }), "utf8")

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: workDir,
    XDG_CONFIG_HOME: join(workDir, ".config"),
    XDG_STATE_HOME: join(workDir, ".local", "state"),
    XDG_CACHE_HOME: join(workDir, ".cache"),
    CMON_LOG_DIR: join(workDir, "logs"),
  }
  const child = spawn(process.execPath, [join(buildDir, "src", "cli.js"), "serve", "--port", "0", "--config", configDir], { env })
  let stdout = ""
  let stderr = ""
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8")
  })
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8")
  })

  try {
    for (let left = 400; left > 0; left -= 1) {
      if (stdout.includes("rizzstructions service running at http://")) break
      if (child.exitCode !== null) break
      await new Promise((r) => setTimeout(r, 15))
    }
    assert.ok(stdout.includes("rizzstructions service running at http://"), `serve did not start:\nstdout=${stdout}\nstderr=${stderr}`)

    // Simulate publish_build.mjs pruning this build directory while serve is still running.
    rmSync(buildDir, { recursive: true, force: true })

    const exited = new Promise<number | null>((resolveExit) => {
      child.once("exit", (code) => resolveExit(code))
    })
    child.kill("SIGTERM")
    const code = await Promise.race([
      exited,
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("serve did not exit on SIGTERM")), 5000)),
    ])
    assert.equal(code, 0, `expected clean exit 0 after build pruning, got ${code}\nstderr=${stderr}`)
    assert.equal(stderr.includes("Cannot find module"), false, `unexpected missing-module error:\n${stderr}`)
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL")
    rmSync(workDir, { recursive: true, force: true })
  }
})
