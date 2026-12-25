import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { estimateTokens, resolvePromptForms } from "../core/prompt.js"
import { readSkill } from "../targets/helpers.js"
import {
  DEFAULT_SKILL_PRIORITY,
  type AttentionBudget,
  type SessionSkill,
  type SkillForms,
  type SkillPriority,
  type SkillRegistryEntry,
  type SkillScope,
} from "./types.js"

/**
 * The folder general-layer skill bodies live in, beside `targets.json`.
 *
 * Mirrors `domains/<id>/skills/` and `targets/<id>/skills/` so the playbook layout matches
 * the three layers of `targets.json` (`general`, `domains`, `targets`).
 */
export const SKILL_STORE_DIR = "general/skills"

/** The body of a skill, as it is stored on disk. */
export interface SkillBody {
  /** The file the body was read from. */
  readonly path: string
  readonly name: string
  readonly description: string
  /** The body of the skill: everything after the front matter. */
  readonly content: string
}

/**
 * The length of a text in tokens.
 *
 * The cheap estimate of four characters per token is good enough to pace the forms: the
 * budget is a rate, not a bill.
 */
export { estimateTokens } from "../core/prompt.js"

/** The entries the registry holds about the skills. */
export function readSkillEntries(
  registry: { readonly skills?: Readonly<Record<string, SkillRegistryEntry>> } | undefined,
): Record<string, SkillRegistryEntry> {
  return { ...(registry?.skills ?? {}) }
}

/**
 * The budget with every number made explicit.
 *
 * A setting of the registry replaces the default it names; a setting that names nothing keeps
 * the default approved for the attention budget.
 */
export { normalizeAttentionBudget } from "../core/budget.js"

/**
 * The file a skill lives in.
 *
 * The store of the general layer is the one place a skill of that layer is read from: the
 * bodies were moved out of the folder the hosts scan, so that a skill is never pulled.
 */
export function skillBodyCandidates(
  configDir: string,
  id: string,
  scope: SkillScope = { kind: "general" },
): string[] {
  if (scope.kind === "target") {
    return [join(configDir, "targets", scope.owner, "skills", id, "SKILL.md")]
  }
  if (scope.kind === "domain") {
    return [join(configDir, "domains", scope.owner, "skills", id, "SKILL.md")]
  }
  return [join(configDir, SKILL_STORE_DIR, id, "SKILL.md")]
}

/** The body of a skill, read from the first place that holds it. */
export function readSkillBody(
  configDir: string,
  id: string,
  scope: SkillScope = { kind: "general" },
): SkillBody | undefined {
  for (const path of skillBodyCandidates(configDir, id, scope)) {
    if (!existsSync(path)) continue
    const skill = readSkill(path)
    if (!skill) continue
    return { path, name: skill.name, description: skill.description, content: skill.content }
  }
  return undefined
}

/**
 * The names of the folders inside a folder.
 *
 * The folders of the disk are the truth about the scopes of the playbook: a scope that the
 * registry does not name still holds the bodies of its skills.
 */
export function subdirectoryNames(dir: string): string[] {
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

/**
 * Every place the body of a skill may live, in the file system.
 *
 * The folders of the project handbooks and of the domains are read from the disk, so that a
 * body no registry names is found as well.
 */
export function allSkillFilePaths(configDir: string, id: string): string[] {
  const out = [join(configDir, SKILL_STORE_DIR, id, "SKILL.md")]
  for (const owner of subdirectoryNames(join(configDir, "targets"))) {
    out.push(join(configDir, "targets", owner, "skills", id, "SKILL.md"))
  }
  for (const owner of subdirectoryNames(join(configDir, "domains"))) {
    out.push(join(configDir, "domains", owner, "skills", id, "SKILL.md"))
  }
  return out
}

/**
 * Resolve and validate the three required forms of a skill without silent fallbacks.
 *
 * `full` comes from the skill body on disk, while `brief` and `nudge` come from the
 * skill's registry entry. Missing or blank forms throw `PromptFormValidationError`.
 */
export function resolveSkillForms(
  entry: SkillRegistryEntry | undefined,
  body: SkillBody | undefined,
  skillId?: string,
): SkillForms {
  const label = skillId ? `skill:${skillId}` : "skill"
  return resolvePromptForms(
    {
      full: body?.content,
      brief: entry?.brief,
      nudge: entry?.nudge,
    },
    label,
  )
}

/**
 * A skill of a session, with everything the scheduler needs to pace it.
 *
 * The weight comes from the budget: the priority is a name, the budget says what it is worth
 * against the other skills of the session.
 */
export function resolveSessionSkill(
  id: string,
  entry: SkillRegistryEntry | undefined,
  body: SkillBody | undefined,
  budget: AttentionBudget,
): SessionSkill {
  const priority: SkillPriority = entry?.priority ?? DEFAULT_SKILL_PRIORITY
  const forms = resolveSkillForms(entry, body, id)
  return {
    id,
    priority,
    weight: budget.priorityWeights[priority],
    triggers: entry?.triggers ?? [],
    forms,
    lengths: {
      full: estimateTokens(forms.full),
      brief: estimateTokens(forms.brief),
      nudge: estimateTokens(forms.nudge),
    },
    ...(body ? { path: body.path } : {}),
  }
}
