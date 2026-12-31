import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { serviceStartLockPath } from "../src/service/address.js"
import { resolveCurrentCliPath, startServiceOnDemand } from "../src/service/client.js"

test("resolveCurrentCliPath follows dist/current even when the caller loaded an older or pruned build", () => {
  const root = mkdtempSync(join(tmpdir(), "rizz-cli-path-"))
  try {
    const dist = join(root, "dist")
    const oldClient = join(dist, "build-aaaaaaaaaaaa", "src", "service", "client.js")
    const newCli = join(dist, "build-bbbbbbbbbbbb", "src", "cli.js")
    mkdirSync(join(dist, "build-bbbbbbbbbbbb", "src"), { recursive: true })
    writeFileSync(newCli, "// new build\n")
    writeFileSync(join(dist, "current"), "bbbbbbbbbbbb\n")

    assert.equal(resolveCurrentCliPath(pathToFileURL(oldClient).href), newCli)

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
