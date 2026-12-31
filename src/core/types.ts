import type {
  PromptDeliveryForm,
  PromptForms,
  PromptPriority,
  PromptTrigger,
  PromptUntil,
} from "./prompt.js"

/** The events the engine knows. A rule subscribes to the events it speaks on. */
export type BuiltInInstructionEvent =
  | "session.created"
  | "prompt"
  | "context"
  | "compaction"
  | "compaction.before"
  | "tool.before"
  | "tool.after"
  | "session.deleted"

/** An event of the engine: one of the built-in ones or one a host adds. */
export type InstructionEvent = BuiltInInstructionEvent | (string & {})

/** Where the prompt is shown: in the sidebar of the program, in the contract, or silently. */
export type InstructionSurface = "sidebar" | "contract" | "silent"

/** The rendered forms of a prompt, with the detail and the summary the program shows. */
export interface InstructionRendered {
  readonly forms: PromptForms
  readonly detail?: string
  readonly summary?: string
  /** Optional dynamic source path (e.g. the active scope's `SKILL.md`) for oversized brief links. */
  readonly source?: string
  /** When true, the rendered delivery is a compact repeat nudge and omits section wrapper framing. */
  readonly compact?: boolean
  /** Immutable JSON-serializable delivery effect captured at render time, committed only on confirmed emission. */
  readonly deliveryEffect?: Readonly<Record<string, unknown>>
  /** Deferred local commit hook invoked strictly on confirmed delivery commit (never on rollback). */
  readonly onCommitted?: () => void
}

/** The context of one moment of a session. */
export interface InstructionContext {
  readonly sessionID: string
  readonly event: InstructionEvent
  readonly payload: Record<string, unknown>
  readonly turn: number
  readonly toolCalls: number
  readonly now: number
  readonly state: <T = unknown>(namespace: string) => T | undefined
  /** The lists the prompts keep for later moments of the session, by name. They outlive the service. */
  readonly notes: Map<string, string[]>
}

/**
 * One prompt of the engine.
 *
 * The prompt speaks on the events it names, it is active while its activation window is open, and
 * it speaks in full when the context of the session does not hold it.
 */
export interface ConditionalInstruction {
  readonly id: string
  readonly owner: string
  readonly label: string
  readonly purpose?: string
  readonly surface?: InstructionSurface
  /** The events the prompt speaks on. */
  readonly on: InstructionEvent | readonly InstructionEvent[]
  /** The forms of the prompt, when they are written in the registry. */
  readonly forms?: PromptForms
  /** The forms of the prompt, when they depend on the state of the session. */
  readonly render?: (ctx: InstructionContext) => InstructionRendered | null | undefined | Promise<InstructionRendered | null | undefined>
  /** The priority of the prompt: which prompt comes first when an event has no room for every one. */
  readonly priority?: PromptPriority
  /** The activation window of the prompt: it starts inactive and waits for its condition. */
  readonly trigger?: PromptTrigger
  /** The end of the activation window of the prompt. */
  readonly until?: PromptUntil
  /** The environments the prompt belongs to (for example `wsl`). */
  readonly env?: readonly string[]
  /**
   * The scope the prompt belongs to: `general`, `target:<id>`, `target:<id>:use`,
   * `domain:<id>` or `tool:<id>`.
   *
   * The id of the prompt carries the scope as well; the scope names it for the hosts that
   * write it into the transcript of a session.
   */
  readonly scope?: string
  /**
   * The tool that governs the prompt.
   *
   * A prompt of a governed tool is compiled from the rizzplay of that tool: the deck of the
   * tool holds it, so the studio refuses to edit it — the tool owns the words.
   */
  readonly governedBy?: string
  /**
   * The ability that names the prompt in a focus, as `<kind>:<id>`.
   *
   * A prompt the focus names belongs to the session at once: it does not wait for its trigger.
   */
  readonly ability?: string
  /** The file that holds the full form, for a text that no message can hold. */
  readonly source?: string
  /** Whether the prompt belongs to the session now. */
  readonly when?: (ctx: InstructionContext) => boolean | Promise<boolean>
}

/** A prompt that was delivered into the transcript of a session. */
export interface DeliveredInstruction {
  readonly sessionID: string
  readonly ruleId: string
  readonly owner: string
  readonly label: string
  readonly surface: InstructionSurface
  readonly event: InstructionEvent
  readonly form: PromptDeliveryForm
  /** Why the prompt speaks now: its activation, its trigger or a compaction. */
  readonly reason?: string
  readonly text: string
  readonly summary: string
  /** The brief form, for a text that no message can hold. */
  readonly brief?: string
  /** Optional dynamic source path of the full text (overrides static `instruction.source` when set). */
  readonly source?: string
  readonly detail?: string
  /** When true, the rendered delivery is a compact repeat nudge and omits section wrapper framing. */
  readonly compact?: boolean
  /** Immutable JSON-serializable delivery effect captured at render time, committed only on confirmed emission. */
  readonly deliveryEffect?: Readonly<Record<string, unknown>>
  readonly at: number
}

/** One entry of the audit trace of the engine. */
export interface TraceEntry {
  readonly at: number
  readonly sessionID: string
  readonly ruleId: string
  readonly owner: string
  readonly event: InstructionEvent
  readonly action: "fired" | "withdrawn" | "skipped" | "error"
  readonly reason?: string
  readonly detail?: string
}

/** The evaluation-local outcome of one engine event: deliveries, traces, and state snapshot. */
export interface EvaluationOutcome {
  /** Prompts delivered during this evaluation. */
  readonly deliveries: readonly DeliveredInstruction[]
  /** Every trace entry emitted by this evaluation alone (independent of the bounded ring). */
  readonly traces: readonly TraceEntry[]
  /** Session step counter immediately after this evaluation. */
  readonly step: number
  /** Active rule ids immediately before this evaluation. */
  readonly beforeActiveIds: ReadonlySet<string>
  /** Active rule ids immediately after this evaluation. */
  readonly afterActiveIds: ReadonlySet<string>
}

/**
 * The way a program carries a prompt out.
 *
 * There is one way: the text goes into the transcript of the session. The host decides how that
 * happens — a synthetic message in OpenCode, an additional context in Claude Code, an injected
 * step in Antigravity.
 */
export interface DeliverySink {
  /** Write the text of a prompt into the transcript of the session. */
  pushTranscript?: (
    text: string,
    metadata: { readonly harness: string; readonly instruction: string; readonly form?: string },
  ) => void | Promise<void>
}
