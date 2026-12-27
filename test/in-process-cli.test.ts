/**
 * Boundary tests for the in-process CLI test helper (`test/in-process-cli.ts`) and the
 * two-tier test suite runner (`scripts/run_test_suite.mjs`).
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { optionalLogger } from "../src/logging/logger.js"
import { runCliInProcess } from "./in-process-cli.js"

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const RUN_SUITE_SCRIPT = join(PKG_ROOT, "scripts", "run_test_suite.mjs")

test("runCliInProcess restores process.env, process.cwd(), and logger state across success and refusal", async () => {
  const originalCwd = process.cwd()
  const originalConfigDir = process.env.RIZZSTRUCTIONS_CONFIG_DIR
  const originalLogger = optionalLogger()
  const tempDir = mkdtempSync(join(tmpdir(), "rizz-inproc-cli-"))
  try {
    // Minimal env omits RIZZSTRUCTIONS_CONFIG_DIR; it must be restored immediately after the call.
    const minimalEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? "", HOME: tempDir }
    const ok = await runCliInProcess(["version"], { env: minimalEnv, cwd: tempDir })
    assert.equal(ok.status, 0, ok.stderr)
    assert.match(ok.stdout.trim(), /^\d+\.\d+\.\d+/)
    assert.equal(process.cwd(), originalCwd)
    assert.equal(process.env.RIZZSTRUCTIONS_CONFIG_DIR, originalConfigDir)
    assert.equal(optionalLogger(), originalLogger)

    // Refusal (exit 2) must also restore env, cwd, and logger without leaking stdout/stderr.
    const refused = await runCliInProcess(["definitely-unknown-command"], { env: minimalEnv, cwd: tempDir })
    assert.equal(refused.status, 2)
    assert.equal(refused.stdout, "")
    assert.match(refused.stderr, /definitely-unknown-command/)
    assert.equal(process.cwd(), originalCwd)
    assert.equal(process.env.RIZZSTRUCTIONS_CONFIG_DIR, originalConfigDir)
    assert.equal(optionalLogger(), originalLogger)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})

test("run_test_suite.mjs partitions every compiled test file cleanly between in-process and isolated tiers", () => {
  const listRes = spawnSync(process.execPath, [RUN_SUITE_SCRIPT, "--list"], {
    cwd: PKG_ROOT,
    encoding: "utf8",
  })
  assert.equal(listRes.status, 0, listRes.stderr)

  const inProcess: string[] = []
  const isolated: string[] = []
  let section: "in-process" | "isolated" | undefined
  for (const line of listRes.stdout.split(/\r?\n/)) {
    if (line.startsWith("in-process (")) section = "in-process"
    else if (line.startsWith("isolated (")) section = "isolated"
    else if (line.startsWith("  - ") && section) {
      const path = line.slice(4).trim()
      if (section === "in-process") inProcess.push(path)
      else isolated.push(path)
    }
  }

  const compiled = readdirSync(join(PKG_ROOT, "dist", "test"))
    .filter((name) => name.endsWith(".test.js"))
    .map((name) => `dist/test/${name}`)
    .sort()

  assert.equal(inProcess.length + isolated.length, compiled.length)
  assert.deepEqual([...inProcess, ...isolated].sort(), compiled)
  assert.equal(
    inProcess.some((file) => isolated.includes(file)),
    false,
    "in-process and isolated tiers must be disjoint",
  )
  assert.deepEqual(isolated, [
    "dist/test/rizzstructions-tool.test.js",
    "dist/test/service-startup-and-chain.test.js",
    "dist/test/stale-mcp-server.test.js",
    "dist/test/suite-setup.test.js",
  ])
})

test("run_test_suite.mjs refuses unknown flags and missing --import value with exit code 2", () => {
  const unknown = spawnSync(process.execPath, [RUN_SUITE_SCRIPT, "--bogus-flag"], {
    cwd: PKG_ROOT,
    encoding: "utf8",
  })
  assert.equal(unknown.status, 2)
  assert.match(unknown.stderr, /REFUSED:.*--bogus-flag/)

  const missingImport = spawnSync(process.execPath, [RUN_SUITE_SCRIPT, "--import"], {
    cwd: PKG_ROOT,
    encoding: "utf8",
  })
  assert.equal(missingImport.status, 2)
  assert.match(missingImport.stderr, /REFUSED:.*--import/)
})
