import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { matchesEnvFilter, resolvePromptForms, type PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import { normalizeDomain, normalizeTargetScopes } from "./registry.js"
import type { TargetRegistry, TargetSessionSnapshot } from "./types.js"
import { handbookActive } from "./join.js"
import { focusAllowsScope } from "../core/focus.js"

/** The owner of the prompts of the rules. */
const RULE_OWNER = "project-handbooks"

/** The priority of the rules of a scope: they hold for as long as the scope holds. */
const RULE_PRIORITY: PromptPriority = "high"

/** The rule files that were read, with the moment they were read. */
const fileCache = new Map<string, { readonly mtimeMs: number; readonly content: string }>()

/**
 * The content of a rule file of the registry.
 *
 * The file is read again when it changed on the disk: the rules of a session have to be the
 * rules that are on the disk, not the ones that were there when the session began.
 */
function readRuleFile(configDir: string, relative: string): string {
  const path = join(configDir, relative)
  try {
    const stat = statSync(path)
    const cached = fileCache.get(path)
    if (cached && cached.mtimeMs === stat.mtimeMs) return cached.content
    const content = readFileSync(path, "utf8")
    fileCache.set(path, { mtimeMs: stat.mtimeMs, content })
    return content
  } catch {
    return ""
  }
}

/**
 * Build the validated three-form render payload for a scope's rules file.
 *
 * Returns `undefined` when the markdown file itself is absent on disk; otherwise enforces
 * that `full` (file content), `brief` (`rulesBrief`), and `nudge` (`rulesNudge`) are all
 * present with no silent fallback.
 */
function renderRuleForms(
  configDir: string,
  rulesPath: string,
  brief: string | undefined,
  nudge: string | undefined,
  ruleId: string,
) {
  const full = readRuleFile(configDir, rulesPath)
  if (!full.trim()) return undefined
  return { forms: resolvePromptForms({ full, brief, nudge }, ruleId) }
}

/**
 * Compile project handbook, usage manual, and craft domain rule files into prompts.
 *
 * Every rule prompt defines its full form in the rules markdown file and its brief and
 * nudge forms in `rulesBrief` / `rulesNudge` on the scope or domain.
 */
export function compileRulePrompts(
  registry: TargetRegistry | undefined,
  configDir: string,
  owner = RULE_OWNER,
  machineEnv: readonly string[] = [],
): ConditionalInstruction[] {
  if (!registry) return []
  const compiled: ConditionalInstruction[] = []

  for (const [targetId, spec] of Object.entries(registry.targets ?? {})) {
    const scopes = normalizeTargetScopes(spec)
    // A scope that does not belong to this machine carries no rule of its own.
    const develop = matchesEnvFilter(scopes.develop.env ?? spec.env, machineEnv)
      ? scopes.develop.rules
      : undefined
    if (develop) {
      const ruleId = `rule:target:${targetId}`
      compiled.push({
        id: ruleId,
        owner,
        scope: `target:${targetId}`,
        label: `project handbook (${targetId})`,
        purpose: "The rules of the project the session works on.",
        on: ["prompt", "tool.after", "compaction"],
        priority: RULE_PRIORITY,
        cadence: { kind: "budgeted" },
        until: "scope-end",
        render: () => renderRuleForms(configDir, develop, scopes.develop.rulesBrief, scopes.develop.rulesNudge, ruleId),
        when: (ctx) => handbookActive(ctx.state<TargetSessionSnapshot>("target"), targetId),
      })
    }
    const use = matchesEnvFilter(scopes.use?.env ?? spec.env, machineEnv) ? scopes.use?.rules : undefined
    if (use) {
      const ruleId = `rule:use:${targetId}`
      compiled.push({
        id: ruleId,
        owner,
        scope: `target:${targetId}:use`,
        label: `usage manual (${targetId})`,
        purpose: "The manual of the project the session uses.",
        on: ["prompt", "tool.after", "compaction"],
        priority: RULE_PRIORITY,
        cadence: { kind: "budgeted" },
        until: "scope-end",
        render: () => renderRuleForms(configDir, use, scopes.use?.rulesBrief, scopes.use?.rulesNudge, ruleId),
        when: (ctx) =>
          Boolean(ctx.state<TargetSessionSnapshot>("target")?.useTargets?.some((entry) => entry.id === targetId)),
      })
    }
  }

  for (const [domainId, spec] of Object.entries(registry.domains ?? {})) {
    if (!matchesEnvFilter(spec.env, machineEnv)) continue
    const domain = normalizeDomain(spec)
    if (!domain.rules) continue
    const ruleId = `rule:domain:${domainId}`
    compiled.push({
      id: ruleId,
      owner,
      scope: `domain:${domainId}`,
      label: `craft domain (${domainId})`,
      purpose: "The craft of the domain the session works in.",
      on: ["prompt", "tool.after", "compaction"],
      priority: RULE_PRIORITY,
      cadence: { kind: "budgeted" },
      until: "scope-end",
      render: () => renderRuleForms(configDir, domain.rules!, domain.rulesBrief, domain.rulesNudge, ruleId),
      when: (ctx) =>
        focusAllowsScope(ctx, `domain:${domainId}`) &&
        Boolean(ctx.state<TargetSessionSnapshot>("target")?.activeDomains?.some((entry) => entry.id === domainId)),
    })
  }

  return compiled
}
