/**
 * The shared IO of the commands that work on the registry.
 *
 * Every command reads the registry of a config dir, changes it, and writes it back
 * through the one save path (`saveTargetRegistry`), so that the command line and the
 * studio write the same registry the same way.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { readFlag } from "../cli-levels.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import { readTargetRegistry } from "../targets/registry.js"
import { validateRegistryForSave } from "../targets/registry-validation.js"
import { saveTargetRegistry } from "../targets/save-registry.js"
import type { TargetRegistry } from "../targets/types.js"

/** The registry of a config dir, or the refusal that says why it is not there. */
export type RegistryRead =
  | { readonly ok: true; readonly registry: TargetRegistry }
  | { readonly ok: false; readonly error: string }

/** The document a set command writes, or the refusal that says why there is none. */
export type DocumentRead =
  | { readonly ok: true; readonly document: Record<string, unknown> }
  | { readonly ok: false; readonly error: string }

/** The registry of the config dir. */
export function readRegistryOf(configDir: string): RegistryRead {
  const registry = readTargetRegistry(configDir)
  if (registry) return { ok: true, registry }
  return {
    ok: false,
    error:
      `REFUSED: the registry was not read: ${join(configDir, "targets.json")} does not exist or does not parse.\n` +
      `  The registry of: ${configDir}\n` +
      "  The way out: rizzstructions init --dir <dir>",
  }
}

/** The document of a set command: `--json <json>` on the command line or `--stdin`. */
export function readDocument(args: readonly string[], command: string): DocumentRead {
  const inline = readFlag(args, "--json")
  const raw = inline ?? (args.includes("--stdin") ? readStdinText() : undefined)
  if (raw === undefined) {
    return {
      ok: false,
      error:
        `REFUSED: ${command} was not run: it needs the document to write.\n` +
        `  The way out: ${command} --json <json>, or ${command} --stdin with the document on the standard input.`,
    }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    return {
      ok: false,
      error:
        `REFUSED: the document was not written: it is not JSON.\n` +
        `  The cause was: ${err instanceof Error ? err.message : String(err)}\n` +
        "  The way out: give a JSON document as the document to write.",
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      error:
        "REFUSED: the document was not written: it is not a JSON object.\n" +
        `  The document was: ${raw.slice(0, 200)}\n` +
        "  The way out: give a JSON object as the document to write.",
    }
  }
  return { ok: true, document: parsed as Record<string, unknown> }
}

/** The text that comes on stdin, or an empty string when there is none. */
function readStdinText(): string {
  try {
    if (process.stdin.isTTY) return ""
    return readFileSync(0, "utf8")
  } catch {
    return ""
  }
}

/** Print the answer of a command as a JSON document on stdout. */
export function printJson(document: unknown): void {
  printResult(JSON.stringify(document, null, 2))
}

/** Report why a registry change was refused. */
function reportRegistryRefusal(error: string): void {
  reportRefusal(
    `REFUSED: the registry was not written: ${error}\n` +
      "  The way out: fix the registry that the error above names, and write it again.",
    CLI_REFUSED,
  )
}

/** Validate a candidate registry before writing any companion files to disk. */
export function checkRegistry(registry: TargetRegistry): boolean {
  const checked = validateRegistryForSave(registry)
  if (!checked.ok) {
    reportRegistryRefusal(checked.error)
    return false
  }
  return true
}

/**
 * Write the registry and report the refusal when it does not go through.
 *
 * The write is the one of `saveTargetRegistry`: it validates the registry, writes it
 * atomically and touches the plugins.
 */
export function saveRegistry(configDir: string, registry: TargetRegistry): { ok: boolean; path?: string } {
  const saved = saveTargetRegistry(configDir, registry)
  if (!saved.ok) {
    reportRegistryRefusal(saved.error)
    return { ok: false }
  }
  return { ok: true, path: saved.path }
}

/** The refusal of a command that got no id. */
export function refuseMissingId(command: string): number {
  reportRefusal(
    `REFUSED: ${command} was not run: it needs the id.\n  The way out: ${command} <id>`,
    CLI_REFUSED,
  )
  return 2
}
