import type { PromptDeliveryForm, PromptPriority } from "../core/prompt.js"
import type { IdentificationOutcome } from "./identification.js"
import type { ServiceHandoffAnswer, ServiceHandoffPlan } from "./handoff-protocol.js"

export * from "./handoff-protocol.js"

/**
 * The protocol of the rizzstructions service.
 *
 * One service per machine serves every program: the programs publish the state of their
 * sessions, send the moments of their sessions and receive the instructions that are due.
 *
 * The service keeps the sessions of the programs apart — the identity of a session is the
 * program that owns it and the id it has inside that program — and it answers with the
 * deliveries of the moment and with the instructions that did not reach the agent.
 *
 * The shape of the answer is neutral: the adapter of a program writes the deliveries in the
 * format of its host.
 */

/** The identity of a session: the program that owns it and the id it has inside that program. */
export interface ServiceSession {
  /** The program that owns the session (`claude-code`, `opencode`, …). */
  readonly program: string
  /** The id of the session inside that program. */
  readonly session: string
}

/**
 * The key that keeps the sessions of the programs apart.
 *
 * Two programs may use the same id for their sessions — a Claude Code session and an OpenCode
 * session of the same name are two sessions — so the program is part of the key.
 */
export function sessionKey(session: ServiceSession): string {
  return `${session.program}/${session.session}`
}

/** A program publishes the state of its session under a namespace. */
export interface StatePublication extends ServiceSession {
  /** The namespace of the state (`contract`, `target`, …). */
  readonly namespace: string
  /** The value of the state; the service knows the shape of the namespaces it serves. */
  readonly value: unknown
  /**
   * The instruction the program asks the service to make to the session.
   *
   * A program that has something to say to its own agent (the mirror of the specifications
   * changed) publishes it with the state: the service keeps it until the next moment of the
   * session and delivers it then.
   */
  readonly notify?: ServiceNotification
}

/** A program publishes machine-wide state (such as stale MCP servers observed by wotter). */
export interface MachineStatePublication {
  /** The program publishing the state (for example `wotter`). */
  readonly program: string
  /** Distinguishes machine-wide state from per-session state. */
  readonly scope: "machine"
  /** The namespace of the machine state (`mcp-servers`, …). */
  readonly namespace: string
  /** The state value. */
  readonly value: unknown
}

/** The instruction a program asks the service to make to its session. */
export interface ServiceNotification {
  /** The id of the instruction — the program names it, so that it speaks once. */
  readonly id: string
  /** The owner of the instruction (the program that published it). */
  readonly owner: string
  /** The label of the instruction. */
  readonly label: string
  /** The form of the instruction that is delivered (full, brief, nudge). */
  readonly form?: PromptDeliveryForm
  /** The text of the instruction. */
  readonly text: string
  /** What the host is told about the instruction, when it says something of its own. */
  readonly metadata?: Record<string, unknown>
}

/**
 * The moments of a session that a program tells the service about.
 *
 * The names are the ones the hosts already speak: `prompt`, `pre-tool` and `post-tool` are the
 * moments of the command line hooks, `compaction` is the moment in which a summary dropped what
 * the session said, and `session-created` and `session-deleted` are the moments in which a
 * session begins and ends.
 */
export type ServiceMoment =
  | "prompt"
  | "pre-tool"
  | "post-tool"
  | "compaction"
  | "compaction-before"
  | "session-created"
  | "session-deleted"

/** The moments a program sends to the service. */
export interface ServiceEventRequest extends ServiceSession {
  /** The moments that happened. */
  readonly moments: readonly ServiceMoment[]
  /** When true, the IDE cannot carry `say` on this event: update trackers/state without emitting. */
  readonly observeOnly?: boolean
  /** The PID of the IDE process that owns this session and its MCP servers, when known. */
  readonly idePid?: number
  /** The facts of the moment: the tool, the path, the command, the prompt, the repository. */
  readonly overrides?: Partial<HookFactOverrides>
  /** The registry the rules are read from; the service reads its own when the client names none. */
  readonly configDir?: string
  /** Delivery commit mode: `"handoff"` defers delivery/history commit until `POST /handoff` confirms emission. */
  readonly commitMode?: "handoff"
  /** Unique client-generated correlation id for `POST /handoff` confirmation. */
  readonly eventId?: string
  /** Canonical IDE event kind (`prompt`, `tool.before`, `tool.after`, `compaction.before`, `compaction.after`, `session.end`). */
  readonly eventKind?: string
  /** Whether the host supports SRQ-HRN-101 context section marks (and `squirrelevant` is enabled). */
  readonly includeContextMarks?: boolean
  /** True for prompt-only hosts (e.g. Antigravity) whose tool calls cannot carry `say`. */
  readonly promptOnlyHost?: boolean
}

/**
 * A program asks the service which project handbook fits a piece of work.
 *
 * The identification belongs to the service: the layers that decide are the ones of the
 * registry, and the model is asked only when the deterministic signals do not decide.
 */
export interface ServiceIdentificationRequest extends ServiceSession {
  /** The work itself — the prompt of the user, or empty for a tool observation. */
  readonly workText: string
  /** The paths the work touches. */
  readonly paths?: readonly string[]
  /** The repository the work belongs to. */
  readonly repo?: string
  /** The directory the work happens in. */
  readonly cwd?: string
  /** Tool name when observing a tool call (`edit`, `write`, `bash`, …). */
  readonly tool?: string
  /** File path touched by the tool call. */
  readonly path?: string
  /** Shell command executed by the tool call. */
  readonly command?: string
  /** Restored/current handbooks known by a hook-per-process client. */
  readonly currentHandbooks?: readonly string[]
  /** Whether the client restored a previously derived handbook decision. */
  readonly derived?: boolean
  /**
   * Whether the model decides even when a deterministic signal matched.
   *
   * A caller that knows that a signal is only a hint says so here; the service asks the
   * model instead of the signal.
   */
  readonly preferModel?: boolean
}

/**
 * The answer of the service to an identification.
 *
 * The shape is the one of the identification itself: the project handbook with its layer, or the
 * reason that there is none.
 */
export type ServiceIdentificationAnswer = IdentificationOutcome

/** One instruction that is due for the moment. */
export interface ServiceDelivery {
  /** The id of the instruction — the id of the rule. */
  readonly id: string
  /** The owner of the rule (`rizzstructions`, `request-contract`, …). */
  readonly owner: string
  /** The label of the rule. */
  readonly label: string
  /** The form of the prompt that is delivered (full, brief, nudge, withdrawal). */
  readonly form?: PromptDeliveryForm
  /** The brief form, for a text that no message can hold. */
  readonly brief?: string
  /** The file that holds the full form, for a text that no message can hold. */
  readonly source?: string
  /** The text of the instruction. */
  readonly text: string
  /** The scope the instruction belongs to (the registry instructions carry the scope they came from). */
  readonly scope?: string
  /** The priority of the prompt: the stronger it is, the earlier it speaks. */
  readonly priority?: PromptPriority
  /** What the host is told about the delivery, when it says something of its own. */
  readonly metadata?: Record<string, unknown>
}

/**
 * Why an instruction did not reach the agent.
 *
 * The reasons are the errors where they happen: the service was not reachable, a publisher
 * reported a failure as the state of its namespace, the program cannot carry the delivery out,
 * the program cannot take an instruction back (the transcript of Claude Code keeps what was
 * said), the machine has no model to ask (the identification of the work stayed open), the
 * instruction was refused because it lacks a form or names an unknown condition, a hint of the
 * playbook was refused, so that what it should select may be missing, or the brief form of the
 * instruction is longer than a message.
 * A missing instruction is never found by comparing the deliveries with a list.
 */
export type MissingReason =
  | "service-unreachable"
  | "published-error"
  | "transcript-unavailable"
  | "not-removable"
  | "model-unavailable"
  | "text-refused"
  | "hint-refused"
  | "too-long"
  | "git-unavailable"

/** One instruction that did not reach the agent, and why. */
export interface ServiceMissing {
  /** The id of the instruction, when the failure is about one rule. */
  readonly id?: string
  /** The owner of the instruction. */
  readonly owner?: string
  /** Why the instruction did not reach the agent. */
  readonly reason: MissingReason
  /** What the agent and the developer are told. */
  readonly detail: string
}

/**
 * A skill that stopped belonging to the session.
 *
 * The service knows that the skill left; the program that can take it out of the context does
 * it. A program that cannot (the transcript of Claude Code keeps what was said) says so.
 */
export interface ServiceWithdrawal {
  /** The id of the prompt. */
  readonly id: string
  /** The owner of the prompt. */
  readonly owner?: string
  /** The notice that tells the agent that the prompt left the session. */
  readonly text: string
  /** Why the prompt leaves. */
  readonly reason: "not-belonging"
}

/**
 * A moment of a session that the service saw.
 *
 * The moments are not instructions: they are what happened. A program that waits for a moment
 * (the project handbook of the session was loaded) reads it from the service.
 */
export interface ServiceMomentRecord {
  /** The session the moment belongs to. */
  readonly session?: string
  /** The name of the moment (`target.loaded`). */
  readonly name: string
  /** What the moment carried. */
  readonly payload?: Readonly<Record<string, unknown>>
}

/** The answer of the service to a moment of a session. */
export interface ServiceEventAnswer {
  readonly ok: true
  /** The instructions that are due. */
  readonly deliveries: readonly ServiceDelivery[]
  /** The instructions that did not reach the agent, and why. */
  readonly missing: readonly ServiceMissing[]
  /** The skills that stopped belonging to the session. */
  readonly withdrawals: readonly ServiceWithdrawal[]
  /** Server-composed delivery plan and correlation token when `commitMode: "handoff"` was requested. */
  readonly handoff?: ServiceHandoffPlan
}

/** The answer of the service when the request itself is wrong. */
export interface ServiceFailure {
  readonly ok: false
  readonly error: {
    readonly kind: "bad-request" | "not-found"
    readonly message: string
  }
}

/** Every answer of the service. */
export type ServiceAnswer = ServiceEventAnswer | ServiceHandoffAnswer | ServiceFailure

/**
 * The error a publisher reported as the state of its namespace.
 *
 * A publisher that cannot publish its state says so in the state itself: the value carries an
 * `error` and the service keeps it as the failure of that namespace.
 */
export function publishedError(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  const error = (value as { error?: unknown }).error
  if (typeof error === "string" && error.trim()) return error.trim()
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message
    if (typeof message === "string" && message.trim()) return message.trim()
  }
  return undefined
}

/** Is the answer of the service a delivery answer? */
export function isEventAnswer(answer: ServiceAnswer): answer is ServiceEventAnswer {
  return answer.ok && "deliveries" in answer
}

export interface HookFactOverrides {
  readonly tool?: string
  readonly path?: string
  readonly command?: string
  /** What the command printed; the empty text when it printed nothing. */
  readonly output?: string
  readonly prompt?: string
  readonly model?: string
  readonly repo?: string
  readonly cwd?: string
  /** The directory in which the call runs. An agent changes it between two prompts, while `cwd` stays the directory of the last prompt. */
  readonly callDir?: string
  /** The arguments of the call that can be an address: words without a blank, from a call that runs no command and writes no file. */
  readonly addresses?: readonly string[]
}
