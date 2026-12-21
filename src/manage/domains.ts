/**
 * The `domain` command: the craft domains of the registry.
 *
 * A domain is an overlay that crosses project boundaries. The command reads the registry,
 * changes the domains and writes the registry back through the shared save path. The
 * rules file of a domain is written next to the registry, in the config dir.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { readFlag } from "../cli-levels.js"
import { defaultConfigDir } from "../config-dir.js"
import { CLI_REFUSED } from "../logging/events.js"
import { printResult, reportRefusal } from "../logging/output.js"
import { OPT_IN_DOMAINS } from "../starter/catalog.js"
import type { DomainSpec, TargetRegistry } from "../targets/types.js"
import { refuseGovernedId } from "./governance.js"
import { printJson, readDocument, readRegistryOf, refuseMissingId, saveRegistry } from "./manage-io.js"

/** The `domain` command: list, enable, disable, set, remove. */
export async function runDomainCommand(args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  const configDir = readFlag(args, "--config") ?? defaultConfigDir()
  switch (sub) {
    case "list":
      return listDomains(configDir, args.includes("--json"))
    case "enable":
      return enableDomain(configDir, rest[0], args.includes("--json"))
    case "disable":
      return disableDomain(configDir, rest[0], args.includes("--json"))
    case "set":
      return setDomain(configDir, rest[0], rest)
    case "remove":
      return removeDomain(configDir, rest[0], args.includes("--json"))
    default:
      reportRefusal(
        `REFUSED: the domain command "${sub ?? ""}" was not run: rizzstructions domain has no command by that name.\n` +
          `  The word was: ${sub ?? ""}\n` +
          "  commands of this level: list, enable, disable, set, remove\n" +
          "  The way out: rizzstructions domain <command>",
        CLI_REFUSED,
      )
      return 2
  }
}

/** The domains of the registry. */
function listDomains(configDir: string, asJson: boolean): number {
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const domains = read.registry.domains ?? {}
  if (asJson) {
    printJson({ command: "domain list", domains })
    return 0
  }
  const ids = Object.keys(domains)
  if (ids.length === 0) {
    printResult("No domains in the registry.")
    return 0
  }
  for (const id of ids) {
    printResult(`- ${id}: ${domains[id].description ?? "(no description)"}`)
  }
  return 0
}

/** Put a domain into the registry - and write its rules file from the starter packs. */
function enableDomain(configDir: string, id: string | undefined, asJson: boolean): number {
  if (!id) return refuseMissingId("rizzstructions domain enable")
  const governed = refuseGovernedId(id, asJson)
  if (governed !== 0) return governed
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const domains = registry.domains ?? {}
  if (domains[id]) {
    if (asJson) {
      printJson({ command: "domain enable", id, domain: domains[id], enabled: true })
      return 0
    }
    printResult(`Domain "${id}" is already in the registry.`)
    return 0
  }
  const template = OPT_IN_DOMAINS[id]
  if (!template) {
    reportRefusal(
      `REFUSED: the domain "${id}" was not enabled: it is not a domain of the registry.\n` +
        `  The id was: ${id}\n` +
        `  The domains of the registry: ${[...Object.keys(domains), ...Object.keys(OPT_IN_DOMAINS)].join(", ")}\n` +
        "  The way out: rizzstructions domain enable <id>",
      CLI_REFUSED,
    )
    return 1
  }
  const written = writeDomainRules(configDir, template.spec, template.rulesMarkdown)
  const next: TargetRegistry = { ...registry, domains: { ...domains, [id]: template.spec } }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  if (asJson) {
    printJson({ command: "domain enable", id, domain: template.spec, written, path: saved.path })
    return 0
  }
  printResult(`Domain "${id}" is enabled.`)
  for (const file of written) printResult(`  wrote ${file}`)
  return 0
}

/** Take a domain out of the registry - its files stay where they are. */
function disableDomain(configDir: string, id: string | undefined, asJson: boolean): number {
  if (!id) return refuseMissingId("rizzstructions domain disable")
  const governed = refuseGovernedId(id, asJson)
  if (governed !== 0) return governed
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const domains = registry.domains ?? {}
  if (!domains[id]) {
    reportRefusal(
      `REFUSED: the domain "${id}" was not disabled: it is not a domain of the registry.\n` +
        `  The id was: ${id}\n` +
        `  The domains of the registry: ${Object.keys(domains).join(", ")}\n` +
        "  The way out: rizzstructions domain disable <id>",
      CLI_REFUSED,
    )
    return 1
  }
  const next: TargetRegistry = {
    ...registry,
    domains: Object.fromEntries(Object.entries(domains).filter(([key]) => key !== id)),
  }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  if (asJson) {
    printJson({ command: "domain disable", id, path: saved.path })
    return 0
  }
  printResult(`Domain "${id}" is disabled - its rules file stays where it is.`)
  return 0
}

/** Write the document of a domain into the registry. */
function setDomain(configDir: string, id: string | undefined, args: readonly string[]): number {
  if (!id) return refuseMissingId("rizzstructions domain set")
  const governed = refuseGovernedId(id, true)
  if (governed !== 0) return governed
  const document = readDocument(args, "rizzstructions domain set")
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
  const domains = registry.domains ?? {}
  const spec = toDomain(id, document.document)
  if (!spec.ok) {
    reportRefusal(spec.error, CLI_REFUSED)
    return 2
  }
  const written = writeDomainRules(configDir, spec.spec, spec.rulesMarkdown)
  const next: TargetRegistry = { ...registry, domains: { ...domains, [id]: spec.spec } }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  printJson({ command: "domain set", id, domain: spec.spec, written, path: saved.path })
  return 0
}

/** Take a domain out of the registry and delete its rules file. */
function removeDomain(configDir: string, id: string | undefined, asJson: boolean): number {
  if (!id) return refuseMissingId("rizzstructions domain remove")
  const governed = refuseGovernedId(id, asJson)
  if (governed !== 0) return governed
  const read = readRegistryOf(configDir)
  if (!read.ok) {
    reportRefusal(read.error, CLI_REFUSED)
    return 1
  }
  const registry = read.registry
  const domains = registry.domains ?? {}
  if (!domains[id]) {
    reportRefusal(
      `REFUSED: the domain "${id}" was not removed: it is not a domain of the registry.\n` +
        `  The id was: ${id}\n` +
        `  The domains of the registry: ${Object.keys(domains).join(", ")}\n` +
        "  The way out: rizzstructions domain remove <id>",
      CLI_REFUSED,
    )
    return 1
  }
  const removed = removeDomainRules(configDir, domains[id])
  const next: TargetRegistry = {
    ...registry,
    domains: Object.fromEntries(Object.entries(domains).filter(([key]) => key !== id)),
  }
  const saved = saveRegistry(configDir, next)
  if (!saved.ok) return 1
  if (asJson) {
    printJson({ command: "domain remove", id, removed, path: saved.path })
    return 0
  }
  printResult(`Domain "${id}" is removed.`)
  for (const file of removed) printResult(`  deleted ${file}`)
  return 0
}

/**
 * Write the rules file of a domain.
 *
 * The path of the file is the one the domain names, relative to the config dir. A domain
 * without a rules path has no file.
 */
function writeDomainRules(configDir: string, spec: DomainSpec, markdown?: string): string[] {
  if (!spec.rules) return []
  const abs = join(configDir, spec.rules)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, markdown ?? `# ${spec.description ?? spec.rules}\n`, "utf8")
  return [spec.rules]
}

/** Delete the rules file of a domain. */
function removeDomainRules(configDir: string, spec: DomainSpec): string[] {
  if (!spec.rules) return []
  const abs = join(configDir, spec.rules)
  if (!existsSync(abs)) return []
  rmSync(abs, { force: true })
  return [spec.rules]
}

/** The domain of a document, or the refusal that says why the document is not one. */
function toDomain(
  id: string,
  document: Record<string, unknown>,
): { ok: true; spec: DomainSpec; rulesMarkdown?: string } | { ok: false; error: string } {
  const description = document.description
  if (description !== undefined && typeof description !== "string") {
    return { ok: false, error: `REFUSED: "description" of the domain "${id}" must be a string.` }
  }
  for (const field of ["rules", "rulesBrief", "rulesNudge"]) {
    const value = document[field]
    if (value !== undefined && typeof value !== "string") {
      return { ok: false, error: `REFUSED: "${field}" of the domain "${id}" must be a string.` }
    }
  }
  const skills = document.skills
  if (skills !== undefined && (!Array.isArray(skills) || skills.some((entry) => typeof entry !== "string"))) {
    return { ok: false, error: `REFUSED: "skills" of the domain "${id}" must be a list of skill ids.` }
  }
  const rulesMarkdown = document.rulesMarkdown
  if (rulesMarkdown !== undefined && typeof rulesMarkdown !== "string") {
    return { ok: false, error: `REFUSED: "rulesMarkdown" of the domain "${id}" must be a string.` }
  }
  const spec: DomainSpec = {
    ...(typeof description === "string" ? { description } : {}),
    ...(typeof document.rules === "string" ? { rules: document.rules } : {}),
    ...(typeof document.rulesBrief === "string" ? { rulesBrief: document.rulesBrief } : {}),
    ...(typeof document.rulesNudge === "string" ? { rulesNudge: document.rulesNudge } : {}),
    ...(Array.isArray(skills) ? { skills: skills as readonly string[] } : {}),
  }
  return { ok: true, spec, ...(typeof rulesMarkdown === "string" ? { rulesMarkdown } : {}) }
}
