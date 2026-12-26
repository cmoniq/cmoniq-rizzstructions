/**
 * The preview of a session: which skills come at once, and which ones wait for their situation.
 *
 * The preview is a calculation, not a change: the developer sees what the context of a session
 * would hold before an agent pays for it in attention.
 */
import { estimateTokens } from "../core/prompt.js"
import { resolveSessionSkill } from "../skills/registry.js"
import {
  readSessionSkillBody,
  sessionSkillScopes,
  waitingSkillsOf,
} from "../skills/session.js"
import type { WaitingSkill } from "../skills/skill-list.js"
import type { SkillScope } from "../skills/types.js"
import type { TargetRegistry } from "../targets/types.js"
import { resolveScopes, type ScopeInput } from "../targets/scopes.js"

/** What the preview says about one skill that comes at once. */
export interface PreviewSkill {
  readonly id: string
  readonly scope: SkillScope
  readonly priority: string
  /** The length of the full form, in tokens. */
  readonly tokens: number
}

/** The whole preview of a session. */
export interface SkillsPreview {
  /** The project handbooks the session works on. */
  readonly handbooks: readonly string[]
  readonly use: readonly string[]
  readonly domains: readonly string[]
  /** The skills that come in full with the first message. */
  readonly skills: readonly PreviewSkill[]
  /** The skills that the scopes only list: each one comes when its trigger answers to the work. */
  readonly waiting: readonly WaitingSkill[]
}

/** The preview of the session an example leads to. */
export function previewSessionSkills(
  configDir: string,
  registry: TargetRegistry,
  input: ScopeInput,
): SkillsPreview {
  const scopes = resolveScopes(registry, configDir, input)
  const ids = {
    handbooks: scopes.handbooks.map((handbook) => handbook.id),
    useTargets: scopes.useTargets.map((use) => use.id),
    domains: scopes.domains.map((domain) => domain.id),
  }
  return {
    handbooks: ids.handbooks,
    use: ids.useTargets,
    domains: ids.domains,
    skills: sessionSkillScopes(registry, ids).map(({ id, scope }) => {
      const skill = resolveSessionSkill(id, registry.skills?.[id], readSessionSkillBody(configDir, id, scope))
      return { id, scope, priority: skill.priority, tokens: estimateTokens(skill.forms.full) }
    }),
    waiting: waitingSkillsOf(registry, ids),
  }
}
