/**
 * Shared in-process CLI test runner for `rizzstructions`.
 *
 * Calls exported `runCli(argv)` directly inside the test process with isolated `process.env`,
 * `process.cwd()`, and stream-captured `@cmoniq/cmoniq-logging` output (`file: false`),
 * eliminating hundreds of redundant Node/V8 child-process boots while preserving identical
 * exit-code, stdout, stderr, and refusal semantics.
 *
 * Calls that supply `stdin` automatically delegate to the real compiled CLI binary via
 * `spawnSync` so real OS pipe reads (`readFileSync(0, "utf8")`) remain genuinely tested.
 */
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { runCli } from "../src/cli.js"
import { CLI_FAILED } from "../src/logging/events.js"
import { closeLogger, createRizzstructionsLogger, optionalLogger, setLogger } from "../src/logging/logger.js"
import { reportRefusal } from "../src/logging/output.js"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

/** Output of one CLI invocation, matching the shape returned by `spawnSync`. */
export interface CliRunResult {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
}

/** Options controlling environment, working directory, or stdin piping for one CLI call. */
export interface CliRunOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly cwd?: string
  readonly stdin?: string
}

/** Run the real compiled CLI binary in a child process (used for stdin pipes and binary smoke tests). */
export function runCliSubprocess(args: readonly string[], options: CliRunOptions = {}): CliRunResult {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    ...(options.env !== undefined ? { env: options.env } : {}),
    ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    ...(options.stdin !== undefined ? { input: options.stdin } : {}),
  })
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" }
}

function captureStream(chunks: string[]): { isTTY: boolean; write(chunk: string | Uint8Array): boolean } {
  return {
    isTTY: false,
    write(chunk: string | Uint8Array): boolean {
      chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
      return true
    },
  }
}

/** Replace `process.env` to match `target` exactly (like `spawnSync(..., { env })`) and return a restorer. */
function swapProcessEnv(target: NodeJS.ProcessEnv): () => void {
  const snapshot: Record<string, string | undefined> = { ...process.env }
  for (const key of Object.keys(process.env)) {
    if (!(key in target) || target[key] === undefined) {
      delete process.env[key]
    }
  }
  for (const [key, value] of Object.entries(target)) {
    if (value !== undefined) process.env[key] = value
  }
  return () => {
    for (const key of Object.keys(process.env)) {
      if (!(key in snapshot)) delete process.env[key]
    }
    for (const [key, value] of Object.entries(snapshot)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/** Temporarily intercept `process.stdout`/`process.stderr` for commands delegated to `@cmoniq/cmoniq-ide-adapter`. */
function interceptProcessStdio(stdoutChunks: string[], stderrChunks: string[]): () => void {
  const origOut = process.stdout.write
  const origErr = process.stderr.write
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdoutChunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
    return true
  }) as typeof process.stdout.write
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderrChunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
    return true
  }) as typeof process.stderr.write
  return () => {
    process.stdout.write = origOut
    process.stderr.write = origErr
  }
}

/**
 * Run `rizzstructions` CLI commands in-process (or via real subprocess when `stdin` is supplied).
 *
 * Requires sequential execution inside a shared process (`--test-concurrency=1` under
 * `--test-isolation=none`) because `process.env`, `process.cwd()`, and the active module logger
 * are temporarily scoped to the duration of the call and restored in `finally`.
 */
export async function runCliInProcess(
  args: readonly string[],
  options: CliRunOptions = {},
): Promise<CliRunResult> {
  if (options.stdin !== undefined) {
    return runCliSubprocess(args, options)
  }

  const restoreEnv = options.env !== undefined ? swapProcessEnv(options.env) : undefined
  const previousCwd = options.cwd !== undefined ? process.cwd() : undefined
  if (options.cwd !== undefined) process.chdir(options.cwd)

  const stdoutChunks: string[] = []
  const stderrChunks: string[] = []
  const previousLogger = optionalLogger()
  const delegatesToIdeAdapter = args[0] === "ide" && args[1] !== "--help" && args[1] !== "-h"
  const restoreStdio = delegatesToIdeAdapter ? interceptProcessStdio(stdoutChunks, stderrChunks) : undefined

  let status = 1
  setLogger(
    createRizzstructionsLogger({
      printStream: captureStream(stdoutChunks),
      consoleStream: captureStream(stderrChunks),
      file: false,
      env: process.env,
    }),
  )
  try {
    try {
      status = await runCli([...args])
    } catch (err) {
      reportRefusal(`ERROR: ${err instanceof Error ? err.message : String(err)}`, CLI_FAILED)
      status = 1
    }
    return { status, stdout: stdoutChunks.join(""), stderr: stderrChunks.join("") }
  } finally {
    closeLogger(status)
    setLogger(previousLogger)
    restoreStdio?.()
    if (previousCwd !== undefined) process.chdir(previousCwd)
    restoreEnv?.()
  }
}
