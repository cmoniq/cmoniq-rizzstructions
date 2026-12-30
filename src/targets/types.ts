import type {
  FollowUpCheck,
  PromptCondition,
  PromptForms,
  PromptPriority,
  PromptTrigger,
  PromptUntil,
  SituationCheck,
} from "../core/prompt.js"
import type { InstructionEvent, InstructionSurface } from "../core/types.js"
import type { SkillRegistryEntry } from "../skills/types.js"

export type TargetColourToken = "info" | "error" | "warning" | "success" | "accent" | "base"

export interface McpServerSpec {
  readonly name: string
  readonly command: readonly string[]
  readonly environment?: Readonly<Record<string, string>>
  /** Environment variables whose values come from repo-relative secret files. */
  readonly secretEnvironment?: Readonly<Record<string, string>>
}

/**
 * Human-friendly deterministic match hints for Layer 1 identification.
 * Plain strings (case-insensitive substring / path-segment matching); no complex regex required.
 */
export interface TargetMatchHints {
  /** Git repo names or remote substrings (e.g. "web-app", "billing-"). */
  readonly repos?: readonly string[]
  /** Directory or file path fragments (e.g. "packages/api/src"). */
  readonly paths?: readonly string[]
  /** Server hostnames or IPs (e.g. "10.0.0.10", "staging-box", "api.example.com"). */
  readonly hosts?: readonly string[]
  /** Domain keywords (2+ matches or combined with other signals wins deterministically). */
  readonly keywords?: readonly string[]
  /** Only in a `use` scope: the programs of the project, by the name a shell calls (e.g. "wrangler"). */
  readonly commands?: readonly string[]
  /** Only in a `use` scope: MCP servers of the project that another place registers; the own `mcpServers` count anyway. */
  readonly mcpServers?: readonly string[]
}

/** The activation window of a conditional instruction of the registry. */
export type TargetInstructionTrigger = PromptTrigger

/** A command, a path or a written text as it occurs in the project, at which a conditional instruction has to arrive. */
export interface InstructionExample {
  readonly command?: string
  readonly path?: string
  /** A text that a tool call writes into a file. */
  readonly text?: string
}

/** Declarative per-target conditional instruction injection. */
export interface TargetInstructionSpec {
  readonly id: string
  readonly label: string
  readonly purpose?: string
  readonly surface?: InstructionSurface
  readonly enabled?: boolean
  /** The events the prompt speaks on. */
  readonly on: InstructionEvent | readonly InstructionEvent[]
  /** The priority of the prompt: which prompt comes first when an event has no room for every one. */
  readonly priority?: PromptPriority
  /** The activation window of the prompt: it starts inactive and waits for its condition. */
  readonly trigger?: TargetInstructionTrigger
  /** The end of the activation window of the prompt. */
  readonly until?: PromptUntil
  /** Optional history-observable condition proving the follow-up action was carried out. */
  readonly followUpCheck?: FollowUpCheck
  /** Optional history-observable condition showing that the situation occurred. */
  readonly situationCheck?: SituationCheck
  /** The command, the path or the written text with which `rizzstructions onboard --check` tries the conditional instruction. */
  readonly example?: InstructionExample
  /** The file of the project from which the forms are quoted word for word, relative to the project directory. */
  readonly quotedFrom?: string
  /** Why every change at the place of a quoted rule needs the rule; an answer for `rizzstructions onboard --check`, not for an agent at work. */
  readonly reason?: string
  /** The environments the prompt belongs to (for example `wsl`). */
  readonly env?: readonly string[]
  /** The three required forms of the prompt (full, brief, and nudge). */
  readonly forms: PromptForms
}

/** Why no rule was taken from a section of a rule file, or from the rule files of a folder. */
export interface RuleFileReason {
  /** The file or the folder, relative to the project directory. */
  readonly file: string
  /** The heading of the section; a folder and a file without a heading have none. */
  readonly section?: string
  readonly reason: string
}

/** Why no rule of the project belongs to a file, a folder or a command. An entry names one of them. */
export interface PlaceReason {
  /** The file or the folder, relative to the project directory. */
  readonly path?: string
  readonly command?: string
  readonly reason: string
}

export interface TargetSpec {
  readonly description?: string
  readonly colour?: TargetColourToken
  /** The environments this target belongs to (for example `wsl`); empty means every machine. */
  readonly env?: readonly string[]
  /** Path to target AGENTS.md relative to global config dir. */
  readonly rules?: string
  /** Brief form of the target's rules prompt. */
  readonly rulesBrief?: string
  /** Nudge form of the target's rules prompt. */
  readonly rulesNudge?: string
  /** Skill ids under `targets/<target>/skills/<id>/SKILL.md`. */
  readonly skills?: readonly string[]
  readonly mcpServers?: readonly McpServerSpec[]
  /** Optional Layer 1 deterministic match hints (also auto-extracted from description/rules/skills/MCP). */
  readonly match?: TargetMatchHints
  /** Target-specific conditional instruction injections (active only when this target is loaded). */
  readonly conditionalInstructions?: readonly TargetInstructionSpec[]
  /** The sections of the rule files from which no rule was taken; a rule that was taken is a conditional instruction. */
  readonly ruleFiles?: readonly (RuleFileReason | PlaceReason)[]
  /**
   * The `develop` / `use` split of this target.
   *
   * A project takes part in a session in two ways: it is *worked on* (`develop`, its project handbook, at most
   * one per session) and it is *used* (`use`, its usage manual, as many as needed). The
   * flat `rules`/`skills`/`conditionalInstructions`/`mcpServers`/`match` above stay the legacy form of the
   * `develop` scope, so a target that knows nothing about scopes keeps working unchanged.
   */
  readonly scopes?: TargetScopesConfig
  /**
   * The domains this project handbook brings with it.
   *
   * A domain is an overlay that crosses project boundaries (the craft of a web interface,
   * the craft of a game). A project handbook that names domains brings them along while it is worked on:
   * they sit beside the `develop` scope and the `use` overlays, and they never take the
   * place of either.
   */
  readonly domains?: readonly string[]
}

/**
 * One domain: rules and skills that several projects share.
 *
 * A domain is not a project and not a project handbook. It is a layer of craft that a
 * session can wear while it works, whatever project the work belongs to — which is why it
 * lives in its own `domains/` folder and is declared apart from the project handbooks.
 */
export interface DomainSpec {
  /** The environments this craft domain belongs to (for example `wsl`); empty means every machine. */
  readonly env?: readonly string[]
  /** What the domain is for, in one sentence. */
  readonly description?: string
  /** Path to the domain's rules markdown, relative to the global config dir. */
  readonly rules?: string
  /** Brief form of the domain's rules prompt. */
  readonly rulesBrief?: string
  /** Nudge form of the domain's rules prompt. */
  readonly rulesNudge?: string
  /** Skill ids under `domains/<domain>/skills/<id>/SKILL.md` (or the shared skills). */
  readonly skills?: readonly string[]
  /**
   * The hints that let the domain be activated by the work itself.
   *
   * A domain without hints is never activated by a signal — it waits for the user to name it.
   */
  readonly match?: TargetMatchHints
  /** Conditional instructions active while the domain is one of the overlays of the session. */
  readonly conditionalInstructions?: readonly TargetInstructionSpec[]
}

/** The two ways a project handbook can take part in a session. */
export type TargetScopeKind = "develop" | "use"

/** One scope of a project handbook: what it contributes while it is active. */
export interface TargetScopeSpec {
  /** The environments this scope belongs to (for example `wsl`); empty means every machine. */
  readonly env?: readonly string[]
  /**
   * The name of the scope, the word that names it in the command that switches it on.
   *
   * A named scope is addressed by its name: the `use` scope of backend is named `api`, so
   * `use backend api` reaches the API MCP server and `use backend` alone does not.
   * A scope without a name is addressed by its project handbook alone (`use docs`).
   */
  readonly name?: string
  /** Path to scope rules markdown relative to global config dir (e.g. "targets/docs/AGENTS.md" or "targets/docs/USE.md"). */
  readonly rules?: string
  /** Brief form of this scope's rules prompt. */
  readonly rulesBrief?: string
  /** Nudge form of this scope's rules prompt. */
  readonly rulesNudge?: string
  /** Skill ids under `targets/<target>/skills/<id>/SKILL.md` (or shared skills). */
  readonly skills?: readonly string[]
  /** Conditional instructions active when this scope is loaded. */
  readonly conditionalInstructions?: readonly TargetInstructionSpec[]
  /** Optional MCP servers needed when this scope is active. */
  readonly mcpServers?: readonly McpServerSpec[]
  /** Optional match hints specific to this scope (e.g. `use` invocation phrases). */
  readonly match?: TargetMatchHints
}

/** The `develop` and `use` scopes of a project handbook. */
export interface TargetScopesConfig {
  readonly develop?: TargetScopeSpec
  readonly use?: TargetScopeSpec
}

/** One general reminder section (always-on long & optional condensed short form). */
/**
 * A general reminder: an instruction that holds in every session, from its situation on.
 *
 * The reminder is a prompt like every other one: it has three forms and a priority.
 * The old `long` text is the brief of the reminder, the old `short` text its nudge.
 */
export interface GeneralReminderSpec {
  readonly id: string
  readonly title: string
  readonly enabled?: boolean
  /** The priority of the reminder. */
  readonly priority?: PromptPriority
  /**
   * When the work needs the reminder: the end of the sentence "You need it when ...". A reminder
   * without a situation belongs to every session.
   */
  readonly situation?: string
  /** The conditions that show that the situation begins; one that matches is enough. */
  readonly triggers?: readonly PromptCondition[]
  /** Optional history-observable condition proving the follow-up action was carried out. */
  readonly followUpCheck?: FollowUpCheck
  /** Optional history-observable condition showing that the situation occurred. */
  readonly situationCheck?: SituationCheck
  /** The three required forms of the reminder (full, brief, and nudge). */
  readonly forms: PromptForms
}

export interface TargetRegistry {
  /** Settings of earlier versions: nothing reads them, and the doctor names each one. */
  readonly attention?: Readonly<Record<string, unknown>>
  /**
   * What the registry says about the skills: the priority of each of them, the conditions on
   * the work under which they are needed now, and the forms beside the body of the skill.
   */
  readonly skills?: Readonly<Record<string, SkillRegistryEntry>>
  readonly general?: {
    readonly description?: string
    readonly alwaysSkills?: readonly string[]
    /**
     * The skills of the general layer that join a session when the work calls for them.
     *
     * They are not in every session: such a skill belongs to the session from the moment one of
     * its triggers answers to the work of the session, and it stays for the rest of the session.
     */
    readonly skills?: readonly string[]
    readonly reminders?: readonly GeneralReminderSpec[]
    /** Conditional instructions of the general layer: they hold in every session. */
    readonly conditionalInstructions?: readonly TargetInstructionSpec[]
  }
  readonly targets?: Readonly<Record<string, TargetSpec>>
  /**
   * The domains of the workspace.
   *
   * They stand beside the project handbooks, not among them: a domain is never a project and never
   * occupies the place of the one project handbook a session works on.
   */
  readonly domains?: Readonly<Record<string, DomainSpec>>
  /**
   * Reusable named focus profiles: each profile maps a name to a non-empty list of valid abilities.
   */
  readonly focusProfiles?: Readonly<Record<string, readonly string[]>>
}

export interface ExtractedTargetSignals {
  readonly id: string
  readonly repos: readonly string[]
  readonly paths: readonly string[]
  readonly hosts: readonly string[]
  readonly keywords: readonly string[]
}

export interface TargetScoreBreakdown {
  readonly id: string
  readonly score: number
  readonly reasons: readonly string[]
}

export interface TargetIdentificationResult {
  readonly target: string
  readonly layer: "deterministic" | "llm" | "fallback"
  readonly confidence: number
  readonly phrase?: string
  readonly reason: string
  readonly unmatched?: boolean
  readonly scores?: readonly TargetScoreBreakdown[]
  /** Optional Layer 2 LLM-classified cross-project domain overlays. */
  readonly domains?: readonly { readonly id: string; readonly confidence: number }[]
  /**
   * The project handbooks that are active, named by their ids.
   *
   * A session carries the handbook of the repository that is worked on and the handbook of one
   * project nested in that repository.
   */
  readonly handbooks?: readonly string[]
  /** The handbooks that competed with the active ones and lost. */
  readonly competitors?: readonly CompetingHandbook[]
}

/**
 * Why a project handbook is active in a session.
 *
 * `repo` is the handbook of the repository that is worked on, `nested` the handbook of one
 * project inside that repository.
 */
export type HandbookRole = "repo" | "nested"

/**
 * One project handbook of a session, with the reason why it joined.
 */
export interface JoinedHandbook {
  readonly id: string
  readonly role: HandbookRole
  readonly score: number
  readonly reasons: readonly string[]
}

/**
 * One project handbook that did not join a session, with the reason why it stayed out.
 */
export interface CompetingHandbook {
  readonly id: string
  readonly score: number
  readonly reasons: readonly string[]
  readonly why: string
}

/**
 * One `use` overlay that is active in a session.
 *
 * A `use` scope is a usage manual: it sits beside the `develop` project handbook
 * and adds its rules, its skills and its conditional instructions without taking the place of anything.
 */
export interface ActiveUseScope {
  /** The id of the project handbook whose `use` scope is active. */
  readonly id: string
  /**
   * The name of the active scope, when it carries one.
   *
   * The name is what tells two scopes of the same project handbook apart; without it the project handbook id is all there
   * is to say.
   */
  readonly name?: string
  /** The skills the `use` scope contributes. */
  readonly skills: readonly string[]
  /** The rules file of the `use` scope, relative to the global config dir. */
  readonly rules?: string
}

/** Live target state stored in the shared `RizzstructionsEngine` hub under namespace `"target"`. */
export interface TargetSessionSnapshot {
  /**
   * The project handbooks of this session, named by their ids.
   *
   * A session carries the handbook of the repository that is worked on and the handbook of one
   * project nested in that repository; the list is empty when no handbook fits the work.
   */
  readonly handbooks: readonly string[]
  readonly derived: boolean
  readonly unmatched: boolean
  readonly skills: readonly string[]
  readonly lastPrompt: string
  /**
   * The `use` overlays of this session.
   *
   * The overlays are not locked to a number: a session may carry as many usage manuals as the
   * work needs, and each of them keeps its own place.
   */
  readonly useTargets?: readonly ActiveUseScope[]
  /**
   * The domains that are active in this session.
   *
   * They are overlays like the `use` scopes, but they cross the projects: a session wears
   * the craft of a web interface beside the project handbook it works on, without giving the project handbook up.
   */
  readonly activeDomains?: readonly ActiveDomainScope[]
}

/**
 * One domain that is active in a session.
 */
export interface ActiveDomainScope {
  /** The id of the domain. */
  readonly id: string
  /** What made the domain active: the project handbook brought it, the work matched it, or Layer 2 LLM classified it. */
  readonly source: "project" | "match" | "llm"
  /** The rules file of the domain, relative to the global config dir. */
  readonly rules?: string
  /** The skills the domain contributes. */
  readonly skills: readonly string[]
}
