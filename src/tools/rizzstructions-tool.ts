import { deliveryKey, fitDeliveries } from "./delivery-budget.js"
import { createHash } from "node:crypto"
import type { Action, ActionReport, Event, Tool } from "@cmoniq/cmoniq-ide-adapter"
import { evaluateCliInstructions, type CliInstructionMatch } from "../conditional-instructions/cli-instruction.js"
import { contextSectionText } from "../core/context-sections.js"
import { toolBeforeOutcome } from "./focus-refusal.js"
import { outputForMatching } from "../core/matched-output.js"
import { ASK_SUBJECT } from "../logging/events.js"
import { createRizzstructionsLogger } from "../logging/logger.js"
import { askServiceForMoments, publishServiceState } from "../service/client.js"
import { MISSING_SERVICE_DETAIL, renderMissingReports } from "../service/missing.js"
import { MOMENT_EVENTS } from "../service/moments.js"
import {
  isEventAnswer,
  type HookFactOverrides,
  type ServiceDelivery,
  type ServiceMissing,
  type ServiceWithdrawal,
  type ServiceMoment,
} from "../service/protocol.js"
import { defaultConfigDir } from "../config-dir.js"
import { preservationOf, preservationText, spokenDeliveries, turnFacts } from "./compaction-instruction.js"
import { publishInjection, publishStatus } from "./harness-status.js"
import {
  forgetSessionState,
  readSessionState,
  writeSessionState,
  type SessionState,
} from "./session-state.js"

/**
 * rizzstructions as a tool of the agentic IDE adapter interface.
 *
 * The tool answers the events of the interface with the actions it wants carried out: the
 * conditional instructions of the turn go into the session as a `say`, and a skill that stopped
 * belonging as a `withdraw` — an action no agentic IDE can carry, so the interface tells the
 * tool that (SRQ-AIA-003) and the tool speaks the notice instead.
 *
 * The moments of the service decide what is due: the tool asks the service of the machine, and
 * falls back to the deterministic evaluation of the registry when the service cannot be reached.
 * It never blocks a session.
 *
 * The difference between the agentic IDEs that shapes the tool: OpenCode builds the `context`
 * channel anew for every model call, while Claude Code keeps every text of the session in the
 * transcript. A conditional instruction that was said in a turn is therefore still present for
 * the rest of the turn, and saying it again would only fill the context. Every conditional
 * instruction speaks at most once per turn — `once-per-session` and `max` keep their stricter
 * limits. A missing report is a standing condition of the session: it speaks once per session,
 * until a compaction drops it from the transcript.
 */

/** What the tool needs to answer the events. */
export interface RizzstructionsToolOptions {
  /** The directory that holds `targets.json` - the own home of the rules. */
  readonly configDir?: string
  /** The environment the address of the service is read from. */
  readonly env?: NodeJS.ProcessEnv
  /** The program shows the state of the service for the session. */
  readonly publishStatus?: (sessionId: string, service: RizzstructionsServiceState) => void
  /** The program shows what the tool said in the session. */
  readonly publishInjection?: (
    sessionId: string,
    owner: string,
    id: string,
    text: string,
    detail?: string,
    label?: string,
  ) => void
  /** The directory the ask trace is written to; omitted or `null` writes no file. */
  readonly logDir?: string | null
}

/** The state of the service of the machine, as the program shows it. */
export interface RizzstructionsServiceState {
  /** Whether the service answered. */
  readonly state: "reachable" | "unreachable"
  /** How long the answer took. */
  readonly waitMs: number
  /** The reasons of the instructions that are missing. */
  readonly missing: readonly string[]
}

/** What the tool remembers about a session between two events. */
/** The fields of the outcome line of an ask of the service. */
const ASK_FIELDS = ["session", "moments", "state", "deliveries", "missing"] as const

/** Runs after default-order (`0`) state publishers (`project-handbooks`, `rattorney`). */
export const RIZZSTRUCTIONS_TOOL_ORDER = 10

/** The tool of rizzstructions - the plugin of an agentic IDE wires it under its id. */
export function createRizzstructionsTool(options: RizzstructionsToolOptions = {}): Tool {
  return {
    id: "rizzstructions",
    order: RIZZSTRUCTIONS_TOOL_ORDER,
    handle: (event) => handleEvent(event, withDefaults(options)),
    report: (report) => reportActions(report),
  }
}

/**
 * The options of the tool, with the defaults of the machine filled in.
 *
 * The registry of the tools of the machine loads a tool without options: it names a factory,
 * not a configuration. Everything the tool needs therefore has a default of its own - the
 * playbook of the machine, and the state of the session in the file the badge of the host
 * reads. A caller that knows the machine better may still say it.
 */
function withDefaults(options: RizzstructionsToolOptions): RizzstructionsToolOptions {
  if (options.publishStatus && options.publishInjection) return options
  const env = options.env ?? process.env
  return {
    ...options,
    // The developer reads the state of the service in the badge: the tool writes it itself.
    publishStatus:
      options.publishStatus ??
      ((sessionId: string, service: RizzstructionsServiceState): void => {
        publishStatus(sessionId, { service: { ...service } }, env)
      }),
    publishInjection:
      options.publishInjection ??
      ((
        sessionId: string,
        owner: string,
        id: string,
        text: string,
        detail?: string,
        label?: string,
      ): void => {
        publishInjection(sessionId, owner, id, text, detail, label, env)
      }),
  }
}

/** The actions the tool wants for the event. */
async function handleEvent(
  event: Event,
  options: RizzstructionsToolOptions,
): Promise<readonly Action[]> {
  const configDir = options.configDir ?? defaultConfigDir(options.env)
  const env = options.env ?? process.env
  let state = readSessionState(event.ide, event.sessionId, env)

  let moments: readonly ServiceMoment[]
  // The facts of the moment reach the service: the tool of the call, the prompt of the turn and
  // the working directory of the session.
  let facts: HookFactOverrides = {}

  switch (event.kind) {
    case "prompt": {
      const key = turnKeyOf(event.promptId, event.prompt)
      if (key !== state.turnKey) state = newTurn(state, key, event.prompt)
      facts = { ...(state.cwd ? { cwd: state.cwd } : {}), prompt: event.prompt }
      moments = ["prompt"]
      break
    }
    case "tool.before": {
      const before = toolBeforeOutcome(event, state, env)
      if (before.refusal) return [before.refusal]
      facts = before.facts
      moments = before.moments
      break
    }
    case "tool.after": {
      // A prompt id the state does not know opens a turn whose prompt was never seen.
      if (event.promptId && event.promptId !== state.turnKey) state = newTurn(state, event.promptId, "")
      facts = {
        ...(event.tool ? { tool: event.tool } : {}),
        ...(event.path ? { path: event.path } : {}),
        ...(event.command ? { command: event.command } : {}),
        // The output of the command is what the trigger of a prompt can look at: only its tail
        // is carried (the cap is named in `core/matched-output.ts`).
        output: outputForMatching(event.result),
        ...(state.prompt ? { prompt: state.prompt } : {}),
        ...(state.cwd ? { cwd: state.cwd } : {}),
      }
      // The context of the tool call reaches the next model call, so the conditional instructions of
      // the moment before the tool and of the moment after it both speak here.
      moments = ["pre-tool", "post-tool"]
      break
    }
    case "compaction.before": {
      // The summarizer of the IDE writes the summary of the session: the instruction of the
      // preservation tells it what has to survive it (SRQ-RIZ-066).
      facts = turnFacts(state)
      moments = ["compaction-before"]
      break
    }
    case "compaction.after": {
      // The summary dropped what the hooks said: the turn is said again, and the missing report with it.
      state = { ...state, injected: [], told: [] }
      facts = turnFacts(state)
      moments = ["compaction"]
      break
    }
    case "session.start": {
      // A cleared session starts over: the state of the turn is forgotten, and nothing is said.
      if (event.source === "clear") {
        forgetSessionState(event.ide, event.sessionId, env)
        return []
      }
      state = { ...state, cwd: event.cwd }
      writeSessionState(event.ide, event.sessionId, state, env)
      if (event.idePid !== undefined) {
        await publishServiceState({ program: event.ide, session: event.sessionId, namespace: "ide", value: { pid: event.idePid } }, { env, startOnDemand: false })
      }
      return []
    }
    case "session.end": {
      if (event.reason !== "deleted") return []
      moments = ["session-deleted"]
      break
    }
    default: {
      return []
    }
  }

  const overrides = { configDir, ...facts }
  const logger = options.logDir
    ? createRizzstructionsLogger({ logDir: options.logDir, console: false })
    : undefined
  const call = logger?.outcomeLine(ASK_SUBJECT, ASK_FIELDS)

  // The service of the machine decides what is due. When it cannot be reached, the tool
  // falls back to the deterministic evaluation of the registry and tells that the
  // instructions of the state are missing.
  const startedAt = Date.now()
  const { answer } = await askServiceForMoments(
    { program: event.ide, session: event.sessionId, moments, ...(event.idePid !== undefined ? { idePid: event.idePid } : {}), overrides, configDir },
    { env, logger },
  )
  const waitMs = Date.now() - startedAt

  let deliveries: ServiceDelivery[]
  let missing: ServiceMissing[]
  let withdrawals: ServiceWithdrawal[] = []
  if (answer && isEventAnswer(answer)) {
    withdrawals = [...(answer.withdrawals ?? [])]
    const withdrawnIds = new Set(withdrawals.map((withdrawal) => withdrawal.id))
    deliveries = answer.deliveries.filter(
      (delivery) =>
        !(delivery.owner === "skills" && delivery.form === "withdrawal" && withdrawnIds.has(skillIdOf(delivery) ?? "")),
    )
    missing = [...answer.missing]
  } else {
    deliveries = localDeliveries(moments, overrides)
    missing = [{ reason: "service-unreachable", detail: MISSING_SERVICE_DETAIL }]
  }

  const preservation = preservationOf(deliveries)
  const spoken = spokenDeliveries(deliveries)

  const reports = missing.filter((report) => !state.told.includes(missingId(report)))
  const { fresh, context, omitted } = fitDeliveries(
    spoken.filter(delivery => !alreadySpoken(delivery, state)), event.kind, renderMissingReports(reports),
    answer && isEventAnswer(answer) ? answer.deliveryBudget : undefined,
  )
  for (const delivery of fresh) {
    state.injected.push(delivery.id)
    state.counts[delivery.id] = (state.counts[delivery.id] ?? 0) + 1
    const joinedSkill = skillIdOf(delivery)
    if (joinedSkill) state.told = state.told.filter((id) => id !== joinedSkill)
    // The program shows what was said; the tool knows it best.
    options.publishInjection?.(
      event.sessionId,
      delivery.owner,
      delivery.id,
      delivery.text,
      undefined,
      delivery.label,
    )
  }
  for (const report of reports) state.told.push(missingId(report))

  // The transcript keeps what was said: a skill that stopped belonging cannot be taken out of the
  // context, so the agent hears one notice (SRQ-RIZ-049) and a later re-join is not hidden.
  const pending = withdrawals.filter((withdrawal) => !state.told.includes(withdrawal.id))
  for (const withdrawal of pending) {
    state.told.push(withdrawal.id)
    const prefix = `skill:${withdrawal.id}:`
    state.injected = state.injected.filter((id) => !id.startsWith(prefix))
  }
  if (event.kind === "session.end") forgetSessionState(event.ide, event.sessionId, env)
  else writeSessionState(event.ide, event.sessionId, state, env)

  const reachable = Boolean(answer && isEventAnswer(answer))
  const missingReasons = [...new Set(missing.map((report) => report.reason))]
  if (omitted.length) missingReasons.push("delivery-budget")
  // The program shows whether the service answered, and what is missing because it did not.
  options.publishStatus?.(event.sessionId, {
    state: reachable ? "reachable" : "unreachable",
    waitMs,
    missing: missingReasons,
  })
  if (call) {
    call.set({
      session: event.sessionId,
      moments: moments.join(","),
      state: reachable ? "reachable" : "unreachable",
      deliveries: fresh.length,
      missing: missingReasons.join(","),
    })
    if (reachable) call.end("answered")
    else call.end("fallback", { level: "WARN", message: `the service did not answer the session ${event.sessionId}` })
  }
  logger?.close(0)

  const actions: Action[] = []
  if (event.kind === "compaction.before") {
    // The directive of the preservation goes to the summarizer of the IDE, not into the session.
    actions.push({ kind: "inform-compaction", text: preservationText(preservation) })
  }
  if (context.length > 0) actions.push({ kind: "say", text: context })
  for (const withdrawal of pending) {
    actions.push({ kind: "withdraw", id: withdrawal.id, text: withdrawalNotice(withdrawal) })
  }
  return actions
}

/**
 * What the tool answers when the agentic IDE cannot carry an action the tool asked for.
 *
 * No agentic IDE can take a text out of the context, so the withdrawal is spoken instead: the
 * agent hears that the skill stopped belonging and does not follow it any more.
 */
function reportActions(report: ActionReport): readonly Action[] {
  if (report.action.kind !== "withdraw") return []
  return [{ kind: "say", text: report.action.text }]
}

/** The notice the agent hears when a skill cannot be taken out of the context. */
function withdrawalNotice(withdrawal: ServiceWithdrawal): string {
  return `[withdrawn] the skill "${withdrawal.id}" stopped belonging to this session and cannot be taken out of the context of this program; do not follow it any more`
}

/** The skill id carried by a skill delivery (`skill:<id>:<form>`), if any. */
function skillIdOf(delivery: ServiceDelivery): string | undefined {
  if (delivery.owner !== "skills" || !delivery.id.startsWith("skill:")) return undefined
  const rest = delivery.id.slice("skill:".length)
  const sep = rest.lastIndexOf(":")
  return sep > 0 ? rest.slice(0, sep) : undefined
}

/** The turn the event belongs to: the prompt id when the IDE names it, else the hash of the prompt. */
function turnKeyOf(promptId: string | undefined, prompt: string): string {
  if (promptId) return promptId
  return createHash("sha1").update(prompt ?? "").digest("hex").slice(0, 16)
}

/** Has the conditional instruction already been said where the transcript still holds it? */
function alreadySpoken(delivery: ServiceDelivery, state: SessionState): boolean {
  return state.injected.some(id => deliveryKey(id) === deliveryKey(delivery.id))
}

/** The id of a missing report: the same reason twice is the same report. */
function missingId(missing: ServiceMissing): string {
  return `${missing.reason}:${missing.id ?? ""}`
}

/** The state of a new turn: the counters of the session stay, the turn starts empty. */
function newTurn(state: SessionState, turnKey: string, prompt: string): SessionState {
  return { ...state, turnKey, prompt, injected: [] }
}

/** The conditional instructions of several moments, sorted by priority and free of duplicates. */
function evaluateMoments(
  moments: readonly ServiceMoment[],
  facts: Omit<Parameters<typeof evaluateCliInstructions>[0], "event">,
): CliInstructionMatch[] {
  const byId = new Map<string, CliInstructionMatch>()
  for (const moment of moments) {
    const event = MOMENT_EVENTS[moment]?.cli
    if (!event) continue
    for (const match of evaluateCliInstructions({ ...facts, event })) {
      if (!byId.has(match.id)) byId.set(match.id, match)
    }
  }
  const order: Record<string, number> = { critical: 0, high: 1, normal: 2, low: 3 }
  return [...byId.values()].sort(
    (a, b) => (order[a.priority] ?? 2) - (order[b.priority] ?? 2) || a.id.localeCompare(b.id),
  )
}

/** The deterministic instructions of the registry, in the shape the service answers in. */
function localDeliveries(
  moments: readonly ServiceMoment[],
  facts: Omit<Parameters<typeof evaluateCliInstructions>[0], "event">,
): ServiceDelivery[] {
  return evaluateMoments(moments, facts).map((match) => ({
    id: match.id,
    owner: "rizzstructions",
    label: match.label,
    form: match.form,
    text: contextSectionText(match.id, match.label.toUpperCase(), match.text),
    scope: match.scope,
    priority: match.priority,
  }))
}
