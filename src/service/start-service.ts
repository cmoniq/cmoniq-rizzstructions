import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Logger } from "@cmoniq/cmoniq-logging"
import { TOOL_NAME } from "../lifecycle/tools-registration.js"
import { optionalLogger } from "../logging/logger.js"
import { addressIsAlive, readServiceAddress, serviceStartLockPath } from "./address.js"
import { resolveNodeInterpreter } from "./node-interpreter.js"
import { readSupervisorCommand } from "./cmoniq-tools.js"

/** How long a client waits for a service that is starting. */
const START_TIMEOUT_MS = 5000
const PUBLISHED_BUILD_PATTERN = /^[a-f0-9]{12}$/

/** Only the keys and archive travel to a spawned child; the rest of env stays intact. */
function inheritedEnv(logger: Logger | undefined): NodeJS.ProcessEnv {
  if (!logger) return {}
  const inherited: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(logger.childEnv())) {
    if (name.startsWith("cmon_") || name.startsWith("CLOG_")) inherited[name] = value
  }
  return inherited
}

/** The address of the service of this machine, when it is alive. */
export function liveServiceUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const named = env.RIZZSTRUCTIONS_SERVICE_URL?.trim()
  if (named) return named
  const address = readServiceAddress(env)
  if (!address) return undefined
  return addressIsAlive(address) ? address.url : undefined
}

/**
 * Resolve the CLI entrypoint to spawn for `rizzstructions serve`.
 *
 * Reads `dist/current` first so long-running hosts always auto-start the active build.
 */
export function resolveCurrentCliPath(moduleUrl: string = import.meta.url): string {
  const ownCli = fileURLToPath(new URL("../cli.js", moduleUrl))
  const distDir = dirname(dirname(dirname(ownCli)))
  try {
    const currentId = readFileSync(join(distDir, "current"), "utf8").trim()
    if (PUBLISHED_BUILD_PATTERN.test(currentId)) {
      const currentCli = join(distDir, `build-${currentId}`, "src", "cli.js")
      if (existsSync(currentCli)) return currentCli
    }
  } catch {
    // Not running from a published build directory; fall back to the caller's own CLI.
  }
  if (!existsSync(ownCli)) {
    const plainCli = join(distDir, "src", "cli.js")
    if (existsSync(plainCli)) return plainCli
  }
  return ownCli
}

/** Whether a client may start the service of the machine when it is not there. */
export function mayStartOnDemand(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RIZZSTRUCTIONS_SERVICE_AUTOSTART?.trim() !== "0"
}

/** Start the service of the machine when it is not running, serialized by an atomic lockfile. */
export async function startServiceOnDemand(
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath,
  logger: Logger | undefined = optionalLogger(),
): Promise<string | undefined> {
  const running = liveServiceUrl(env)
  if (running) return running
  const lock = serviceStartLockPath(env)
  const owns = claimStartLock(lock)
  let startFailed = false
  if (owns) {
    const supervisor = readSupervisorCommand(TOOL_NAME, "start", env)
    const interpreter = supervisor ? undefined : resolveNodeInterpreter(env, execPath)
    const [command, ...args] = supervisor ?? (interpreter ? [interpreter, resolveCurrentCliPath(), "serve"] : [])
    if (!command) {
      releaseStartLock(lock)
      return undefined
    }
    try {
      // Pin the detached daemon to tmpdir() so it never holds a session worktree's cwd open.
      // connection: outside — the service of rizzstructions itself, or the service manager that owns it
      const child = spawn(command, args, {
        cwd: tmpdir(),
        detached: true,
        stdio: "ignore",
        env: { ...env, ...inheritedEnv(logger) },
      })
      child.once("error", () => {
        startFailed = true
      })
      child.once("exit", (code) => {
        if (!supervisor || code !== 0) startFailed = true
      })
      child.unref()
    } catch {
      releaseStartLock(lock)
      return undefined
    }
  }
  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50))
    const url = liveServiceUrl(env)
    if (url) {
      if (owns) releaseStartLock(lock)
      return url
    }
    if (owns && startFailed) {
      releaseStartLock(lock)
      return undefined
    }
  }
  if (owns) releaseStartLock(lock)
  return undefined
}

/** Take the turn to start the service via atomic `wx` lockfile creation. */
export function claimStartLock(lock: string): boolean {
  mkdirSync(dirname(lock), { recursive: true })
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx" })
      return true
    } catch {
      const stat = statSync(lock, { throwIfNoEntry: false })
      if (!stat || Date.now() - stat.mtimeMs <= START_TIMEOUT_MS) return false
      rmSync(lock, { force: true })
    }
  }
  return false
}

/** Release the startup lock if this process still owns it. */
export function releaseStartLock(lock: string): void {
  try {
    if (readFileSync(lock, "utf8").trim() !== String(process.pid)) return
  } catch {
    return
  }
  rmSync(lock, { force: true })
}
