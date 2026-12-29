/**
 * The types of the skills of a session: what the registry says about them and the three forms
 * they come in.
 *
 * The module knows nothing of a host: the same types serve the OpenCode adapter, the Claude
 * Code adapter and the service, so that every program brings the skills the same way. The forms
 * and the priority are the ones of the unified prompt model, so that a skill is a prompt like
 * every other.
 */

import { PROMPT_FORM_KINDS, type FollowUpCheck, type PromptFormKind, type PromptPriority, type SituationCheck } from "../core/prompt.js"

/** The priority of a skill: which one comes first when an event has no room for every due text. */
export type SkillPriority = PromptPriority

/** The three forms of a skill, from the strongest to the weakest. */
export type SkillFormKind = PromptFormKind

/** The forms in the order of their strength. */
export const SKILL_FORM_KINDS = PROMPT_FORM_KINDS

/**
 * The condition on the work under which a skill is needed now.
 *
 * These are the `when` conditions of a conditional instruction, without the phase of the
 * request contract: that one belongs to the contract, not to the work.
 */
export interface SkillTrigger {
  /** The tools whose call the trigger answers to (e.g. ["edit", "write"]). */
  readonly tools?: readonly string[]
  /** The path fragments that make the trigger answer (case-insensitive). */
  readonly pathContains?: readonly string[]
  /** The regular expression a shell command has to match (case-insensitive). */
  readonly commandMatches?: string
  /** The regular expression the output of the command has to match (case-insensitive). */
  readonly outputMatches?: string
  /** The regular expression the prompt has to match (case-insensitive). */
  readonly promptMatches?: string
  /** The regular expression the agent's reading of an open request has to match (case-insensitive). */
  readonly requestMatches?: string
}

/** What the registry says about one skill. */
export interface SkillRegistryEntry {
  /** The priority of the skill against the other skills of the session (default: normal). */
  readonly priority?: SkillPriority
  /** The conditions on the work under which the skill is needed now. */
  readonly triggers?: readonly SkillTrigger[]
  /** Optional history-observable condition proving the follow-up action of the skill was carried out. */
  readonly followUpCheck?: FollowUpCheck
  /** Optional history-observable condition showing that the situation of the skill occurred. */
  readonly situationCheck?: SituationCheck
  /**
   * When the agent needs the skill: the end of the sentence "You need this skill when ...".
   *
   * The scope of a skill with triggers names the skill with these words before a trigger brings it.
   */
  readonly situation?: string
  /** The skill brief. Without it the full skill is the brief. */
  readonly brief?: string
  /** The skill nudge. Without it the description of the skill is the nudge. */
  readonly nudge?: string
}

/**
 * The place a skill belongs to: the general layer, a project handbook or a craft domain.
 *
 * The owner is part of the place: a project handbook and a domain name the one that owns
 * them, the general layer has no owner. A scope without its owner cannot be built, so that
 * no code has to invent an empty one.
 */
export type SkillScope =
  | { readonly kind: "general" }
  | { readonly kind: "target"; readonly owner: string; readonly role?: "develop" | "use" }
  | { readonly kind: "domain"; readonly owner: string }

/** The three texts of a skill. */
export interface SkillForms {
  /** The body of the skill: the whole procedure. */
  readonly full: string
  /** The short form of the skill. */
  readonly brief: string
  /** The one-line form of the skill. */
  readonly nudge: string
}

/** A skill of a session with its texts. */
export interface SessionSkill {
  readonly id: string
  readonly priority: SkillPriority
  readonly triggers: readonly SkillTrigger[]
  readonly forms: SkillForms
  /** The file that holds the full form. */
  readonly path?: string
}

/** The priority of a skill the registry does not name: the middle of the road. */
export const DEFAULT_SKILL_PRIORITY: SkillPriority = "normal"
