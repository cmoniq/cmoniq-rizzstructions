#!/usr/bin/env node
/**
 * Two-tier test suite runner for `@cmoniq/cmoniq-rizzstructions`.
 *
 * Splits compiled `dist/test/*.test.js` files into:
 * 1. In-process tier (`--test-isolation=none --test-concurrency=1`): runs ~124 hermetic unit,
 *    service, engine, and in-process CLI test files in a single Node process, eliminating >120
 *    redundant V8/ESM process boots.
 * 2. Process-isolated tier (`--test-isolation=process --test-concurrency=4`): runs only the tiny
 *    explicit set of suites that assert fresh process startup state, mutate process cwd while
 *    spawning detached daemons, or manage long-lived child PIDs.
 *
 * Delegates each tier to `../lib/run_tests.mjs` when running inside the workspace
 * monorepo (preserving workstation `flock` slots, timeouts, and remote test-pool offloading),
 * and falls back directly to `node --test` in standalone package checkouts.
 */

import { spawnSync } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(SCRIPT_DIR, "..")
const DIST_TEST_DIR = join(PKG_ROOT, "dist", "test")
const WORKSPACE_RUN_TESTS = resolve(PKG_ROOT, "..", "lib", "run_tests.mjs")

/**
 * Minimal explicit set of compiled test basenames that require `--test-isolation=process`.
 * Every other `dist/test/*.test.js` runs in the shared in-process tier.
 */
export const PROCESS_ISOLATED_TESTS = new Set([
  // Asserts that a fresh Node process boots without ambient host service env vars.
  "suite-setup.test.js",
  // Calls `process.chdir()`, mutates module-level chain-report cache, and spawns detached daemons.
  "service-startup-and-chain.test.js",
  // Spawns a live background Node process and verifies OS PID liveness + SIGTERM reaping.
  "stale-mcp-server.test.js",
  // Asserts cold-start `optionalLogger() === undefined` daemon precondition and session log archives.
  "rizzstructions-tool.test.js",
])

const ISOLATED_CONCURRENCY = 4

/**
 * Node 24 accepts `--test-isolation=<mode>`, while Node 22 only exposes
 * `--experimental-test-isolation=<mode>` (and rejects `--test-isolation` with exit 9).
 */
let cachedIsolationFlag
function resolveTestIsolationFlag() {
  if (cachedIsolationFlag !== undefined) return cachedIsolationFlag
  for (const candidate of ["--test-isolation", "--experimental-test-isolation"]) {
    // connection: outside — Node
    const probe = spawnSync(process.execPath, [`${candidate}=none`, "-e", ""], { stdio: "ignore" })
    if (!probe.error && probe.status === 0) {
      cachedIsolationFlag = candidate
      return cachedIsolationFlag
    }
  }
  cachedIsolationFlag = null
  return cachedIsolationFlag
}

function parseArgs(argv) {
  const importFlags = []
  let mode = "all"
  let listOnly = false

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--import") {
      if (i + 1 >= argv.length) {
        console.error("REFUSED: --import requires a module specifier.")
        process.exit(2)
      }
      importFlags.push("--import", argv[++i])
      continue
    }
    if (arg.startsWith("--import=")) {
      importFlags.push(arg)
      continue
    }
    if (arg === "--in-process-only") {
      mode = "in-process"
      continue
    }
    if (arg === "--isolated-only") {
      mode = "isolated"
      continue
    }
    if (arg === "--list") {
      listOnly = true
      continue
    }
    console.error(`REFUSED: unknown argument "${arg}".`)
    process.exit(2)
  }

  return { importFlags, mode, listOnly }
}

function collectTestFiles() {
  if (!existsSync(DIST_TEST_DIR)) {
    console.error(`REFUSED: compiled tests directory not found at ${DIST_TEST_DIR}. Run \`npm run build\` first.`)
    process.exit(1)
  }

  const all = readdirSync(DIST_TEST_DIR)
    .filter((name) => name.endsWith(".test.js"))
    .sort()

  const present = new Set(all)
  const missingIsolated = [...PROCESS_ISOLATED_TESTS].filter((name) => !present.has(name))
  if (missingIsolated.length > 0) {
    console.error(
      `REFUSED: PROCESS_ISOLATED_TESTS names missing compiled test file(s): ${missingIsolated.join(", ")}`,
    )
    process.exit(1)
  }

  const inProcess = []
  const isolated = []
  for (const name of all) {
    const rel = `dist/test/${name}`
    if (PROCESS_ISOLATED_TESTS.has(name)) isolated.push(rel)
    else inProcess.push(rel)
  }
  return { inProcess, isolated }
}

function runTier(label, nodeTestFlags, importFlags, files) {
  if (files.length === 0) return 0
  const useWorkspaceRunner = existsSync(WORKSPACE_RUN_TESTS)
  const args = useWorkspaceRunner
    ? [WORKSPACE_RUN_TESTS, ...nodeTestFlags, ...importFlags, ...files]
    : ["--test", ...nodeTestFlags, ...importFlags, ...files]

  process.stderr.write(`[rizzstructions:test] ${label}: ${files.length} file(s)\n`)
  // connection: outside — the test runner of Node
  const result = spawnSync(process.execPath, args, { cwd: PKG_ROOT, stdio: "inherit" })
  if (result.error) {
    console.error(`[rizzstructions:test] failed to spawn ${label}: ${result.error.message}`)
    return 1
  }
  return result.status ?? 1
}

function main() {
  const { importFlags, mode, listOnly } = parseArgs(process.argv.slice(2))
  const { inProcess, isolated } = collectTestFiles()

  if (listOnly) {
    process.stdout.write(`in-process (${inProcess.length}):\n`)
    for (const f of inProcess) process.stdout.write(`  - ${f}\n`)
    process.stdout.write(`isolated (${isolated.length}):\n`)
    for (const f of isolated) process.stdout.write(`  - ${f}\n`)
    return 0
  }

  const isolationFlag = resolveTestIsolationFlag()
  if (isolationFlag === null) {
    const files =
      mode === "in-process"
        ? inProcess
        : mode === "isolated"
          ? isolated
          : [...inProcess, ...isolated]
    return runTier("process-fallback", [`--test-concurrency=${ISOLATED_CONCURRENCY}`], importFlags, files)
  }

  if (mode === "all" || mode === "in-process") {
    const code = runTier(
      "in-process",
      [`${isolationFlag}=none`, "--test-concurrency=1"],
      importFlags,
      inProcess,
    )
    if (code !== 0) return code
  }

  if (mode === "all" || mode === "isolated") {
    const code = runTier(
      "isolated",
      [`${isolationFlag}=process`, `--test-concurrency=${ISOLATED_CONCURRENCY}`],
      importFlags,
      isolated,
    )
    if (code !== 0) return code
  }

  return 0
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  process.exit(main())
}
