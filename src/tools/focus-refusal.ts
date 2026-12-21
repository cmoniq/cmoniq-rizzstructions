import type { Action, Event } from "@cmoniq/cmoniq-ide-adapter"
import { refusalOfWriteWithoutFocus } from "../core/focus-gate.js"
import type { HookFactOverrides, ServiceMoment } from "../service/protocol.js"

/** What the tool knows of the session before a tool call. */
export interface SessionState {
  /** The working directory of the session. */
  readonly cwd?: string
}

/** What the moment before a tool call means for the session. */
export interface ToolBeforeOutcome {
  /** The refusal of the call, when the call is refused. */
  readonly refusal?: Action
  /** The facts of the moment. */
  readonly facts: HookFactOverrides
  /** The moments of the moment. */
  readonly moments: ServiceMoment[]
}

/**
 * The moment before a tool call.
 *
 * Without rattorney the focus of the session names the work: a write without a focus is
 * refused, and the agent is told to name the work first.
 */
export function toolBeforeOutcome(
  event: Event,
  state: SessionState,
  env: NodeJS.ProcessEnv,
): ToolBeforeOutcome {
  const before = event.kind === "tool.before" ? event : undefined
  if (!before) return { facts: {}, moments: [] }
  const refusal = refusalOfWriteWithoutFocus(
    {
      session: before.sessionId,
      ...(before.tool ? { tool: before.tool } : {}),
      ...(before.command ? { command: before.command } : {}),
    },
    env,
  )
  if (refusal) return { refusal, facts: {}, moments: [] }
  return {
    facts: {
      ...(before.tool ? { tool: before.tool } : {}),
      ...(before.path ? { path: before.path } : {}),
      ...(before.command ? { command: before.command } : {}),
      ...(state.cwd ? { cwd: state.cwd } : {}),
    },
    moments: ["pre-tool"],
  }
}
