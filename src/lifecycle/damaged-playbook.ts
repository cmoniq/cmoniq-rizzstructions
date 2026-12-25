import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * What a command says of a playbook whose `targets.json` cannot be read: the place of the error and
 * the way out.
 *
 * The file is the work of the developer, and a forced `init` would replace it by the starter
 * playbook. The way out is therefore the command that names the error, never the one that replaces.
 */
export function damagedPlaybook(configDir: string): { readonly detail: string; readonly wayOut: string } {
  const path = join(configDir, "targets.json")
  let error = "the file holds no object"
  try {
    JSON.parse(readFileSync(path, "utf8"))
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  }
  return {
    detail: `the playbook ${path} cannot be read: ${error}`,
    wayOut: `rizzstructions validate --config ${configDir}`,
  }
}
