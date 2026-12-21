/**
 * The delivery of the project handbooks.
 *
 * Full OpenCode V2 Project Handbook Manager powered by `conditional-instruction-injection`.
 *
 * Implements the 3-Layer Target Identification Pipeline:
 * - Layer 1: Deterministic signals (repos, paths, hosts, keywords — auto-extracted + explicit hints)
 * - Layer 2: Calibrated JSON/2-line LLM tie-breaker enriched with Layer 1 signals & Request Contract state
 *
 * The layers 1 and 2 are run by the service of the machine: the adapter asks the service
 * which project handbook fits the work and uses the answer.
 * Plus per-target conditional instructions registered on the shared `RizzstructionsEngine` hub.
 *
 * The parts of the delivery live in modules of their own: the state of the sessions, the craft
 * domains, the usage manuals, the identification of the work and the events of the session.
 * This module wires them together.
 */

import { existsSync } from "node:fs"
import { join } from "node:path"
import { defaultWrapText } from "./helpers.js"
import { createRizzstructionsLogger } from "../logging/logger.js"
import {
  extractAllTargetSignals,
  extractDomainSignals,
  extractUseScopeSignals,
  normalizeTargetScopes,
  readTargetRegistry,
} from "./registry.js"
import { SessionStates } from "./handbook-session.js"
import { createHandbookStatus } from "./handbook-status.js"
import { createHandbookScopes } from "./handbook-scopes.js"
import { createHandbookDomains } from "./handbook-domains.js"
import { createHandbookIdentification } from "./handbook-identification.js"
import { createHandbookEvents } from "./handbook-events.js"
import type { HandbookContext } from "./handbook-context.js"
import type { ServiceClientOptions } from "../service/client.js"
import type { SwitchDeps } from "./switch.js"
import type { McpServerSpec } from "./types.js"
import type {
  ProjectHandbooks,
  ProjectHandbooksAnswer,
  ProjectHandbooksEvent,
  ProjectHandbooksOptions,
} from "./handbook-types.js"

export type {
  ProjectHandbooks,
  ProjectHandbooksAnswer,
  ProjectHandbooksEvent,
  ProjectHandbooksOptions,
} from "./handbook-types.js"

export function createProjectHandbooks(options: ProjectHandbooksOptions): ProjectHandbooks {
  const { configDir } = options
  const program = options.program ?? "opencode"
  const service: ServiceClientOptions = {
    url: options.serviceUrl,
    startOnDemand: options.startOnDemand,
    env: options.env,
    timeoutMs: options.timeoutMs,
  }
  const wrapText = options.wrapText ?? defaultWrapText
  // The events of the project handbooks go into the archive of the program; a directory
  // that the caller names holds the archive of that delivery.
  const logger = createRizzstructionsLogger(options.logDir ? { logDir: options.logDir } : {})

  const registry = readTargetRegistry(configDir)

  if (!registry) {
    logger.info("the registry of the targets is not there", { event: "rizzstructions.registry.absent", path: join(configDir, "targets.json") })
    return { handle: async () => ({}) }
  }

  const targetNames = Object.keys(registry.targets ?? {})
  const targetList = targetNames.length ? targetNames.join(", ") : "(none)"
  const alwaysSkills = [...(registry.general?.alwaysSkills ?? [])]

  const ctx: HandbookContext = {
    options,
    program,
    service,
    wrapText,
    logger,
    registry,
    configDir,
    signalsByTarget: extractAllTargetSignals(registry, configDir),
    useSignalsByTarget: extractUseScopeSignals(registry),
    domainSignals: extractDomainSignals(registry),
    sessions: new SessionStates(options),
    /** Register the MCP servers of a project handbook with the host. */
    registerMcpServers: async (servers: readonly McpServerSpec[]) => {
      await options.registerMcpServers?.(servers)
    },
  }

  const status = createHandbookStatus(ctx)
  const scopes = createHandbookScopes(ctx, status)
  const domains = createHandbookDomains(ctx, status)

  /**
   * Load the `develop` scope of a project handbook: its MCP servers and its place in the session.
   *
   * The rules of the handbook travel with the transcript of the session: the service reads
   * them from the disk and delivers them like every other prompt, and a handbook that leaves
   * the session is announced with the notice of the withdrawal. The skills are given out by
   * `syncSessionSkills`, together with the skills of the overlays and the domains, so that the
   * catalogue of the server stays in step with every session that holds a skill.
   */
  const loadSet = async (sessionID: string, handbooks: readonly string[]): Promise<void> => {
    const current = ctx.sessions.state(sessionID)

    // The rules of the project handbooks travel with the transcript of the session: the
    // service reads them from the disk and delivers them like every other prompt.
    for (const id of handbooks) {
      const spec = registry.targets?.[id]
      const rules = spec ? normalizeTargetScopes(spec).develop.rules : undefined
      if (!rules) continue
      const path = join(configDir, rules)
      if (!existsSync(path)) {
        logger.warn("the rules of the project handbook are not on the disk", { event: "rizzstructions.rules.missing", session_id: sessionID, path })
      }
    }

    await ctx.registerMcpServers(handbooks.flatMap((id) => {
      const spec = registry.targets?.[id]
      return (spec ? normalizeTargetScopes(spec).develop.mcpServers : []) ?? []
    }))

    current.handbooks = [...handbooks]
    current.tentative = false
    current.writeStreak = undefined
    domains.syncProjectDomains(current, current.handbooks)
    await scopes.loadUseScopes(sessionID)
    await domains.loadDomains(sessionID)
    await status.publishTargetState(sessionID, current)
    status.publishTargetStatus(sessionID, current)
    logger.info("the set of the project handbooks is loaded", { event: "rizzstructions.set.loaded", session_id: sessionID, target: current.handbooks.join(","), use: [...current.useTargets].join("|") })
  }

  /**
   * What the switch needs from the adapter: the rules of a project handbook, the status, the log.
   */
  const switchDeps: SwitchDeps = {
    loadSet,
    publishInjection: options.publishInjection,
    log: logger,
  }

  const identification = createHandbookIdentification(ctx, { loadSet, domains, status })
  const events = createHandbookEvents(ctx, {
    status,
    scopes,
    domains,
    identification,
    loadSet,
    switchDeps,
  })

  logger.info("the plugin of the project handbooks is ready", { event: "rizzstructions.plugin.ready", targets: targetList, general_always: alwaysSkills.join("|") })

  /**
   * Answer the events of the delivery.
   *
   * The prompt and the tool call carry the work of the session; the turn that follows them
   * speaks what the delivery knows. The release of the session happens when it ends.
   */
  const handle = async (event: ProjectHandbooksEvent): Promise<ProjectHandbooksAnswer> => {
    switch (event.kind) {
      case "prompt": {
        await events.handlePrompt(event)
        const spoken = await events.handleContext(event)
        return spoken.length > 0 ? { say: spoken.join("\n\n") } : {}
      }
      case "context": {
        const spoken = await events.handleContext(event)
        return spoken.length > 0 ? { say: spoken.join("\n\n") } : {}
      }
      case "tool.before": {
        await events.handleToolBefore(event)
        return {}
      }
      case "session.end": {
        ctx.sessions.release(event.sessionID)
        return {}
      }
    }
  }

  return { handle }
}
