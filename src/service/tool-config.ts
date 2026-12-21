import { existsSync } from "node:fs"
import { readMergedJsonConfigs } from "@cmoniq/cmoniq-config"
import { readCmoniqToolEntry } from "./cmoniq-tools.js"

/**
 * The configuration of a sibling tool, read through the registry of the tools of the machine.
 *
 * A tool that keeps a config file names it in its entry of the registry (`configFiles`), so a
 * sibling reads the toggles of that tool without knowing where the tool keeps them.
 *
 * The reader never throws: a config file that cannot be read tells nothing about the toggles,
 * and a broken file must not break the session that asks.
 */

/**
 * Read the configuration of a tool from the config files its entry of the registry names.
 *
 * The files that are there are merged in the order of the registry, the later file wins. A
 * tool that names no file, or a file that is not there, leaves the configuration empty.
 */
export function readToolConfig(tool: string, env: NodeJS.ProcessEnv = process.env): Record<string, unknown> {
  const entry = readCmoniqToolEntry(tool, env)
  const files = entry?.configFiles
  if (!Array.isArray(files) || files.length === 0) return {}

  const present = files.filter(
    (file): file is string => typeof file === "string" && file.trim().length > 0 && existsSync(file),
  )
  if (present.length === 0) return {}

  try {
    return readMergedJsonConfigs(present)
  } catch {
    // A config file that cannot be read tells nothing about the toggles of the tool.
    return {}
  }
}
