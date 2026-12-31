import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { matchesEnvFilter, resolvePromptForms, type PromptPriority } from "../core/prompt.js"
import type { ConditionalInstruction } from "../core/types.js"
import { renderSkillList, renderSkillNames, waitingSkills, type WaitingSkill } from "../skills/skill-list.js"
import { normalizeDomain, normalizeTargetScopes } from "./registry.js"
import { scopesOfSession } from "./session-scopes.js"
import type { TargetRegistry } from "./types.js"

/** The owner of the prompts of the rules. */
const RULE_OWNER = "project-handbooks"

/** The priority of the rules of a scope: they hold for as long as the scope holds. */
const RULE_PRIORITY: PromptPriority = "high"

/** The rule files that were read, with the moment and byte size they were read at. */
const fileCache = new Map<string, { readonly mtimeMs: number; readonly size: number; readonly content: string }>()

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
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.content
    const content = readFileSync(path, "utf8")
    fileCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, content })
    return content
  } catch {
    return ""
  }
}

/** What a scope says when it becomes active: its rules and the skills that wait for their situation. */
interface ScopeText {
  /** The file of the rules, below the folder of the playbook. */
  readonly rules?: string
  readonly rulesBrief?: string
  readonly rulesNudge?: string
  readonly waiting: readonly WaitingSkill[]
}

/** Whether a scope has anything to say: a usage manual may hold skills and no rules. */
function hasText(text: ScopeText): boolean {
  return Boolean(text.rules) || text.waiting.length > 0
}

/**
 * Build the validated three-form render payload for the rules of a scope and the list of its skills.
 *
 * The full form carries the list with the situation of every skill that waits, the brief form
 * their names. Returns `undefined` when the scope says nothing: the markdown file is absent on
 * disk and no skill waits. For a file with content it enforces that `full` (file content),
 * `brief` (`rulesBrief`), and `nudge` (`rulesNudge`) are all present with no silent fallback.
 */
function renderScopeForms(configDir: string, text: ScopeText, ruleId: string) {
  const { waiting, rulesBrief: brief, rulesNudge: nudge } = text
  const rules = text.rules ? readRuleFile(configDir, text.rules) : ""
  if (waiting.length === 0) {
    return rules.trim() ? { forms: resolvePromptForms({ full: rules, brief, nudge }, ruleId) } : undefined
  }
  const list = renderSkillList(waiting)
  const names = renderSkillNames(waiting)
  if (!rules.trim()) return { forms: { full: list, brief: names, nudge: names } }
  const forms = resolvePromptForms({ full: rules, brief, nudge }, ruleId)
  return { forms: { ...forms, full: `${forms.full.trimEnd()}\n\n${list}`, brief: `${forms.brief} ${names}` } }
}

/** The file that holds the rules of a scope, when it has one. */
function ruleSource(configDir: string, { rules }: ScopeText): { readonly source?: string } {
  return rules ? { source: join(configDir, rules) } : {}
}

/**
 * Compile project handbook, usage manual, and craft domain rule files into prompts.
 *
 * Every rule prompt defines its full form in the rules markdown file and its brief and
 * nudge forms in `rulesBrief` / `rulesNudge` on the scope or domain. The prompt also names the
 * skills of the scope that wait for their situation.
 */
export function compileRulePrompts(
  registry: TargetRegistry | undefined,
  configDir: string,
  owner = RULE_OWNER,
  machineEnv: readonly string[] = [],
): ConditionalInstruction[] {
  if (!registry) return []
  const compiled: ConditionalInstruction[] = []
  const waitingOf = (ids: readonly string[] | undefined) => waitingSkills(ids ?? [], registry.skills)

  for (const [targetId, spec] of Object.entries(registry.targets ?? {})) {
    const scopes = normalizeTargetScopes(spec)
    // A scope that does not belong to this machine carries no rule of its own.
    const develop: ScopeText = { ...scopes.develop, waiting: waitingOf(scopes.develop.skills) }
    if (matchesEnvFilter(scopes.develop.env ?? spec.env, machineEnv) && hasText(develop)) {
      const ruleId = `rule:target:${targetId}`
      compiled.push({
        id: ruleId,
        owner,
        scope: `target:${targetId}`,
        label: `project handbook (${targetId})`,
        purpose: "The rules of the project the session works on.",
        on: ["prompt", "tool.after", "compaction"],
        priority: RULE_PRIORITY,
        until: "scope-end",
        ...ruleSource(configDir, develop),
        render: () => renderScopeForms(configDir, develop, ruleId),
        when: (ctx) => scopesOfSession(ctx).handbooks.includes(targetId),
      })
    }
    const use: ScopeText = { ...scopes.use, waiting: waitingOf(scopes.use?.skills) }
    if (matchesEnvFilter(scopes.use?.env ?? spec.env, machineEnv) && hasText(use)) {
      const ruleId = `rule:use:${targetId}`
      compiled.push({
        id: ruleId,
        owner,
        scope: `target:${targetId}:use`,
        label: `usage manual (${targetId})`,
        purpose: "The manual of the project the session uses.",
        on: ["prompt", "tool.after", "compaction"],
        priority: RULE_PRIORITY,
        until: "scope-end",
        ...ruleSource(configDir, use),
        render: () => renderScopeForms(configDir, use, ruleId),
        when: (ctx) => scopesOfSession(ctx).useTargets.includes(targetId),
      })
    }
  }

  for (const [domainId, spec] of Object.entries(registry.domains ?? {})) {
    if (!matchesEnvFilter(spec.env, machineEnv)) continue
    const domain = normalizeDomain(spec)
    const text: ScopeText = { ...domain, waiting: waitingOf(domain.skills) }
    if (!hasText(text)) continue
    const ruleId = `rule:domain:${domainId}`
    compiled.push({
      id: ruleId,
      owner,
      scope: `domain:${domainId}`,
      label: `craft domain (${domainId})`,
      purpose: "The craft of the domain the session works in.",
      on: ["prompt", "tool.after", "compaction"],
      priority: RULE_PRIORITY,
      until: "scope-end",
      ...ruleSource(configDir, text),
      render: () => renderScopeForms(configDir, text, ruleId),
      when: (ctx) => scopesOfSession(ctx).domains.includes(domainId),
    })
  }

  return compiled
}
