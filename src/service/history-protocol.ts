import type { PromptPriority } from "../core/prompt.js"

/**
 * The protocol of the injection history: the neutral record of what rizzstructions did.
 *
 * The record is the one shape every interface reads — the live view of a session, the time axis
 * of a heatmap, the swimlane of a timeline. It carries the state of the session and the
 * instructions that were delivered, and it stays neutral: the programs, the harnesses and the
 * interfaces read the same record, so that a new view needs no change of the service.
 */

/** The form of a prompt, as the history tells it. */
export type InjectionForm = "full" | "brief" | "nudge" | "notice"

/** Why a prompt spoke. */
export type InjectionReason = "activation" | "trigger" | "compaction" | "withdrawal"

/** Whether a prompt belongs to its scope or waits for its trigger. */
export type InjectionWindowState = "scope" | "triggered"

/** Whether a prompt came into the session or left it. */
export type InjectionTransitionKind = "activated" | "deactivated"

/** Why a prompt came into the session or left it. */
export type InjectionTransitionReason =
  | "scope"
  | "trigger"
  | "until"
  | "step-end"
  | "turn-end"
  | "when-false"
  | "focus"
  | "compaction"
  | "session-deleted"

/** The scopes of a session: the project handbooks, the usage manuals and the craft domains. */
export interface InjectionScopes {
  /** The project handbooks the work belongs to. */
  readonly projectHandbooks: readonly string[]
  /** The usage manuals that belong to the work. */
  readonly usageManuals: readonly string[]
  /** The craft domains that belong to the work. */
  readonly craftDomains: readonly string[]
}

/** A prompt that is active in the session. */
export interface InjectionActivePrompt {
  /** The id of the prompt. */
  readonly id: string
  /** The scope the prompt belongs to. */
  readonly scope?: string
  /** The priority of the prompt. */
  readonly priority: PromptPriority
  /** Whether the prompt belongs to its scope or waits for its trigger. */
  readonly windowState: InjectionWindowState
}

/** A prompt that came into the session or left it. */
export interface InjectionTransition {
  /** The id of the prompt. */
  readonly id: string
  /** Whether the prompt came or went. */
  readonly kind: InjectionTransitionKind
  /** Why the prompt came or went. */
  readonly reason: InjectionTransitionReason
  /** The action the prompt asks for after its trigger fired. */
  readonly followUpAction?: string
}

/** An instruction that was delivered. */
export interface InjectionDelivery {
  /** The id of the instruction. */
  readonly id: string
  /** The scope the instruction belongs to. */
  readonly scope?: string
  /** The form of the instruction. */
  readonly form: InjectionForm
  /** Why the instruction was delivered. */
  readonly reason: InjectionReason
  /** The size of the text of the instruction, in tokens. */
  readonly tokens: number
  /** The text of the instruction — left out when a view does not need it. */
  readonly text?: string
}

/** A prompt that failed or was refused in a step. */
export interface InjectionFailure {
  /** The id of the prompt. */
  readonly id: string
  /** Why the prompt failed or was refused. */
  readonly reason: string
}

/** The work of a step, as far as a view can use it. */
export interface InjectionWork {
  readonly tool?: string
  readonly path?: string
  readonly command?: string
}

/** The record of one evaluated step of a session. */
export interface InjectionStepRecord {
  /** The sequence number of the record in its session — the id of the stream. */
  readonly seq: number
  /** The wall clock of the step, in milliseconds since the epoch. */
  readonly at: number
  /** The program that owns the session. */
  readonly program: string
  /** The id of the session inside its program. */
  readonly session: string
  /** The step the session was in. */
  readonly step: number
  /** The moment that was evaluated. */
  readonly moment: string
  /** The work of the step. */
  readonly work?: InjectionWork
  /** The scopes of the session. */
  readonly scopes: InjectionScopes
  /** The prompts that were active in the step. */
  readonly activePrompts: readonly InjectionActivePrompt[]
  /** The prompts that came into the session or left it in the step. */
  readonly transitions: readonly InjectionTransition[]
  /** The instructions that were delivered in the step. */
  readonly deliveries: readonly InjectionDelivery[]
  /** The prompts that failed or were refused in the step, omitted when none failed. */
  readonly failures?: readonly InjectionFailure[]
}

/** The summary of a session, live or historic. */
export interface SessionSummary {
  /** The program that owns the session. */
  readonly program: string
  /** The id of the session inside its program. */
  readonly session: string
  /** When the session began. */
  readonly startedAt: number
  /** When the session was last seen. */
  readonly lastAt: number
  /** How many steps the session has. */
  readonly steps: number
  /** How many instructions were delivered in the session. */
  readonly totalDeliveries: number
  /** How many tokens the delivered instructions weigh. */
  readonly totalTokens: number
  /** The scopes of the session. */
  readonly scopes: InjectionScopes
  /** Whether the session is running in this service. */
  readonly live: boolean
}

/** The scopes of a session that has none. */
export function emptyScopes(): InjectionScopes {
  return { projectHandbooks: [], usageManuals: [], craftDomains: [] }
}

/**
 * The name of the file the records of a session live in.
 *
 * The name holds the program and the session, so that a reader finds the records of a session
 * without an index. The characters that a path cannot carry are replaced, because the id of a
 * session comes from the program that owns it.
 */
export function historyFileName(program: string, session: string): string {
  const safe = (value: string): string => value.replace(/[^A-Za-z0-9._-]/g, "_")
  return `${safe(program)}__${safe(session)}.jsonl`
}

/** The key a session is known under in the history. */
export function historyKey(program: string, session: string): string {
  return `${program}/${session}`
}
