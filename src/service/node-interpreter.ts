import { accessSync, constants, statSync } from "node:fs"
import { basename, delimiter, join } from "node:path"

function isExecutableFile(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK)
    return statSync(candidate).isFile()
  } catch {
    return false
  }
}

/**
 * The Node interpreter that runs `rizzstructions serve`.
 *
 * The server of OpenCode is a Bun-compiled binary where `process.execPath` is the host binary
 * itself, so when `execPath` is not Node the interpreter is resolved by name on `PATH`.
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
