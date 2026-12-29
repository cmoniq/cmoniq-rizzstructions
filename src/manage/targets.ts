/**
 * The `targets` command: the project handbooks of the registry.
 *
 * The command reads the registry, answers with the targets it holds, and writes the
 * registry back through the shared save path when it changes a target.
 */
import { existsSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { readFlag, readMultiFlag } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import {
  extractAllTargetSignals,
  hasProjectHandbook,
  hasUsageManual,
  readTargetRegistry,
  synthesizeTargetDescription,
} from "../targets/registry.js"
import { resolveScopes } from "../targets/scopes.js"
import type { TargetRegistry, TargetSpec } from "../targets/types.js"
import { governedPromptSummaries, type GovernedPromptSummary } from "../rizzplays/governed-prompts.js"
import { refuseGovernedId } from "./governance.js"
import { checkRegistry, printJson, readDocument, readRegistryOf, refuseMissingId, saveRegistry } from "./manage-io.js"
import { takeOverRules } from "./take-over-rules.js"

/** The `targets` command: list, test, describe, set, remove. */
export async function runTargetsCommand(args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  const configDir = readFlag(args, "--config") ?? defaultConfigDir()
  const asJson = args.includes("--json")
  switch (sub) {
    case undefined:
    case "list":
      return listTargets(configDir, asJson)
    case "test":
      return testTargets(configDir, rest, asJson)
    case "describe":
      return describeTarget(configDir, rest[0], asJson)
    case "set":
      return setTarget(configDir, rest[0], rest)
    case "remove":
      return removeTarget(configDir, rest[0], asJson)
    default:
      reportRefusal(
        `REFUSED: the targets command "${sub}" was not run: rizzstructions targets has no command by that name.\n` +
          `  The word was: ${sub}\n` +
          "  commands of this level: list, test, describe, set, remove\n" +
          "  The way out: rizzstructions targets <command>",
        CLI_REFUSED,
      )
      return 2
  }
}

/** The targets of the registry, with their signals. */
function listTargets(configDir: string, asJson: boolean): number {
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const signals = extractAllTargetSignals(registry, configDir)
  const targets = Object.entries(registry.targets ?? {}).map(([id, spec]) => {
    const signal = signals.get(id)
    return {
      id,
      colour: spec.colour ?? "default",
      skills: spec.skills?.length ?? 0,
      mcpServers: spec.mcpServers?.length ?? 0,
      instructions: (spec.conditionalInstructions ?? []).filter((c) => c.enabled !== false).length,
      repos: signal?.repos ?? [],
      paths: signal?.paths ?? [],
      hosts: signal?.hosts ?? [],
      keywords: signal?.keywords ?? [],
    }
  })
  const governed = governedPromptSummaries()
  if (asJson) {
    printJson({ command: "targets list", targets, governed: governed })
    return 0
  }
  for (const target of targets) {
    printResult(
      `- ${target.id} (colour=${target.colour}, skills=${target.skills}, mcp=${target.mcpServers}, instructions=${target.instructions})`,
    )
    if (target.repos.length) printResult(`    repos:    ${target.repos.join(", ")}`)
    if (target.paths.length) printResult(`    paths:    ${target.paths.join(", ")}`)
    if (target.hosts.length) printResult(`    hosts:    ${target.hosts.join(", ")}`)
    if (target.keywords.length) printResult(`    keywords: ${target.keywords.join(", ")}`)
  }
  printGoverned(governed)
  return 0
}

/**
 * The lines of the prompts of the rizzplays.
 *
 * The prompts of a rizzplay belong to the tool that governs them: a read command names them
 * with their tool, so that the user sees whose words they are.
 */
function printGoverned(prompts: readonly GovernedPromptSummary[]): void {
  if (prompts.length === 0) return
  printResult("Governed prompts:")
  for (const prompt of prompts) {
    printResult(`- ${prompt.id} (governed by ${prompt.governedBy}): ${prompt.label}`)
  }
}

const TARGETS_TEST_USAGE =
  "rizzstructions targets test [--text <prompt>] [--path <file>] [--project-dir <dir>] [--repo <name>] [--config <dir>] [--json]"

/**
 * Resolves relative `--path` inputs against `baseDir` so they match absolute `match.paths` hints
 * while preserving absolute inputs and partial-fragment matching.
 */
function resolveTestPaths(rawPaths: readonly string[], baseDir: string): string[] {
  const out: string[] = []
  const add = (value: string): void => {
    if (value && !out.includes(value)) out.push(value)
  }
  for (const raw of rawPaths) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    if (isAbsolute(trimmed)) {
      add(trimmed)
      continue
    }
    if (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
      const expanded = trimmed === "~" ? homedir() : join(homedir(), trimmed.slice(2))
      add(expanded)
      add(trimmed)
      continue
    }
    add(resolve(baseDir, trimmed))
    add(trimmed)
  }
  return out
}

/** The scopes the registry resolves for a piece of work. */
function testTargets(configDir: string, args: readonly string[], asJson: boolean): number {
  const projectDirFlagIdx = args.indexOf("--project-dir")
  if (
    projectDirFlagIdx >= 0 &&
    (projectDirFlagIdx + 1 >= args.length || args[projectDirFlagIdx + 1]!.startsWith("-"))
  ) {
    reportRefusal(
      "REFUSED: --project-dir requires an existing directory path.\n" +
        `  Usage: ${TARGETS_TEST_USAGE}`,
      CLI_REFUSED,
    )
    return 2
  }
  const rawProjectDir = readFlag(args, "--project-dir")
  let baseDir = process.cwd()
  if (rawProjectDir !== undefined) {
    const resolvedDir = resolve(rawProjectDir)
    if (!existsSync(resolvedDir) || !statSync(resolvedDir).isDirectory()) {
      reportRefusal(
        `REFUSED: --project-dir is not an existing directory: ${rawProjectDir}\n` +
          `  Resolved path: ${resolvedDir}\n` +
          `  Usage: ${TARGETS_TEST_USAGE}`,
        CLI_REFUSED,
      )
      return 2
    }
    baseDir = resolvedDir
  }
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const text = readFlag(args, "--text") ?? ""
  const paths = resolveTestPaths(readMultiFlag(args, "--path"), baseDir)
  const repo = readFlag(args, "--repo")
  const scopes = resolveScopes(registry, configDir, { text, paths, repo })
  const develop = scopes.handbooks.map((h) => `${h.id} (${h.role} · ${h.reasons.join(", ")})`)
  const notJoined = scopes.competitors.map(
    (competitor) =>
      `${competitor.id} (score ${competitor.score.toFixed(2)} · ${competitor.reasons.join(", ")} · ${competitor.why})`,
  )
  const used = scopes.useTargets.map((use) => (use.name ? `${use.id}/${use.name}` : use.id))
  const domains = scopes.domains.map((domain) => `${domain.id} (${domain.source})`)
  if (asJson) {
    printJson({
      command: "targets test",
      develop,
      notJoined,
      use: used,
      domains,
      scores: scopes.scores,
    })
    return 0
  }
  printResult(`develop: ${develop.join(", ") || "none"}`)
  if (notJoined.length) printResult(`not joined: ${notJoined.join(", ")}`)
  printResult(`use: ${used.join(", ") || "none"}`)
  printResult(`domains: ${domains.join(", ") || "none"}`)
  printResult(`scores: ${JSON.stringify(scopes.scores, null, 2)}`)
  return 0
}

/** One target, described. */
function describeTarget(configDir: string, id: string | undefined, asJson: boolean): number {
  if (!id) return refuseMissingId("rizzstructions targets describe")
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const targetIds = Object.keys(registry.targets ?? {})
  if (!registry.targets?.[id]) {
    reportRefusal(
      `REFUSED: the target "${id}" was not described: it is not a target of the registry.\n` +
        `  The id was: ${id}\n` +
        `  The targets of the registry: ${targetIds.join(", ")}\n` +
        "  The way out: rizzstructions targets describe <id>",
      CLI_REFUSED,
    )
    return 1
  }
  const signals = extractAllTargetSignals(registry, configDir)
  const description = synthesizeTargetDescription(id, registry.targets[id], signals.get(id)!)
  const governed = governedPromptSummaries()
  if (asJson) {
    printJson({ command: "targets describe", id, description, governed })
    return 0
  }
  printResult(description)
  printGoverned(governed)
  return 0
}

/** Write the document of a target into the registry. */
function setTarget(configDir: string, id: string | undefined, args: readonly string[]): number {
  if (!id) return refuseMissingId("rizzstructions targets set")
  const governed = refuseGovernedId(id, true)
  if (governed !== 0) return governed
  const document = readDocument(args, "rizzstructions targets set")
  if (!document.ok) {
    reportRefusal(document.error, CLI_REFUSED)
    return 2
  }
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const given = document.document.id
  if (typeof given === "string" && given !== id) {
    reportRefusal(
      `REFUSED: the target was not written: the document and the command name two targets.\n` +
        `  The document names: ${given}\n` +
        `  the command names: ${id}\n` +
        `  The way out: give the document the id that the command names: ${id}.`,
      CLI_REFUSED,
    )
    return 2
  }
  const spec = toTarget(id, document.document)
  if (!spec.ok) {
    reportRefusal(spec.error, CLI_REFUSED)
    return 2
  }
  const next: TargetRegistry = { ...registry, targets: { ...registry.targets, [id]: spec.spec } }
  // The shape comes first: a field of the wrong type has a refusal of its own.
  if (!checkRegistry(next)) return 1
  if (!holdsHandbook(spec.spec)) {
    reportRefusal(refusalOfEmptyHandbook(id, document.document, registry.targets?.[id] !== undefined), CLI_REFUSED)
    return 2
  }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  printJson({ command: "targets set", id, target: spec.spec, path: saved.path })
  return 0
}

/** Whether a document has any part of a handbook; colour, environments and match hints only say something about one. */
function holdsHandbook(spec: TargetSpec): boolean {
  return hasProjectHandbook(spec) || hasUsageManual(spec) || Boolean(spec.domains?.length || spec.description?.trim())
}

/** Without this refusal, an empty document or one around a handbook would replace the stored handbook with nothing. */
function refusalOfEmptyHandbook(id: string, document: Record<string, unknown>, isStored: boolean): string {
  return (
    `REFUSED: the project handbook "${id}" was not written: the document holds no handbook.\n` +
    `  The fields of the document: ${Object.keys(document).join(", ") || "none"}\n` +
    "  A handbook has content in at least one of these fields: description, rules, skills, conditionalInstructions, mcpServers, domains, scopes, or a quote in ruleFiles.\n" +
    `  The way out: rizzstructions targets set ${id} --stdin with the whole handbook; rizzstructions onboard <project-dir> prints one to start from.` +
    (isStored ? `\n  To delete the stored handbook: rizzstructions targets remove ${id}` : "")
  )
}

/** Take a target out of the registry. */
function removeTarget(configDir: string, id: string | undefined, asJson: boolean): number {
  if (!id) return refuseMissingId("rizzstructions targets remove")
  const governed = refuseGovernedId(id, asJson)
  if (governed !== 0) return governed
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const targets = registry.targets ?? {}
  if (!targets[id]) {
    reportRefusal(
      `REFUSED: the target "${id}" was not removed: it is not a target of the registry.\n` +
        `  The id was: ${id}\n` +
        `  The targets of the registry: ${Object.keys(targets).join(", ")}\n` +
        "  The way out: rizzstructions targets remove <id>",
      CLI_REFUSED,
    )
    return 1
  }
  const next: TargetRegistry = {
    ...registry,
    targets: Object.fromEntries(Object.entries(targets).filter(([key]) => key !== id)),
  }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  if (asJson) {
    printJson({ command: "targets remove", id, path: saved.path })
    return 0
  }
  printResult(`Target "${id}" is removed.`)
  return 0
}

/** The way out names the whole document: a document with the corrected field alone would replace the handbook. */
function wayOutOfField(id: string, expected: string): string {
  return `  The way out: make the field ${expected} and run rizzstructions targets set ${id} --stdin with the whole document again.`
}

/** The target of a document, or the refusal that says why the document is not one. */
function toTarget(id: string, document: Record<string, unknown>): { ok: true; spec: TargetSpec } | { ok: false; error: string } {
  const colour = document.colour
  if (colour !== undefined && typeof colour !== "string") {
    return {
      ok: false,
      error:
        `REFUSED: the target was not written: its colour is not a string.\n` +
        `  The target was: "${id}"\n` +
        wayOutOfField(id, "a string"),
    }
  }
  for (const field of ["name", "description"] as const) {
    const value = document[field]
    if (value !== undefined && typeof value !== "string") {
      return {
        ok: false,
        error:
          `REFUSED: the target was not written: its ${field} is not a string.\n` +
          `  The target was: "${id}"\n` +
          wayOutOfField(id, "a string"),
      }
    }
  }
  const skills = document.skills
  if (skills !== undefined && (!Array.isArray(skills) || skills.some((entry) => typeof entry !== "string"))) {
    return {
      ok: false,
      error:
        `REFUSED: the target was not written: its skills are not a list of skill ids.\n` +
        `  The target was: "${id}"\n` +
        wayOutOfField(id, "a list of skill ids"),
    }
  }
  const mcpServers = document.mcpServers
  if (mcpServers !== undefined && (!Array.isArray(mcpServers) || mcpServers.some((entry) => typeof entry !== "string"))) {
    return {
      ok: false,
      error:
        `REFUSED: the target was not written: its mcpServers are not a list of server names.\n` +
        `  The target was: "${id}"\n` +
        wayOutOfField(id, "a list of server names"),
    }
  }
  // The id of a target is the key it has in the registry, not a field of the target.
  const { id: _id, ruleFiles, ...fields } = document
  return takeOverRules(id, fields as unknown as TargetSpec, ruleFiles)
}
