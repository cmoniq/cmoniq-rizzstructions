import { existsSync } from "node:fs"
import { join } from "node:path"
import { xdgConfigHome, xdgStateHome } from "@cmoniq/cmoniq-config"
import { readCmoniqToolPlaybook } from "./service/cmoniq-tools.js"

/**
 * The name of the environment variable that names the config dir of the tool.
 *
 * The variable overrides the resolution of the config dir for one invocation; the help text
 * names it, so the name lives in one place.
 */
export const CONFIG_DIR_ENV = "RIZZSTRUCTIONS_CONFIG_DIR"

/**
 * The folder of the playbook of rizzstructions inside the config home of the user.
 *
 * The name belongs to the code that joins it with the config home and to the help text that
 * shows the path.
 */
export const PLAYBOOK_FOLDER = "rizzstructions"

/**
 * The folder the rules are read from when the playbook of rizzstructions holds no registry.
 *
 * It is the folder of the older installations, whose rules live in the folder of OpenCode.
 */
export const LEGACY_RULES_FOLDER = "opencode"

/**
 * The playbook directory that holds `targets.json`, when the caller does not name one.
 *
 * Resolution order:
 * 1. `RIZZSTRUCTIONS_CONFIG_DIR` — explicit per-invocation override;
 * 2. `tools.rizzstructions.playbook` in `~/.config/cmoniq/cmoniq-tools.json` — user's git-backed playbook;
 * 3. `$XDG_CONFIG_HOME/rizzstructions` (`~/.config/rizzstructions`), when it holds `targets.json`;
 * 4. `$XDG_CONFIG_HOME/opencode` (`~/.config/opencode`) — legacy fallback.
 */
export function defaultConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env[CONFIG_DIR_ENV]?.trim()
  if (explicit) return explicit
  const playbook = readCmoniqToolPlaybook("rizzstructions", env)
  if (playbook) return playbook
  const base = xdgConfigHome(env)
  const own = join(base, PLAYBOOK_FOLDER)
  if (existsSync(join(own, "targets.json"))) return own
  return join(base, LEGACY_RULES_FOLDER)
}

/**
 * The folder a new installation writes its playbook into.
 *
 * It is the folder of the playbook of rizzstructions itself (`~/.config/rizzstructions`), not the
 * folder the rules are read from: an installation that finds an existing playbook keeps it.
 */
export function defaultPlaybookDir(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env[CONFIG_DIR_ENV]?.trim()
  if (explicit) return explicit
  return join(xdgConfigHome(env), PLAYBOOK_FOLDER)
}

/**
 * The directory the hooks of a host keep their state in, one folder per host.
 *
 * `RIZZSTRUCTIONS_STATE_DIR` moves the whole tree (tests, sandboxes); otherwise the state
 * follows the XDG convention of the user.
 */
export function hostStateDir(host: string, env: NodeJS.ProcessEnv = process.env): string {
  const override = env.RIZZSTRUCTIONS_STATE_DIR?.trim()
  if (override) return join(override, host)
  return join(xdgStateHome(env), "rizzstructions", host)
}
