/**
 * The `validate` command: check the registry before it is written.
 *
 * The command validates the registry of a config dir, or a file that should hold one. It
 * uses the same validation the save path uses, so a registry that passes here is a
 * registry the studio and the command line can write. Pass `--project-dir <dir>` to also
 * verify that cited repo-relative paths exist and no `tool.after` hook or short form orders
 * unfiltered whole-repo test/build/lint loops.
 */
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, isAbsolute, join, resolve } from "node:path"
import { readFlag } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { findBriefsMissingCommands } from "../lifecycle/brief-command-check.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import { validateRegistryForSave } from "../targets/registry-validation.js"
import { SCOPED_COMMAND_HINT } from "./find-whole-repo-command.js"
import { printJson } from "./manage-io.js"
import { validateHandbookHygiene } from "./validate-handbook-hygiene.js"

/** The `validate` command: check the registry of a config dir or a file. */
export async function runValidateCommand(args: readonly string[]): Promise<number> {
  const configDir = readFlag(args, "--config") ?? defaultConfigDir()
  const file = readFlag(args, "--file")
  const projectDirFlagIdx = args.indexOf("--project-dir")
  if (
    projectDirFlagIdx >= 0 &&
    (projectDirFlagIdx + 1 >= args.length || args[projectDirFlagIdx + 1]!.startsWith("-"))
  ) {
    reportRefusal(
      "REFUSED: --project-dir requires an existing directory path.\n" +
        "  Usage: rizzstructions validate [--config <dir>] [--project-dir <dir>] [--json]",
      CLI_REFUSED,
    )
    return 2
  }
  const rawProjectDir = readFlag(args, "--project-dir")
  let projectDir: string | undefined
  if (rawProjectDir !== undefined) {
    projectDir = resolve(rawProjectDir)
    if (!existsSync(projectDir) || !statSync(projectDir).isDirectory()) {
      reportRefusal(
        `REFUSED: --project-dir is not an existing directory: ${rawProjectDir}\n` +
          `  Resolved path: ${projectDir}\n` +
          "  Usage: rizzstructions validate [--config <dir>] [--project-dir <dir>] [--json]",
        CLI_REFUSED,
      )
      return 2
    }
  }
  const asJson = args.includes("--json")
  const checkBriefs = args.includes("--check-briefs")
  if (file) return validateFile(file, asJson, checkBriefs, projectDir)
  return validateRegistry(configDir, asJson, checkBriefs, projectDir)
}

/** The registry of the config dir. */
function validateRegistry(
  configDir: string,
  asJson: boolean,
  checkBriefs: boolean,
  projectDir?: string,
): number {
  const path = join(configDir, "targets.json")
  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch {
    reportRefusal(
      `REFUSED: the registry was not validated: there is no registry at ${path}.\n` +
        `  The registry of: ${path}\n` +
        "  The way out: rizzstructions validate --file <path>",
      CLI_REFUSED,
    )
    return 1
  }
  return validateText(raw, path, configDir, asJson, checkBriefs, process.env, projectDir)
}

/** The file that should hold a registry. */
function validateFile(
  file: string,
  asJson: boolean,
  checkBriefs: boolean,
  projectDir?: string,
): number {
  const path = isAbsolute(file) ? file : resolve(process.cwd(), file)
  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch (err) {
    reportRefusal(
      `REFUSED: the file was not validated: it could not be read.\n` +
        `  The file was: ${path}\n` +
        `  The cause was: ${err instanceof Error ? err.message : String(err)}\n` +
        "  The way out: rizzstructions validate --file <path>",
      CLI_REFUSED,
    )
    return 1
  }
  return validateText(raw, path, dirname(path), asJson, checkBriefs, process.env, projectDir)
}

/** The content of a registry, parsed and validated. */
function validateText(
  raw: string,
  path: string,
  configDir: string,
  asJson: boolean,
  checkBriefs: boolean,
  env: NodeJS.ProcessEnv,
  projectDir?: string,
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
  const hygiene =
    projectDir !== undefined
      ? validateHandbookHygiene(checked.registry, { configDir, projectDir })
      : undefined
  if (hygiene && !hygiene.ok) {
    const parts: string[] = []
    const waysOut: string[] = []
    if (hygiene.missingPaths.length > 0) {
      waysOut.push("cite full paths that exist in the project, for example packages/<pkg>/src/...")
      parts.push(
        `missing repo paths (${hygiene.missingPaths.length}): ${hygiene.missingPaths.map((m) => `${m.path} [${m.owner}]`).join(", ")}`,
      )
    }
    if (hygiene.postEditBloat.length > 0) {
      waysOut.push(SCOPED_COMMAND_HINT)
      parts.push(
        `whole-repo commands in post-edit hooks/briefs (${hygiene.postEditBloat.length}): ${hygiene.postEditBloat.map((b) => `"${b.matched}" in ${b.owner}.${b.field}`).join(", ")}`,
      )
    }
    const error = parts.join("; ")
    const wayOut = waysOut.join("; ")
    if (asJson) {
      printJson({
        command: "validate",
        path,
        ok: false,
        error,
        wayOut,
        missingPaths: hygiene.missingPaths,
        postEditBloat: hygiene.postEditBloat,
      })
    }
    reportRefusal(
      `REFUSED: handbook hygiene check failed against ${hygiene.projectDir}.\n` +
        `  The cause was: ${error}\n` +
        `  The way out: ${wayOut}`,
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
      ...(hygiene !== undefined ? { hygiene } : {}),
      ...(briefGaps !== undefined ? { briefGaps } : {}),
    })
    return 0
  }
  const lines = [`${path} is a valid registry.`]
  if (hygiene !== undefined) {
    lines.push(
      `Handbook hygiene check against ${hygiene.projectDir}: verified ${hygiene.checkedPaths} cited path(s), 0 missing paths, 0 whole-repo post-edit bloat commands.`,
    )
  }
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
