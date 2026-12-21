import { execFileSync } from "node:child_process"
import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { basename, delimiter, dirname, join } from "node:path"

/**
 * The report of the requirement chain, as the service needs it.
 *
 * The conditional instructions of the chain ask which requirement claims which file, and
 * that knowledge lives in the report of Reqcoon. The service reads the report itself: the
 * programs are clients and none of them carries the report to the service.
 */

const REPORT_TIMEOUT_MS = 4000
/** The report of the chain is larger than the buffer of a child process (one megabyte). */
const REPORT_MAX_BUFFER = 32 * 1024 * 1024

/**
 * The workspace of Reqcoon that holds the requirements of the chain.
 *
 * The service knows the directory of the configuration; the workspace of the requirements
 * is the one of the directories above it that holds a `.reqcoon`.
 */
export function findReqcoonWorkspace(configDir: string): string | undefined {
  try {
    let dir = realpathSync(configDir)
    for (let i = 0; i < 6; i++) {
      if (existsSync(join(dir, ".reqcoon", "projects"))) return dir
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch {
    // An unreadable path holds no workspace.
  }
  return undefined
}

/**
 * Whether a path is a file that may be run.
 */
function isExecutableFile(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK)
    return statSync(candidate).isFile()
  } catch {
    return false
  }
}

/**
 * The Node interpreter that runs the CLIs of the ecosystem (Reqcoon, `rizzstructions serve`).
 *
 * The server of OpenCode is a Bun-compiled binary: there `process.execPath` is the opencode
 * binary itself, and a CLI spawned with it runs opencode instead of the script. When
 * `execPath` is not Node, the interpreter is therefore looked up by name on `PATH`.
 */
export function resolveNodeInterpreter(
  env: NodeJS.ProcessEnv = process.env,
  execPath: string = process.execPath,
): string | undefined {
  const own = basename(execPath).toLowerCase()
  if (own === "node" || own === "nodejs" || own === "node.exe") return execPath
  const pathValue = env.PATH !== undefined ? env.PATH : (process.env.PATH ?? "")
  const names = process.platform === "win32" ? ["node.exe", "node"] : ["node", "nodejs"]
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue
    for (const name of names) {
      const candidate = join(dir, name)
      if (isExecutableFile(candidate)) return candidate
    }
  }
  return undefined
}

/**
 * The report of the requirement chain, as the CLI of Reqcoon prints it.
 *
 * The report is the answer of a program that may fail: a report that cannot be read is a
 * report that knows nothing, never a guess.
 */
export function loadReqcoonReportJson(workspaceRoot: string): string | undefined {
  const interpreter = resolveNodeInterpreter()
  if (!interpreter) return undefined
  const candidates = [
    join(workspaceRoot, "08_devOps_projects", "reqcoon", "dist", "src", "cli.js"),
    join(homedir(), ".local", "bin", "reqcoon"),
  ]
  for (const bin of candidates) {
    if (!existsSync(bin)) continue
    try {
      const out = execFileSync(interpreter, [bin, "report", "--root", workspaceRoot, "--json"], {
        encoding: "utf8",
        timeout: REPORT_TIMEOUT_MS,
        maxBuffer: REPORT_MAX_BUFFER,
        stdio: ["ignore", "pipe", "ignore"],
      })
      if (out.trim().startsWith("{")) return out
    } catch {
      // The report is optional: a service without it holds no instruction of the chain.
    }
  }
  return undefined
}

/**
 * The report of the requirement chain, read once per process.
 *
 * The report is large and the CLI of Reqcoon is slow: the service reads it when it needs
 * it the first time and keeps it for the rest of its life.
 */
let cachedReport: { readonly workspaceRoot: string; readonly report?: string } | undefined

export function chainReport(configDir: string): string | undefined {
  const workspaceRoot = findReqcoonWorkspace(configDir)
  if (!workspaceRoot) return undefined
  if (cachedReport?.workspaceRoot === workspaceRoot) return cachedReport.report
  const report = loadReqcoonReportJson(workspaceRoot)
  cachedReport = { workspaceRoot, ...(report ? { report } : {}) }
  return report
}
