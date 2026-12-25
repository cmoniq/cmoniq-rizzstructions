import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { namesOfHint } from "./match-hints.js"
import type {
  DomainSpec,
  ExtractedTargetSignals,
  TargetInstructionSpec,
  TargetMatchHints,
  TargetRegistry,
  TargetScopeSpec,
  TargetSpec,
} from "./types.js"

const IP_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g
const URL_HOST_PATTERN = /https?:\/\/([a-z0-9.-]+)/gi
const BACKTICK_PATTERN = /`([^`\n]{2,120})`/g

function dedupeLower(items: Iterable<string>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of items) {
    const cleaned = raw.trim().replace(/^\/+|\/+$/g, "")
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
  }
  return out
}

export function readTargetRegistry(configDir: string, filename = "targets.json"): TargetRegistry | undefined {
  const path = join(configDir, filename)
  if (!existsSync(path)) return undefined
  try {
    return JSON.parse(readFileSync(path, "utf8")) as TargetRegistry
  } catch {
    return undefined
  }
}

/**
 * Automatically extract deterministic Layer 1 signals from a target's explicit `match` hints
 * PLUS what already exists in its `description`, `mcpServers`, `skills`, and `AGENTS.md`.
 *
 * Keeps configuration effortless: adding explicit `match` hints boosts precision, while
 * targets without hand-written rules still get strong signals automatically.
 */
export function extractTargetSignals(
  id: string,
  spec: TargetSpec,
  configDir?: string,
): ExtractedTargetSignals {
  // The signals belong to the `develop` scope: a project handbook that was split says in its scope
  // what it matches on, and the flat fields are only its fallback.
  const develop = normalizeTargetScopes(spec).develop

  const repos: string[] = [...namesOfHint(develop.match?.repos)]
  const paths: string[] = [...namesOfHint(develop.match?.paths)]
  const hosts: string[] = [...namesOfHint(develop.match?.hosts)]
  const keywords: string[] = [...namesOfHint(develop.match?.keywords)]

  // 1. Target id itself (if distinctive enough, i.e., >= 4 chars and not generic).
  const genericIds = new Set(["general", "default", "work", "misc", "main"])
  if (id.length >= 4 && !genericIds.has(id.toLowerCase())) {
    keywords.push(id)
    if (id.includes("-")) keywords.push(id.replace(/-/g, " "))
  }

  // 2. MCP servers: hostnames from environment URLs + distinctive server names.
  for (const server of develop.mcpServers) {
    if (server.name) {
      for (const token of server.name.split(/[^a-zA-Z0-9]+/)) {
        if (token.length >= 4 && !["mcp", "server", "client", "local"].includes(token.toLowerCase())) {
          keywords.push(token)
        }
      }
    }
    for (const val of Object.values(server.environment ?? {})) {
      let m: RegExpExecArray | null
      URL_HOST_PATTERN.lastIndex = 0
      while ((m = URL_HOST_PATTERN.exec(val)) !== null) {
        const host = m[1]
        if (host && host !== "localhost" && host !== "127.0.0.1") hosts.push(host)
      }
    }
  }

  // 3. Description: IPs, URL hosts, and backticked paths/repos/hosts.
  const desc = spec.description ?? ""
  for (const ip of desc.match(IP_PATTERN) ?? []) {
    if (!ip.startsWith("127.")) hosts.push(ip)
  }
  let bt: RegExpExecArray | null
  BACKTICK_PATTERN.lastIndex = 0
  while ((bt = BACKTICK_PATTERN.exec(desc)) !== null) {
    const word = bt[1].trim()
    if (!word || word.includes(" ")) continue
    if (word.includes("/") && !word.startsWith("http")) {
      paths.push(word)
    } else if (/^[a-z0-9]+(-[a-z0-9]+){1,}$/i.test(word)) {
      // Hyphenated identifier in backticks (e.g. `web-app`, `web-app-docker`)
      if (word.includes("docker") || word.includes("repo") || word.endsWith("-ide")) {
        repos.push(word)
      } else {
        hosts.push(word)
      }
    }
  }

  // 4. Target AGENTS.md (first 4 KB): harvest IPs & distinctive backticked repo/path prefixes.
  if (configDir && develop.rules) {
    const rulesPath = join(configDir, develop.rules)
    if (existsSync(rulesPath)) {
      try {
        const head = readFileSync(rulesPath, "utf8").slice(0, 4096)
        for (const ip of head.match(IP_PATTERN) ?? []) {
          if (!ip.startsWith("127.") && !ip.startsWith("0.")) hosts.push(ip)
        }
      } catch {
        // Ignore unreadable rules file.
      }
    }
  }

  return {
    id,
    repos: dedupeLower(repos),
    paths: dedupeLower(paths),
    hosts: dedupeLower(hosts),
    keywords: dedupeLower(keywords),
  }
}

export function extractAllTargetSignals(
  registry: TargetRegistry,
  configDir?: string,
): Map<string, ExtractedTargetSignals> {
  const out = new Map<string, ExtractedTargetSignals>()
  for (const [id, spec] of Object.entries(registry.targets ?? {})) {
    out.set(id, extractTargetSignals(id, spec, configDir))
  }
  return out
}

/**
 * The Layer 1 signals of the `use` scopes.
 *
 * Only the explicit `scopes.use.match` hints count here. The guardrail of a `use` scope is
 * that nothing activates it by accident, so the description of the project handbook and its `develop`
 * match are deliberately left out: they talk about the whole project, and the whole
 * project is not what makes its usage manual fit.
 *
 * A project handbook without `scopes.use` or without `scopes.use.match` has no entry at all — there is
 * nothing that could match it, so it can never be activated by a signal.
 */
export function extractUseScopeSignals(
  registry: TargetRegistry,
): Map<string, ExtractedTargetSignals> {
  const out = new Map<string, ExtractedTargetSignals>()
  for (const [id, spec] of Object.entries(registry.targets ?? {})) {
    const match = spec.scopes?.use?.match
    if (!match) continue
    out.set(id, {
      id,
      repos: dedupeLower(namesOfHint(match.repos)),
      paths: dedupeLower(namesOfHint(match.paths)),
      hosts: dedupeLower(namesOfHint(match.hosts)),
      keywords: dedupeLower(namesOfHint(match.keywords)),
    })
  }
  return out
}

/**
 * The signals of the domains.
 *
 * The keywords and the paths count, and only the ones a domain writes down: a domain without
 * hints is never activated by a signal — it waits for the user to name it, or for a project handbook that
 * brings it along.
 *
 * The path hint is the evidence that the craft of the domain is at hand: the domain
 * `technical-writing` names `05_documentation/docs/`, and the conditional instruction of that domain
 * (`docusaurus-link-check`) is bound to the same path. A rule that is written down but never
 * fires is a rule nobody keeps.
 *
 * The domain still crosses the projects — a path names one project, but the *craft* it names
 * is what several projects share, and that is what the domain brings along.
 */
export function extractDomainSignals(
  registry: TargetRegistry,
): Map<string, ExtractedTargetSignals> {
  const out = new Map<string, ExtractedTargetSignals>()
  for (const [id, spec] of Object.entries(registry.domains ?? {})) {
    const keywords = dedupeLower(namesOfHint(spec.match?.keywords))
    const paths = dedupeLower(namesOfHint(spec.match?.paths))
    if (keywords.length === 0 && paths.length === 0) continue
    out.set(id, { id, repos: [], paths, hosts: [], keywords })
  }
  return out
}

/** One domain, with every list resolved to an array. */
export interface NormalizedDomain {
  readonly rules?: string
  readonly rulesBrief?: string
  readonly rulesNudge?: string
  readonly skills: readonly string[]
  readonly conditionalInstructions: readonly TargetInstructionSpec[]
  readonly match?: TargetMatchHints
  /** The environments the craft domain belongs to; empty means every machine. */
  readonly env?: readonly string[]
}

/** Resolve the parts of a domain, so that a caller never has to guess at the defaults. */
export function normalizeDomain(spec: DomainSpec): NormalizedDomain {
  return {
    rules: spec.rules,
    rulesBrief: spec.rulesBrief,
    rulesNudge: spec.rulesNudge,
    skills: dedupeStrings(spec.skills ?? []),
    conditionalInstructions: spec.conditionalInstructions ?? [],
    match: spec.match,
    env: spec.env,
  }
}

/**
 * Synthesize a Layer 2 LLM description from Layer 1 signals, skills, MCP servers,
 * and any existing hand-written description.
 */
export function synthesizeTargetDescription(
  id: string,
  spec: TargetSpec,
  signals: ExtractedTargetSignals,
): string {
  const develop = normalizeTargetScopes(spec).develop
  const parts: string[] = []
  if (spec.description?.trim()) parts.push(spec.description.trim())
  const signalBits: string[] = []
  if (signals.repos.length > 0) signalBits.push(`repos: ${signals.repos.join(", ")}`)
  if (signals.paths.length > 0) signalBits.push(`paths: ${signals.paths.join(", ")}`)
  if (signals.hosts.length > 0) signalBits.push(`hosts: ${signals.hosts.join(", ")}`)
  if (signals.keywords.length > 0) signalBits.push(`keywords: ${signals.keywords.join(", ")}`)
  if (develop.skills.length > 0) signalBits.push(`skills: ${develop.skills.join(", ")}`)
  if (develop.mcpServers.length > 0) {
    signalBits.push(`mcp: ${develop.mcpServers.map((m) => m.name).join(", ")}`)
  }
  if (signalBits.length > 0) {
    parts.push(`[signals: ${signalBits.join(" | ")}]`)
  }
  return parts.length > 0 ? parts.join(" ") : `Work related to ${id}.`
}

export function buildTargetCatalogForLlm(
  registry: TargetRegistry,
  signalsByTarget: Map<string, ExtractedTargetSignals>,
): string {
  const entries = Object.entries(registry.targets ?? {})
  if (entries.length === 0) return "- (none)"
  return entries
    .map(([id, spec]) => {
      const sig = signalsByTarget.get(id) ?? extractTargetSignals(id, spec)
      return `- ${id}: ${synthesizeTargetDescription(id, spec, sig)}`
    })
    .join("\n")
}

/** One scope of a project handbook, with every list resolved to an array. */
export type NormalizedTargetScope = Required<Pick<TargetScopeSpec, "skills" | "conditionalInstructions" | "mcpServers">> & {
  /** The name of the scope, when it carries one. */
  readonly name?: string
  readonly rules?: string
  readonly rulesBrief?: string
  readonly rulesNudge?: string
  readonly match?: TargetMatchHints
  /** The environments the scope belongs to; empty means every machine. */
  readonly env?: readonly string[]
}

/** The `develop` and `use` scopes of a project handbook, both resolved. */
export interface NormalizedTargetScopes {
  readonly develop: NormalizedTargetScope
  readonly use?: NormalizedTargetScope
}

function dedupeStrings(items: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of items) {
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out
}

/**
 * Resolve the `develop` and `use` scopes of a project handbook.
 *
 * A target that declares no `scopes` at all is the legacy form: its flat `rules`, `skills`,
 * `conditionalInstructions`, `mcpServers` and `match` are the `develop` scope, and it has no `use` scope. That
 * is what keeps every existing configuration working exactly as before.
 *
 * A target that declares `scopes.develop` replaces the flat fields of the `develop` scope
 * one by one — a field the scope does not name falls back to the flat one — so a scope
 * never has to repeat what the target already says.
 */
export function normalizeTargetScopes(spec: TargetSpec): NormalizedTargetScopes {
  const develop = spec.scopes?.develop
  const use = spec.scopes?.use

  const developSkills = dedupeStrings([
    ...(develop?.skills ?? []),
    // The flat skills only count when the scope does not name its own: a scope that names
    // skills says exactly which ones it carries.
    ...(develop?.skills === undefined ? (spec.skills ?? []) : []),
  ])

  const normalizedDevelop: NormalizedTargetScope = {
    name: develop?.name,
    env: develop?.env ?? spec.env,
    rules: develop?.rules ?? spec.rules,
    rulesBrief: develop?.rulesBrief ?? spec.rulesBrief,
    rulesNudge: develop?.rulesNudge ?? spec.rulesNudge,
    skills: developSkills,
    conditionalInstructions: develop?.conditionalInstructions ?? spec.conditionalInstructions ?? [],
    mcpServers: develop?.mcpServers ?? spec.mcpServers ?? [],
    match: develop?.match ?? spec.match,
  }

  if (!use) return { develop: normalizedDevelop }

  const normalizedUse: NormalizedTargetScope = {
    name: use.name,
    env: use.env ?? spec.env,
    rules: use.rules,
    rulesBrief: use.rulesBrief,
    rulesNudge: use.rulesNudge,
    skills: dedupeStrings(use.skills ?? []),
    conditionalInstructions: use.conditionalInstructions ?? [],
    mcpServers: use.mcpServers ?? [],
    match: use.match,
  }

  return { develop: normalizedDevelop, use: normalizedUse }
}

/** Whether a scope has something to deliver: a rule, a skill, a conditional instruction or an MCP server. */
function deliversSomething(scope: NormalizedTargetScope | undefined): boolean {
  if (!scope) return false
  const { rules, skills, conditionalInstructions, mcpServers } = scope
  return Boolean(rules) || skills.length + conditionalInstructions.length + mcpServers.length > 0
}

/** Whether a project has a handbook to deliver. */
export function hasProjectHandbook(spec: TargetSpec): boolean {
  return deliversSomething(normalizeTargetScopes(spec).develop)
}

/** Whether a project has a usage manual to deliver. */
export function hasUsageManual(spec: TargetSpec): boolean {
  return deliversSomething(normalizeTargetScopes(spec).use)
}
