import { existsSync, realpathSync } from "node:fs"
import { dirname, join } from "node:path"

/**
 * The path of a secret file of a target on the machine.
 *
 * A secret is named by a path relative to the project of the playbook: the playbook of the
 * machine lives in the project that holds the secrets of the targets, and the path is walked
 * up from the playbook until the file is found. When the file is not there, the caller says
 * so and carries on without it.
 */
export function resolveSecretPath(secretRef: string, configDir: string): string | undefined {
  const ref = secretRef.trim()
  if (!ref) return undefined
  let dir = realPathOf(configDir)
  while (dir) {
    const candidate = join(dir, ref)
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
  return undefined
}

/** The real path of a directory - the directory itself when it does not exist. */
function realPathOf(dir: string): string {
  try {
    return realpathSync(dir)
  } catch {
    return dir
  }
}
