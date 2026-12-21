import { existsSync, renameSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { validateRegistryForSave } from "./registry-validation.js"

/** The registry was written: the file it went to and the plugins that read it again. */
export interface SavedRegistry {
  readonly ok: true
  readonly path: string
  readonly reloaded: readonly string[]
}

/** The registry was not written: the reason it was refused. */
export interface RefusedRegistry {
  readonly ok: false
  readonly error: string
}

/**
 * Touch the plugins of the OpenCode config dir, so that they read the registry again.
 *
 * The touch is best effort: a plugin that cannot be touched does not stop the write.
 */
export function touchOpenCodePlugins(configDir: string): string[] {
  const touched: string[] = []
  const now = new Date()
  for (const name of ["rizzstructions.ts", "project-handbooks.ts"]) {
    const p = join(configDir, "plugins", name)
    if (!existsSync(p)) continue
    try {
      utimesSync(p, now, now)
      touched.push(name)
    } catch {
      // Best-effort hot reload.
    }
  }
  return touched
}

/**
 * Write the registry of the config dir.
 *
 * The one path that writes the registry: the studio and the command line share it, so both
 * validate the same way, write atomically (a temporary file that is renamed over the
 * registry) and touch the same plugins.
 */
export function saveTargetRegistry(
  configDir: string,
  raw: unknown,
  env: NodeJS.ProcessEnv = process.env,
): SavedRegistry | RefusedRegistry {
  const checked = validateRegistryForSave(raw, { env })
  if (!checked.ok) return { ok: false, error: checked.error }
  const path = join(configDir, "targets.json")
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(checked.registry, null, 2)}\n`, "utf8")
  renameSync(tmp, path)
  const reloaded = touchOpenCodePlugins(configDir)
  return { ok: true, path, reloaded }
}
