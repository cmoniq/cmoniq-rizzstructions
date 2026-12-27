/**
 * The `validate` command: check the registry before it is written.
 *
 * The command validates the registry of a config dir, or a file that should hold one. It
 * uses the same validation the save path uses, so a registry that passes here is a
 * registry the studio and the command line can write.
 */
import { readFileSync } from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { readFlag } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { findBriefsMissingCommands } from "../lifecycle/brief-command-check.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import { validateRegistryForSave } from "../targets/registry-validation.js"
import { printJson } from "./manage-io.js"

/** The `validate` command: check the registry of a config dir or a file. */
export async function runValidateCommand(args: readonly string[]): Promise<number> {
  const configDir = readFlag(args, "--config") ?? defaultConfigDir()
  const file = readFlag(args, "--file")
  const asJson = args.includes("--json")
  const checkBriefs = args.includes("--check-briefs")
  if (file) return validateFile(file, asJson, checkBriefs)
  return validateRegistry(configDir, asJson, checkBriefs)
}

/** The registry of the config dir. */
function validateRegistry(configDir: string, asJson: boolean, checkBriefs: boolean): number {
  const path = join(configDir, "targets.json")
  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch {
    reportRefusal(
      `REFUSED: the registry was not validated: there is no registry at ${path}.\n` +
        `  The registry of: ${path}\n` +
        "  The way out: rizzstructions validate <file>",
      CLI_REFUSED,
    )
    return 1
  }
  return validateText(raw, path, configDir, asJson, checkBriefs, process.env)
}

/** The file that should hold a registry. */
function validateFile(file: string, asJson: boolean, checkBriefs: boolean): number {
  const path = isAbsolute(file) ? file : resolve(process.cwd(), file)
  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch (err) {
    reportRefusal(
      `REFUSED: the file was not validated: it could not be read.\n` +
        `  The file was: ${path}\n` +
        `  The cause was: ${err instanceof Error ? err.message : String(err)}\n` +
        "  The way out: rizzstructions validate <file>",
      CLI_REFUSED,
    )
    return 1
  }
  return validateText(raw, path, dirname(path), asJson, checkBriefs, process.env)
}

/** The content of a registry, parsed and validated. */
function validateText(
  raw: string,
  path: string,
  configDir: string,
  asJson: boolean,
  checkBriefs: boolean,
  env: NodeJS.ProcessEnv,
): number {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    const error = `the file is not JSON: ${err instanceof Error ? err.message : String(err)}`
    if (asJson) printJson({ command: "validate", path, ok: false, error })
    reportRefusal(
      `REFUSED: the file was not validated: it is not a valid registry.\n` +
        `  The file was: ${path}\n` +
        `  The cause was: ${error}\n` +
        "  The way out: fix the registry that the cause above names, and validate it again.",
      CLI_REFUSED,
    )
    return 1
  }
  const checked = validateRegistryForSave(parsed, { env })
  if (!checked.ok) {
    if (asJson) printJson({ command: "validate", path, ok: false, error: checked.error })
    reportRefusal(
      `REFUSED: the file was not validated: it is not a valid registry.\n` +
        `  The file was: ${path}\n` +
        `  The cause was: ${checked.error}\n` +
        "  The way out: fix the registry that the cause above names, and validate it again.",
      CLI_REFUSED,
    )
    return 1
  }
  const briefGaps = checkBriefs ? findBriefsMissingCommands(checked.registry, { configDir }) : undefined
  if (asJson) {
    printJson({
      command: "validate",
      path,
      ok: true,
      ...(briefGaps !== undefined ? { briefGaps } : {}),
    })
    return 0
  }
  const lines = [`${path} is a valid registry.`]
  if (briefGaps !== undefined) {
    if (briefGaps.length === 0) {
      lines.push("Brief command check: every brief names at least one command from its full form.")
    } else {
      lines.push(`Brief command check: ${briefGaps.length} brief(s) lack any command named in their full form:`)
      for (const gap of briefGaps) {
        lines.push(`  - ${gap.location} (${gap.id}): missing ${gap.commands.join(", ")}`)
      }
    }
  }
  printResult(lines.join("\n"))
  return 0
}
