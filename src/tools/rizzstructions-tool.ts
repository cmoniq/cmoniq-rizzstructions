import { collectDue, deliveryKey, fillMessage } from "./fill-message.js"
import { createHash } from "node:crypto"
import { currentContext } from "@cmoniq/cmoniq-logging"
import type { Action, ActionReport, Event, Tool, ToolEventContext } from "@cmoniq/cmoniq-ide-adapter"
import { factsOfCall } from "./call-facts.js"
import { toolBeforeOutcome } from "./focus-refusal.js"
import { localDeliveries } from "./local-deliveries.js"
import { stripContextMarks } from "../core/context-marks.js"
import { outputForMatching } from "../core/matched-output.js"
import { estimateTokens } from "../core/prompt.js"
import { ASK_SUBJECT } from "../logging/events.js"
import { createRizzstructionsLogger, optionalLogger } from "../logging/logger.js"
import { askServiceForMoments, publishServiceState } from "../service/client.js"
import { isCmoniqToolEnabled } from "../service/cmoniq-tools.js"
import { MISSING_SERVICE_DETAIL } from "../service/missing.js"
import {
  isEventAnswer,
  type HookFactOverrides,
  type ServiceDelivery,
  type ServiceMissing,
  type ServiceMoment,
} from "../service/protocol.js"
import { defaultConfigDir } from "../config-dir.js"
import { preservationOf, preservationText, spokenDeliveries, turnFacts } from "./compaction-instruction.js"
import { publishInjection, publishStatus } from "./harness-status.js"
import { noteCompaction, withMissedCompaction } from "./missed-compaction.js"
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
 * conditional instructions of the turn go into the session as a `say`, and a rizz that stopped
 * belonging as a `withdraw` — an action no agentic IDE can carry, so the interface tells the
 * tool that (SRQ-AIA-003) and the tool speaks the terraform of the rizz instead.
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

/** The fields of the outcome line of an ask of the service. */
const ASK_FIELDS = ["session", "moments", "state", "deliveries", "tokens", "missing"] as const

/** Cap on suppressed program prompt ids remembered within a single user turn (SRQ-RIZ-085). */
const MAX_IGNORED_PROMPT_IDS = 64

/** Runs after default-order (`0`) state publishers (`project-handbooks`, `rattorney`). */
export const RIZZSTRUCTIONS_TOOL_ORDER = 10

/** The tool of rizzstructions - the plugin of an agentic IDE wires it under its id. */
export function createRizzstructionsTool(options: RizzstructionsToolOptions = {}): Tool {
  return {
    id: "rizzstructions",
    order: RIZZSTRUCTIONS_TOOL_ORDER,
    handle: (event, context) => handleEvent(event, withDefaults(options), context),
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
  toolContext?: ToolEventContext,
): Promise<readonly Action[]> {
  const configDir = options.configDir ?? defaultConfigDir(options.env)
  const env = options.env ?? process.env
  let state = readSessionState(event.ide, event.sessionId, env)

  let moments: readonly ServiceMoment[]
  // The facts of the moment reach the service: the tool of the call, the prompt of the turn and
  // the working directory of the session.
  let facts: HookFactOverrides = {}
  const observeOnly = toolContext?.canSay === false && event.kind !== "compaction.before" && event.kind !== "session.end"

  switch (event.kind) {
    case "prompt": {
      // A program prompt in a session that holds an earlier user or unknown prompt delivers no text
      // and leaves the turn and stored prompt unchanged (SRQ-RIZ-085).
      if (event.origin === "program" && state.hasNonProgramPrompt) {
        if (event.promptId && !state.ignoredPromptIds.includes(event.promptId)) {
          const ignoredPromptIds = [...state.ignoredPromptIds, event.promptId].slice(-MAX_IGNORED_PROMPT_IDS)
          writeSessionState(event.ide, event.sessionId, { ...state, ignoredPromptIds }, env)
        }
        return []
      }
      const key = turnKeyOf(event.promptId, event.prompt)
      if (key !== state.turnKey) state = newTurn(state, key, event.prompt)
      if (event.origin === "user" || event.origin === "unknown") {
        state = { ...state, hasNonProgramPrompt: true }
      }
      if (event.cwd) state = { ...state, cwd: event.cwd }
      facts = {
        ...(state.cwd ? { cwd: state.cwd } : {}),
        prompt: event.prompt,
        ...(event.model ? { model: event.model } : {}),
      }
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
      const isIgnoredPrompt = Boolean(event.promptId && state.ignoredPromptIds.includes(event.promptId))
      if (!observeOnly && event.promptId && !isIgnoredPrompt && event.promptId !== state.turnKey) {
        state = newTurn(state, event.promptId, "")
      }
      facts = {
        ...factsOfCall(event),
        // The output of the command is what the trigger of a prompt can look at: only its tail
        // is carried (the cap is named in `core/matched-output.ts`).
        output: outputForMatching(event.result),
        ...(state.prompt ? { prompt: state.prompt } : {}),
        ...(state.cwd ? { cwd: state.cwd } : {}),
      }
      moments = ["post-tool"]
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
      // The summary dropped what the hooks said: reset local fallback tracking and tell the service.
      // A text that still waits for its message was not said yet, so it goes on waiting.
      state = { ...state, injected: [], told: [], waiting: [] }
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

  // An event that cannot speak could not bring the texts back either.
  if (!observeOnly) moments = withMissedCompaction(event.kind, moments, state)

  const overrides = { configDir, ...facts }
  const sessionHostActive = options.logDir === undefined && !optionalLogger() && Boolean(currentContext().cmon_session)
  const ownedLogger = options.logDir
    ? createRizzstructionsLogger({ logDir: options.logDir, console: false, env })
    : sessionHostActive
      ? createRizzstructionsLogger({ console: false, env })
      : undefined
  let call = ownedLogger?.outcomeLine(ASK_SUBJECT, ASK_FIELDS)

  // The service of the machine decides what is due. When it cannot be reached, the tool
  // falls back to the deterministic evaluation of the registry and tells that the
  // instructions of the state are missing.
  const startedAt = Date.now()
  const { answer } = await askServiceForMoments(
    {
      program: event.ide,
      session: event.sessionId,
      moments,
      ...(observeOnly ? { observeOnly: true } : {}),
      ...(event.idePid !== undefined ? { idePid: event.idePid } : {}),
      overrides,
      configDir,
    },
    { env, logger: ownedLogger },
  )
  const waitMs = Date.now() - startedAt
  if (!call && options.logDir === undefined) {
    call = optionalLogger()?.outcomeLine(ASK_SUBJECT, ASK_FIELDS)
  }

  const reachable = Boolean(answer && isEventAnswer(answer))
  noteCompaction(moments, reachable, state)
  if (observeOnly) {
    // An IDE that says nothing after a compaction lost its context all the same.
    if (event.kind === "compaction.after") writeSessionState(event.ide, event.sessionId, state, env)
    ownedLogger?.close(0)
    return []
  }

  let deliveries: ServiceDelivery[]
  let missing: ServiceMissing[]
  if (answer && isEventAnswer(answer)) {
    deliveries = [...answer.deliveries]
    missing = [...answer.missing]
  } else {
    deliveries = localDeliveries(moments, overrides)
    missing = [{ reason: "service-unreachable", detail: MISSING_SERVICE_DETAIL }]
  }

  const includeContextMarks =
    (toolContext?.supportsContextMarks ?? true) && isCmoniqToolEnabled("squirrelevant", env)
  const preservation = preservationOf(deliveries)
  const terraforms = deliveries
    .filter((delivery) => delivery.form === "withdrawal")
    .map((terraform) => (includeContextMarks ? terraform : { ...terraform, text: stripContextMarks(terraform.text) }))
  const spoken = spokenDeliveries(deliveries).filter((delivery) => delivery.form !== "withdrawal")

  // What left is not in the session any more: it speaks again when it comes back.
  const left = new Set(terraforms.map((terraform) => deliveryKey(terraform.id)))

  const reports = missing.filter((report) => !state.told.includes(missingId(report)))
  // The service knows what the context holds. Without it, a prompt speaks once per message of the developer.
  const news = reachable ? spoken : spoken.filter((delivery) => !alreadySpoken(delivery, state))
  const prompts = collectDue(state.arriving, news, left)
  // What is due again is back: a terraform spoken after it would take its new section out too.
  const back = new Set(prompts.map(({ id }) => deliveryKey(id)))
  const leaving = [...state.waiting, ...terraforms].filter(({ id }) => !back.has(deliveryKey(id)))
  const message = fillMessage(
    event.kind,
    { prompts, withdrawals: leaving, reports },
    { waited: state.arriving, includeContextMarks },
  )
  state.arriving = [...message.waitingPrompts]
  state.waiting = message.waitingWithdrawals.map(({ id, text }) => ({ id, text }))
  const { prompts: fresh, text: context } = message
  for (const delivery of fresh) {
    if (!state.injected.includes(delivery.id)) state.injected.push(delivery.id)
    state.counts[delivery.id] = (state.counts[delivery.id] ?? 0) + 1
  }
  for (const delivery of [...fresh, ...terraforms]) {
    options.publishInjection?.(
      event.sessionId,
      delivery.owner,
      delivery.id,
      delivery.text,
      undefined,
      delivery.label,
    )
  }
  for (const report of message.reports) state.told.push(missingId(report))

  state.injected = state.injected.filter((id) => !left.has(deliveryKey(id)))
  if (event.kind === "session.end") forgetSessionState(event.ide, event.sessionId, env)
  else writeSessionState(event.ide, event.sessionId, state, env)

  const missingReasons = [...new Set([...missing, ...message.reports].map((report) => report.reason))]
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
      tokens: estimateTokens(context),
      missing: missingReasons.join(","),
    })
    if (reachable) call.end("answered")
    else call.end("fallback", { level: "WARN", message: `the service did not answer the session ${event.sessionId}` })
  }
  ownedLogger?.close(0)

  const actions: Action[] = []
  if (event.kind === "compaction.before") {
    // The directive of the preservation goes to the summarizer of the IDE, not into the session.
    actions.push({ kind: "inform-compaction", text: preservationText(preservation) })
  }
  if (context.length > 0) actions.push({ kind: "say", text: context })
  for (const { id, text } of message.withdrawals) actions.push({ kind: "withdraw", id, text })
  return actions
}

/**
 * What the tool answers when the agentic IDE cannot carry an action the tool asked for.
 *
 * No agentic IDE can take a text out of the context, so the terraform is spoken instead: it names
 * the rizz that left, and squirrelevant cuts the earlier sections of it (SRQ-RIZ-049).
 */
function reportActions(report: ActionReport): readonly Action[] {
  if (report.action.kind !== "withdraw") return []
  return [{ kind: "say", text: report.action.text }]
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
  return { ...state, turnKey, prompt, injected: [], ignoredPromptIds: [] }
}
