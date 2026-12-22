import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { serviceStartLockPath } from "../src/service/address.js"
import {
  chainReport,
  chainReportRevision,
  resetChainReportCacheForTests,
  warmChainReport,
} from "../src/service/chain-report.js"
import { resolveCurrentCliPath, startServiceOnDemand } from "../src/service/client.js"
import { startRizzstructionsService } from "../src/service/server.js"

test("resolveCurrentCliPath follows dist/current even when the caller loaded an older or pruned build", () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-cli-path-"))
  try {
    const dist = join(root, "dist")
    const oldClient = join(dist, "build-aaaaaaaaaaaa", "src", "service", "client.js")
    const newCli = join(dist, "build-bbbbbbbbbbbb", "src", "cli.js")
    mkdirSync(join(dist, "build-bbbbbbbbbbbb", "src"), { recursive: true })
    writeFileSync(newCli, "// new build\n")
    writeFileSync(join(dist, "current"), "bbbbbbbbbbbb\n")

    // Even when build-aaaaaaaaaaaa no longer exists on disk, dist/current wins.
    assert.equal(resolveCurrentCliPath(pathToFileURL(oldClient).href), newCli)

    // Without dist/current, falls back to the caller's own sibling ../cli.js.
    rmSync(join(dist, "current"))
    const plainClient = join(root, "plain", "src", "service", "client.js")
    const plainCli = join(root, "plain", "src", "cli.js")
    assert.equal(resolveCurrentCliPath(pathToFileURL(plainClient).href), plainCli)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("startServiceOnDemand releases service.start.lock promptly when the spawned child exits early", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-early-exit-"))
  const stateDir = join(dir, "state")
  const fakeBinDir = join(dir, "bin")
  mkdirSync(fakeBinDir, { recursive: true })
  const failingNode = join(fakeBinDir, "node")
  writeFileSync(failingNode, "#!/bin/sh\nexit 1\n")
  chmodSync(failingNode, 0o755)
  const env = { ...process.env, PATH: fakeBinDir, RIZZSTRUCTIONS_STATE_DIR: stateDir }

  try {
    const started = Date.now()
    const url = await startServiceOnDemand(env, "/non-node-host/opencode")
    const elapsedMs = Date.now() - started
    assert.equal(url, undefined)
    assert.ok(elapsedMs < 2000, `expected prompt return on dead spawn, took ${elapsedMs}ms`)
    assert.equal(existsSync(serviceStartLockPath(env)), false, "start lock must be released on early exit")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("startServiceOnDemand spawns detached daemon in tmpdir rather than pinning the caller's worktree cwd", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rizz-daemon-cwd-"))
  const stateDir = join(dir, "state")
  const fakeBinDir = join(dir, "bin")
  const fakeWorktree = join(dir, "fake-worktree")
  const cwdFile = join(dir, "recorded-cwd.txt")
  mkdirSync(fakeBinDir, { recursive: true })
  mkdirSync(fakeWorktree, { recursive: true })
  const recordingNode = join(fakeBinDir, "node")
  writeFileSync(recordingNode, `#!/bin/sh\npwd > ${JSON.stringify(cwdFile)}\nexit 1\n`)
  chmodSync(recordingNode, 0o755)
  const env = { ...process.env, PATH: fakeBinDir, RIZZSTRUCTIONS_STATE_DIR: stateDir }
  const prevCwd = process.cwd()
  process.chdir(fakeWorktree)
  try {
    await startServiceOnDemand(env, "/non-node-host/opencode")
    assert.equal(existsSync(cwdFile), true, "fake node interpreter must have run")
    const spawnedCwd = realpathSync(readFileSync(cwdFile, "utf8").trim())
    assert.equal(spawnedCwd, realpathSync(tmpdir()))
    assert.notEqual(spawnedCwd, realpathSync(fakeWorktree))
  } finally {
    process.chdir(prevCwd)
    rmSync(dir, { recursive: true, force: true })
  }
})

test("chainReport loads asynchronously without blocking /healthz or cold /event calls and updates RuleCache once ready", async () => {
  resetChainReportCacheForTests()
  const root = mkdtempSync(join(tmpdir(), "rizz-async-chain-"))
  const configDir = join(root, "config")
  const stateDir = join(root, "state")
  const reqcoonDir = join(root, "08_devOps_projects", "reqcoon", "dist", "src")
  mkdirSync(join(root, ".reqcoon", "projects"), { recursive: true })
  mkdirSync(configDir, { recursive: true })
  mkdirSync(reqcoonDir, { recursive: true })

  // Fake reqcoon CLI that sleeps 450ms before outputting a valid report JSON.
  const fakeReport = JSON.stringify({
    systems: [{ id: "demo", mode: "internal", root: join(root, "demo") }],
    requirements: [],
  })
  writeFileSync(
    join(reqcoonDir, "cli.js"),
    `setTimeout(() => { process.stdout.write(${JSON.stringify(fakeReport)}); }, 450)\n`,
  )
  writeFileSync(
    join(configDir, "targets.json"),
    JSON.stringify({ version: 2, general: { reminders: [], domains: [] }, targets: {} }),
  )

  const env = { ...process.env, RIZZSTRUCTIONS_CONFIG_DIR: configDir, RIZZSTRUCTIONS_STATE_DIR: stateDir }
  const service = await startRizzstructionsService({ configDir, env, announce: false })
  try {
    // Trigger background warm-up and verify the event loop is NOT frozen while fake reqcoon sleeps 450ms.
    warmChainReport(configDir)
    assert.equal(chainReportRevision(configDir), "pending")

    const healthStart = Date.now()
    const health = await fetch(`${service.url}/healthz`)
    const healthMs = Date.now() - healthStart
    assert.equal(health.status, 200)
    assert.ok(healthMs < 250, `/healthz must not block behind reqcoon report (took ${healthMs}ms)`)

    // Cold call returns undefined immediately rather than blocking synchronously.
    const coldStart = Date.now()
    const cold = chainReport(configDir)
    assert.equal(cold, undefined)
    assert.ok(Date.now() - coldStart < 100)

    // Wait for background async load to finish, then verify cached report is populated and revision flips.
    const deadline = Date.now() + 5000
    while (chainReportRevision(configDir) !== "ready" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 30))
    }
    assert.equal(chainReportRevision(configDir), "ready")
    assert.equal(chainReport(configDir), fakeReport)
  } finally {
    await service.close()
    resetChainReportCacheForTests()
    rmSync(root, { recursive: true, force: true })
  }
})
