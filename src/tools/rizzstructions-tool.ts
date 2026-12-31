import { createHash, randomUUID } from "node:crypto"
import type { Action, ActionReport, Event, Tool, ToolEventContext } from "@cmoniq/cmoniq-ide-adapter"
import { defaultConfigDir } from "../config-dir.js"
import { outputForMatching } from "../core/matched-output.js"
import { estimateTokens } from "../core/prompt.js"
import { ASK_SUBJECT } from "../logging/events.js"
import { createRizzstructionsLogger } from "../logging/logger.js"
import { askServiceForMoments, publishServiceState, SLOW_SERVICE_CALL_MS } from "../service/client.js"
import { isCmoniqToolEnabled } from "../service/cmoniq-tools.js"
import { MISSING_SERVICE_DETAIL } from "../service/missing.js"
import {
  isEventAnswer,
  type HookFactOverrides,
  type ServiceMoment,
} from "../service/protocol.js"
import { factsOfCall } from "./call-facts.js"
import { turnFacts } from "./compaction-instruction.js"
import {
  applyToolHandoffState,
  composeToolDeliveries,
  planFromServerHandoff,
  type ComposedToolPlan,
} from "./compose-tool-plan.js"
import { toolBeforeOutcome } from "./focus-refusal.js"
import { publishInjection, publishStatus } from "./harness-status.js"
import { localDeliveries } from "./local-deliveries.js"
import { ASK_FIELDS, recordHookAskOutcome } from "./log-ask-outcome.js"
import { noteCompaction, withMissedCompaction } from "./missed-compaction.js"
import { forgetSessionState, readSessionState, writeSessionState, type SessionState } from "./session-state.js"
import { commitToolHandoff, type PendingToolHandoff } from "./tool-handoff.js"

export { applyToolHandoffState, composeToolDeliveries, type ComposedToolPlan, type ComposeToolDeliveriesInput } from "./compose-tool-plan.js"

/** What the tool needs to answer the events. */
export interface RizzstructionsToolOptions {
  readonly configDir?: string
  readonly env?: NodeJS.ProcessEnv
  readonly publishStatus?: (sessionId: string, service: RizzstructionsServiceState) => void
  readonly publishInjection?: (
    sessionId: string,
    owner: string,
    id: string,
    text: string,
    detail?: string,
    label?: string,
  ) => void
  readonly logDir?: string | null
  readonly slowCallMs?: number
  readonly onComposed?: (event: Event, plan: ComposedToolPlan) => void
}

/** The state of the service of the machine, as the program shows it. */
export interface RizzstructionsServiceState {
  readonly state: "reachable" | "unreachable"
  readonly waitMs: number
  readonly missing: readonly string[]
}

const MAX_IGNORED_PROMPT_IDS = 64

/** Runs after default-order (`0`) state publishers (`project-handbooks`, `rattorney`). */
export const RIZZSTRUCTIONS_TOOL_ORDER = 10

/** The tool of rizzstructions - the plugin of an agentic IDE wires it under its id. */
export function createRizzstructionsTool(options: RizzstructionsToolOptions = {}): Tool {
  const pendingHandoffs = new WeakMap<Event, PendingToolHandoff>()
  const resolved = withDefaults(options)
  return {
    id: "rizzstructions",
    order: RIZZSTRUCTIONS_TOOL_ORDER,
    handle: (event, context) => handleEvent(event, resolved, pendingHandoffs, context),
    report: (report) => reportActions(report),
    onHandoff: (outcome) => commitToolHandoff(outcome, pendingHandoffs),
  }
}

function withDefaults(options: RizzstructionsToolOptions): RizzstructionsToolOptions {
  if (options.publishStatus && options.publishInjection) return options
  const env = options.env ?? process.env
  return {
    ...options,
    publishStatus:
      options.publishStatus ??
      ((sessionId: string, service: RizzstructionsServiceState): void => {
        publishStatus(sessionId, { service: { ...service } }, env)
      }),
    publishInjection:
      options.publishInjection ??
      ((sessionId: string, owner: string, id: string, text: string, detail?: string, label?: string): void => {
        publishInjection(sessionId, owner, id, text, detail, label, env)
      }),
  }
}

async function handleEvent(
  event: Event,
  options: RizzstructionsToolOptions,
  pendingHandoffs: WeakMap<Event, PendingToolHandoff>,
  toolContext?: ToolEventContext,
): Promise<readonly Action[]> {
  const configDir = options.configDir ?? defaultConfigDir(options.env)
  const env = options.env ?? process.env
  let state = readSessionState(event.ide, event.sessionId, env)
  let moments: readonly ServiceMoment[]
  let facts: HookFactOverrides = {}
  const observeOnly = toolContext?.canSay === false && event.kind !== "compaction.before" && event.kind !== "session.end"

  switch (event.kind) {
    case "prompt": {
      if (event.origin === "program" && state.hasNonProgramPrompt) {
        if (event.promptId && !state.ignoredPromptIds.includes(event.promptId)) {
          const ignoredPromptIds = [...state.ignoredPromptIds, event.promptId].slice(-MAX_IGNORED_PROMPT_IDS)
          writeSessionState(event.ide, event.sessionId, { ...state, ignoredPromptIds }, env)
        }
        return []
      }
      const key = turnKeyOf(event.promptId, event.prompt)
      if (key !== state.turnKey) state = newTurn(state, key, event.prompt)
      if (event.origin === "user" || event.origin === "unknown") state = { ...state, hasNonProgramPrompt: true }
      if (event.cwd) state = { ...state, cwd: event.cwd }
      facts = { ...(state.cwd ? { cwd: state.cwd } : {}), prompt: event.prompt, ...(event.model ? { model: event.model } : {}) }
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
      facts = { ...factsOfCall(event), output: outputForMatching(event.result), ...(state.prompt ? { prompt: state.prompt } : {}), ...(state.cwd ? { cwd: state.cwd } : {}) }
      moments = ["post-tool"]
      break
    }
    case "compaction.before": {
      facts = turnFacts(state)
      moments = ["compaction-before"]
      break
    }
    case "compaction.after": {
      state = { ...state, injected: [], told: [], waiting: [] }
      facts = turnFacts(state)
      moments = ["compaction"]
      break
    }
    case "session.start": {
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
    default:
      return []
  }

  if (!observeOnly) moments = withMissedCompaction(event.kind, moments, state)
  const overrides = { configDir, ...facts }
  const silentLogs = options.logDir === null
  const slowThreshold = options.slowCallMs ?? SLOW_SERVICE_CALL_MS
  const explicitLogger =
    typeof options.logDir === "string" ? createRizzstructionsLogger({ logDir: options.logDir, console: false, env }) : undefined
  const call = explicitLogger?.outcomeLine(ASK_SUBJECT, ASK_FIELDS)

  const includeContextMarks =
    (toolContext?.supportsContextMarks ?? true) && isCmoniqToolEnabled("squirrelevant", env)
  const promptOnlyHost = event.ide === "antigravity"
  const useHandoffCommit = toolContext?.reportsHandoff === true
  const eventId = randomUUID()
  const startedAt = Date.now()
  const { answer } = await askServiceForMoments(
    {
      program: event.ide,
      session: event.sessionId,
      moments,
      ...(useHandoffCommit
        ? {
            commitMode: "handoff" as const,
            eventId,
            eventKind: event.kind,
            includeContextMarks,
            promptOnlyHost,
          }
        : {}),
      ...(observeOnly ? { observeOnly: true } : {}),
      ...(event.idePid !== undefined ? { idePid: event.idePid } : {}),
      overrides,
      configDir,
    },
    { env, logger: explicitLogger, slowCallMs: slowThreshold, silent: silentLogs },
  )
  const waitMs = Date.now() - startedAt
  const reachable = Boolean(answer && isEventAnswer(answer))
  const stateWithCompaction: SessionState = { ...state }
  noteCompaction(moments, reachable, stateWithCompaction)

  if (observeOnly) {
    if (event.kind === "compaction.after") writeSessionState(event.ide, event.sessionId, stateWithCompaction, env)
    recordHookAskOutcome({
      call: undefined,
      silentLogs: silentLogs || Boolean(explicitLogger),
      env,
      sessionId: event.sessionId,
      moments,
      reachable,
      waitMs,
      slowThreshold,
      deliveries: 0,
      tokens: 0,
      missingReasons: reachable ? [] : ["service-unreachable"],
    })
    explicitLogger?.close(0)
    return []
  }

  const serverHandoff = answer && isEventAnswer(answer) ? answer.handoff : undefined
  const plan = serverHandoff
    ? planFromServerHandoff(event.kind, serverHandoff)
    : composeToolDeliveries({
        eventKind: event.kind,
        reachable,
        deliveries: answer && isEventAnswer(answer) ? answer.deliveries : localDeliveries(moments, overrides),
        missing:
          answer && isEventAnswer(answer)
            ? answer.missing
            : [{ reason: "service-unreachable", detail: MISSING_SERVICE_DETAIL }],
        state: stateWithCompaction,
        includeContextMarks,
        promptOnlyHost,
      })
  options.onComposed?.(event, plan)

  const deferAskLog = useHandoffCommit && plan.actions.length > 0
  if (plan.actions.length > 0) {
    pendingHandoffs.set(event, {
      event,
      env,
      options,
      baseState: stateWithCompaction,
      plan,
      isSessionEnd: event.kind === "session.end",
      ...(serverHandoff ? { serverHandoff } : {}),
      silentLogs: silentLogs || Boolean(explicitLogger),
      ...(deferAskLog
        ? {
            askLog: {
              call,
              explicitLogger,
              silentLogs,
              moments,
              reachable,
              waitMs,
              slowThreshold,
            },
          }
        : {}),
    })
    if (event.kind !== "session.end") writeSessionState(event.ide, event.sessionId, stateWithCompaction, env)
  } else {
    const { nextState } = applyToolHandoffState(stateWithCompaction, plan, { sayEmitted: false, emittedWithdrawalIds: new Set() })
    const finalState: SessionState = serverHandoff ? { ...nextState, arriving: [], waiting: [] } : nextState
    if (event.kind === "session.end") forgetSessionState(event.ide, event.sessionId, env)
    else writeSessionState(event.ide, event.sessionId, finalState, env)
  }

  options.publishStatus?.(event.sessionId, { state: reachable ? "reachable" : "unreachable", waitMs, missing: plan.missingReasons })
  if (!deferAskLog) {
    recordHookAskOutcome({
      call,
      silentLogs,
      env,
      sessionId: event.sessionId,
      moments,
      reachable,
      waitMs,
      slowThreshold,
      deliveries: plan.composition.placedPrompts.length,
      tokens: estimateTokens(plan.composition.text),
      missingReasons: plan.missingReasons,
    })
    explicitLogger?.close(0)
  }
  return plan.actions
}

function reportActions(report: ActionReport): readonly Action[] {
  return report.action.kind === "withdraw" ? [{ kind: "say", text: report.action.text }] : []
}

function turnKeyOf(promptId: string | undefined, prompt: string): string {
  return promptId || createHash("sha1").update(prompt ?? "").digest("hex").slice(0, 16)
}

function newTurn(state: SessionState, turnKey: string, prompt: string): SessionState {
  return { ...state, turnKey, prompt, injected: [], ignoredPromptIds: [] }
}
