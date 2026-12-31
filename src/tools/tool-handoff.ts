import type { Event, ToolHandoffOutcome } from "@cmoniq/cmoniq-ide-adapter"
import type { Logger } from "@cmoniq/cmoniq-logging"
import { estimateTokens } from "../core/prompt.js"
import { reportServiceHandoff } from "../service/client.js"
import type { ServiceHandoffPlan } from "../service/protocol.js"
import { applyToolHandoffState, type ComposedToolPlan } from "./compose-tool-plan.js"
import { recordHookAskOutcome, type AskOutcomeLine } from "./log-ask-outcome.js"
import type { RizzstructionsToolOptions } from "./rizzstructions-tool.js"
import { forgetSessionState, writeSessionState, type SessionState } from "./session-state.js"

/** Deferred hook-ask telemetry waiting for `Tool.onHandoff` emission confirmation. */
export interface PendingAskLog {
  readonly call: AskOutcomeLine | undefined
  readonly explicitLogger: Logger | undefined
  readonly silentLogs: boolean
  readonly moments: readonly string[]
  readonly reachable: boolean
  readonly waitMs: number
  readonly slowThreshold: number
}

/** In-flight tool action plan awaiting host handoff confirmation. */
export interface PendingToolHandoff {
  readonly event: Event
  readonly env: NodeJS.ProcessEnv
  readonly options: RizzstructionsToolOptions
  readonly baseState: SessionState
  readonly plan: ComposedToolPlan
  readonly isSessionEnd: boolean
  readonly serverHandoff?: ServiceHandoffPlan
  readonly silentLogs: boolean
  readonly askLog?: PendingAskLog
}

/** Finalize one in-flight tool handoff once the IDE host reports action dispositions. */
export async function commitToolHandoff(
  outcome: ToolHandoffOutcome,
  pendingHandoffs: WeakMap<Event, PendingToolHandoff>,
): Promise<void> {
  const pending = pendingHandoffs.get(outcome.event)
  if (!pending) return
  pendingHandoffs.delete(outcome.event)

  const { event, env, options, baseState, plan, isSessionEnd, serverHandoff, silentLogs } = pending
  const actionByIndex = new Map(outcome.actions.map((entry) => [entry.index, entry]))
  const sayOutcome = plan.sayActionIndex !== undefined ? actionByIndex.get(plan.sayActionIndex) : undefined
  const directiveOutcome =
    plan.compactionActionIndex !== undefined ? actionByIndex.get(plan.compactionActionIndex) : undefined
  const sayEmitted = sayOutcome?.status === "emitted"
  const emittedWithdrawalIds = new Set<string>()
  const withdrawalOutcomes: {
    readonly id: string
    readonly status: NonNullable<typeof sayOutcome>["status"]
    readonly boundary?: string
  }[] = []
  for (const { actionIndex, withdrawal } of plan.withdrawalActionIndices) {
    const entry = actionByIndex.get(actionIndex)
    const status = entry?.status ?? "unconfirmed"
    withdrawalOutcomes.push({
      id: withdrawal.id,
      status,
      ...(entry?.boundary ? { boundary: entry.boundary } : {}),
    })
    if (status === "emitted" || status === "replaced") emittedWithdrawalIds.add(withdrawal.id)
  }

  if (serverHandoff?.awaitsConfirmation) {
    await reportServiceHandoff(
      {
        program: event.ide,
        session: event.sessionId,
        eventId: serverHandoff.eventId,
        epoch: serverHandoff.epoch,
        ...(sayOutcome ? { sayStatus: sayOutcome.status, sayBoundary: sayOutcome.boundary } : {}),
        ...(directiveOutcome ? { compactionDirectiveStatus: directiveOutcome.status } : {}),
        ...(withdrawalOutcomes.length > 0 ? { withdrawals: withdrawalOutcomes } : {}),
      },
      { env, silent: silentLogs, startOnDemand: false },
    )
  }

  const { nextState, emittedPrompts, emittedWithdrawals } = applyToolHandoffState(baseState, plan, {
    sayEmitted,
    emittedWithdrawalIds,
  })
  const finalState: SessionState = serverHandoff ? { ...nextState, arriving: [], waiting: [] } : nextState
  for (const prompt of emittedPrompts) {
    options.publishInjection?.(event.sessionId, prompt.owner, prompt.id, prompt.text, undefined, prompt.label)
  }
  for (const withdrawal of emittedWithdrawals) {
    options.publishInjection?.(
      event.sessionId,
      withdrawal.owner,
      withdrawal.id,
      withdrawal.text,
      undefined,
      withdrawal.label,
    )
  }
  if (isSessionEnd) forgetSessionState(event.ide, event.sessionId, env)
  else writeSessionState(event.ide, event.sessionId, finalState, env)

  if (pending.askLog) {
    const { call, explicitLogger, silentLogs: logSilent, moments, reachable, waitMs, slowThreshold } = pending.askLog
    recordHookAskOutcome({
      call,
      silentLogs: logSilent,
      env,
      sessionId: event.sessionId,
      moments,
      reachable,
      waitMs,
      slowThreshold,
      deliveries: emittedPrompts.length,
      tokens: sayEmitted ? estimateTokens(plan.composition.text) : 0,
      missingReasons: plan.missingReasons,
    })
    explicitLogger?.close(0)
  }
}
