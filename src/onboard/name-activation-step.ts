/**
 * The step with which the developer activates the hooks in the session that runs (`SRQ-RIZ-095`).
 *
 * An agentic IDE reads new hooks only at certain moments, and an agent cannot bring them about. So
 * the step is named for the developer, and it never counts as an open step of the agent.
 */
import {
  agentSessionOf,
  detectAgenticIde,
  IDE_PLUGIN_DESCRIPTIONS,
  idePluginSlotStatus,
  resolveInterfaceModulePath,
} from "@cmoniq/cmoniq-ide-adapter"
import { hasSessionState } from "../tools/session-state.js"

/** The step for the session of the environment; `undefined` when a hook has run in it or no session is named. */
export function nameActivationStep(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const session = agentSessionOf(env)
  const ide = detectAgenticIde(env)
  if (!session || !ide || hasSessionState(ide, session, env)) return undefined
  const step = IDE_PLUGIN_DESCRIPTIONS[ide].activationStep
  const { installed } = idePluginSlotStatus(ide, resolveInterfaceModulePath(), env)
  return installed ? step : `run "rizzstructions init --yes --ide ${ide}" first, then ${step}`
}
