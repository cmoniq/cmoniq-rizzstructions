import { RizzstructionsEngine } from "../core/engine.js"
import { detectMachineEnv } from "../core/machine-env.js"
import { SessionQueue } from "../core/session-queue.js"
import { CONTRACT_STATE_NAMESPACE } from "../conditional-instructions/contract-snapshot.js"
import { openRequestTexts } from "../core/open-requests.js"
import { ContractStore, restoreContract } from "./contract-store.js"
import { currentFocus, publishFocus, publishManuals } from "./focus.js"
import { SessionMemory } from "./session-memory.js"
import { readTargetRegistry } from "../targets/registry.js"
import { scopesForMachineEnv, scopesUnderFocus, selectedScopes } from "../targets/session-scopes.js"
import type { TargetSessionSnapshot } from "../targets/types.js"
import {
  sessionKey,
  type MachineStatePublication,
  type ServiceDelivery,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type ServiceHandoffAnswer,
  type ServiceHandoffReport,
  type ServiceIdentificationRequest,
  type ServiceMissing,
  type ServiceMomentRecord,
  type ServiceSession,
  type StatePublication,
} from "./protocol.js"
import { CompanionSessionCoordinator } from "../companions/companion-session-coordinator.js"
import type { ContributionPublishOutcome } from "../contributions/contribution-store.js"
import type { ContributionStatusView } from "../contributions/contribution-types.js"
import {
  publishSessionOrMachineContribution,
  readContributionStatus,
  sessionTargetOfContribution,
  syncSessionContributions,
} from "../contributions/session-contribution-sync.js"
import { rememberRecentPath } from "./skills.js"
import { AddedLineTracker } from "./added-line-tracker.js"
import { instructionPayload, notifiedDelivery } from "./delivery.js"
import { type IdentificationOutcome } from "./identification.js"
import { SessionHandbookResolver } from "./handbook-resolution.js"
import {
  identifyWithinTheMoment,
  publishIdentifiedScope,
  recordPublishedTargetSnapshot,
  resolveEvaluatedSessionScope,
} from "./session-scope.js"
import { mergeScopeHandbooks } from "./scope.js"
import { RuleCache } from "./rule-cache.js"
import { publishedFailures } from "./published-failures.js"
import { executeSessionDelivery } from "./evaluate-session-delivery.js"
import { openEventOutcomes, type EventHttpContext } from "./event-outcome.js"
import type { HandoffCommitDeps } from "./handoff-commit.js"
import { SessionHandoffManager } from "./session-handoff.js"
import { MomentLog, type MomentListener } from "./moment-log.js"
import type { HistoryStore } from "./history-store.js"
import type { ModelAccess } from "./model-access.js"

/** The options of the sessions of the service. */
export interface ServiceSessionsOptions {
  /** The directory the registry of the rules is read from. */
  readonly configDir: string
  /** The directory that remembers the sessions over a restart; without it they live in memory. */
  readonly memoryDir?: string
  /** The file that keeps the contracts of the sessions over a restart; without it they live in memory. */
  readonly contractFile?: string
  /** Optional model access used only when deterministic signals do not decide. */
  readonly model?: ModelAccess
  /** Optional history store recording session steps for inspection views. */
  readonly history?: HistoryStore
  /** Environment used to locate machine-wide config such as `cmoniq-tools.json`. */
  readonly env?: NodeJS.ProcessEnv
  /** Optional machine environment override (defaults to `detectMachineEnv()`). */
  readonly machineEnv?: readonly string[]
}

/**
 * The sessions of the service: the state the programs publish and the instructions that are due.
 *
 * Every session of every program has its own engine, so that the state, the counters and the
 * ledgers of one session never reach another one — the sessions of two programs stay apart
 * even when they carry the same id.
 */
export class ServiceSessions {
  private readonly engines = new Map<string, RizzstructionsEngine>()
  /** The sessions the service holds, with the program that owns them. */
  private readonly live = new Map<string, ServiceSession>()
  /** What the service knows about the sessions: it outlives the service. */
  private readonly memory: SessionMemory
  /** The environment of the machine the service runs on. */
  private readonly machineEnv: readonly string[]
  /** The rules of the service, compiled once per directory and set of channels. */
  private readonly ruleCache: RuleCache
  /** The instructions a program asked the service to make to its session. */
  private readonly notifications = new Map<string, ServiceDelivery[]>()
  /** The moments the service recorded, per program. */
  private readonly momentLog = new MomentLog()
  /** The contracts of the sessions: they outlive the service. */
  private readonly contracts: ContractStore
  /** The project handbooks every session wore when it was published the last time. */
  private readonly targets = new Map<string, readonly string[]>()
  /** Sessions currently wearing an un-published deterministic fallback scope snapshot. */
  private readonly fallbackScopes = new Set<string>()
  private readonly addedLines = new AddedLineTracker()
  /** Companion-boundary coordinator for machine-wide companion state and confirmed delivery effects. */
  private readonly companions: CompanionSessionCoordinator
  /** Service-side per-session handbook resolution (active paths, hosts, task project, and LLM tie-breaker). */
  private readonly handbooks: SessionHandbookResolver
  /** Serializes overlapping evaluations for the same session while keeping other sessions independent. */
  private readonly sessionQueue = new SessionQueue()
  /** Coordinates two-phase handoff confirmation (`POST /handoff`) and authoritative pending queues. */
  private readonly handoffs: SessionHandoffManager

  constructor(private readonly options: ServiceSessionsOptions) {
    // The environment of the machine is detected once, at the start of the service.
    this.machineEnv = options.machineEnv ?? detectMachineEnv()
    this.memory = new SessionMemory(this.options.memoryDir)
    this.handoffs = new SessionHandoffManager(this.memory)
    this.contracts = new ContractStore(this.options.contractFile)
    this.companions = new CompanionSessionCoordinator({
      contributions: this.memory.contributions,
      storedContributions: this.memory.storedContributions,
    })
    this.ruleCache = new RuleCache(this.machineEnv, options.env, this.companions.contributions)
    const { configDir, model } = this.options
    this.handbooks = new SessionHandbookResolver({ configDir, ...(model ? { model } : {}) }, this.memory.calledManuals)
  }

  /** The engine of a session — the state and the ledgers of the session live there. */
  private engine(session: ServiceSession): RizzstructionsEngine {
    const key = sessionKey(session)
    this.live.set(key, { program: session.program, session: session.session })
    let engine = this.engines.get(key)
    if (!engine) {
      engine = new RizzstructionsEngine()
      engine.setMachineEnv(this.machineEnv)
      this.memory.recall(engine, key)
      restoreContract(engine, key, this.contracts.of(key))
      this.engines.set(key, engine)
    }
    return engine
  }

  /** The sessions the service keeps right now. */
  liveSessions(): readonly ServiceSession[] { return [...this.live.values()] }

  /** How many sessions the service keeps — one per program and session id. */
  sessionCount(): number { return this.engines.size }

  /** The state a program published for a session, under a namespace. */
  stateOf(session: ServiceSession, namespace: string): unknown {
    const key = sessionKey(session)
    // After a restart a program may ask for a state before the first event of the session.
    const isKnown = this.engines.has(key) || this.contracts.of(key) !== undefined || this.memory.holds(key)
    return isKnown ? this.engine(session).getState(key, namespace) : undefined
  }

  /** A program publishes the state of its session under a namespace. */
  publish(publication: StatePublication): void {
    const engine = this.engine(publication)
    const key = sessionKey(publication)
    engine.setState(key, publication.namespace, publication.value)
    if (publication.namespace === CONTRACT_STATE_NAMESPACE) this.contracts.keep(key, publication.value)
    this.companions.onSessionStatePublished(key, publication.namespace, publication.value)

    if (publication.namespace === "target") {
      recordPublishedTargetSnapshot({
        key,
        publication,
        fallbackScopes: this.fallbackScopes,
        targets: this.targets,
        syncPublished: (k, s) => this.handbooks.syncPublished(k, s),
        recordMoment: (s, n, p) => this.momentLog.record(s, n, p),
        keepMemory: () => this.memory.keep(engine, key),
        env: this.options.env,
      })
    }

    if (!publication.notify) return
    const queued = this.notifications.get(key) ?? []
    queued.push(notifiedDelivery(publication.notify))
    this.notifications.set(key, queued)
  }

  /** Publish machine-wide state (such as companion live snapshots) without creating a fake session. */
  publishMachineState(publication: MachineStatePublication): void {
    this.companions.publishMachineState(publication)
  }

  /** Read the latest machine-wide state published under a namespace. */
  machineStateOf(namespace: string): unknown {
    return this.companions.machineStateOf(namespace)
  }

  /** Validate and store one per-session or machine-wide generic contribution (`SRQ-RIZ-109`). */
  publishContribution(body: unknown, nowMs?: number): ContributionPublishOutcome {
    const target = sessionTargetOfContribution(body)
    if (target && !this.engines.has(sessionKey(target)) && this.memory.holds(sessionKey(target))) this.engine(target)
    const outcome = publishSessionOrMachineContribution(this.companions.contributions, body, this.options.env ?? process.env, nowMs)
    if (outcome.ok && target) this.memory.keep(this.engine(target), sessionKey(target))
    return outcome
  }

  /** Read observable lifecycle status for one generic contribution (`GET /state?...&contribution=`). */
  contributionStatusOf(query: { readonly scope: "machine"; readonly canonicalId: string } | { readonly scope: "session"; readonly program: string; readonly session: string; readonly canonicalId: string }, nowMs?: number): ContributionStatusView | undefined {
    if (query.scope === "session" && !this.engines.has(sessionKey(query)) && this.memory.holds(sessionKey(query))) this.engine(query)
    return readContributionStatus(this.companions.contributions, query, this.options.env ?? process.env, nowMs)
  }

  /** Resolve the project handbook(s) for a prompt or tool call of a session. */
  async identify(request: ServiceIdentificationRequest): Promise<IdentificationOutcome> {
    const engine = this.engine(request)
    const contract = this.stateOf(request, "contract")
    const focus = currentFocus(request.session, contract)
    const outcome = await this.handbooks.identify(request, { contract, focused: focus !== undefined })
    publishManuals(engine, sessionKey(request), focus, this.manualsCalledIn(sessionKey(request)))
    return outcome
  }

  /** The usage manuals that the tool calls of a session selected. */
  private manualsCalledIn(key: string): readonly string[] { return [...(this.memory.calledManuals.get(key) ?? [])] }

  /**
   * The identification of the work of a session, as far as the moment that waits for it goes.
   *
   * The identification that comes late is published for the session — the scope of the work
   * belongs to it from then on.
   */
  private async identifyForSession(
    key: string,
    request: ServiceEventRequest,
  ): Promise<IdentificationOutcome | undefined> {
    return await identifyWithinTheMoment(
      this.handbooks.identifyForMoments(request, this.stateOf(request, "contract")),
      (identification) => publishIdentifiedScope(this.engines.get(key), key, request, identification, this.options.configDir, this.options.env),
    )
  }

  /** The moments a program has not seen yet — the log holds the cursor of every program. */
  momentsOf(program: string, after = 0): { readonly moments: readonly ServiceMomentRecord[]; readonly cursor: number } {
    return this.momentLog.momentsOf(program, after)
  }

  /** Subscribe to moments appended for a program (used by `GET /moments?follow=true`). */
  subscribeMoments(program: string, listener: MomentListener): () => void {
    return this.momentLog.subscribe(program, listener)
  }

  /** The failures the publishers of this session reported as the state of their namespace. */
  private failures(session: ServiceSession): ServiceMissing[] {
    const key = sessionKey(session)
    const sessions = this.engines.get(key)?.exportSessions()
    return publishedFailures(sessions?.find((entry) => entry.sessionID === key)?.state)
  }

  /** Finalize any remaining uncommitted handoffs as `"unknown"` on service shutdown. */
  close(): void {
    this.handoffs.finalizeAllDangling((key) => {
      const engine = this.engines.get(key)
      return engine ? this.handoffDeps(engine) : undefined
    })
  }

  /**
   * Commit or roll back one in-flight event according to its observable IDE handoff outcome (`POST /handoff`).
   *
   * It runs beside the queue of the session: the next event of the session waits in the queue for this report.
   */
  commitHandoff(report: ServiceHandoffReport): ServiceHandoffAnswer {
    const key = sessionKey(report)
    const engine = this.engines.get(key)
    return engine ? this.handoffs.applyReport(key, report, this.handoffDeps(engine)) : { ok: true, applied: false, reason: "unknown-event" }
  }

  private handoffDeps(engine: RizzstructionsEngine): HandoffCommitDeps {
    return {
      engine,
      memory: this.memory,
      companions: this.companions,
      ...(this.options.history ? { history: this.options.history } : {}),
      onDeletedSession: (key) => this.deleteSessionState(key, engine),
    }
  }

  private deleteSessionState(key: string, engine: RizzstructionsEngine): void {
    this.handoffs.deleteSession(key)
    this.handbooks.clearSession(key)
    this.memory.forget(key)
    this.companions.deleteSession(key)
    this.contracts.forget(key)
    this.addedLines.forget(key)
    engine.clearSession(key)
    for (const store of [this.engines, this.live, this.targets, this.notifications]) store.delete(key)
    this.fallbackScopes.delete(key)
  }

  /** Evaluate the instructions due for the moments of a session (serialized per session). */
  async evaluate(request: ServiceEventRequest, http?: EventHttpContext): Promise<ServiceEventAnswer> {
    const arrivedAt = Date.now()
    return this.sessionQueue.run(sessionKey(request), () => this.evaluateSession(request, arrivedAt, http))
  }

  private async evaluateSession(request: ServiceEventRequest, arrivedAt: number, http?: EventHttpContext): Promise<ServiceEventAnswer> {
    const key = sessionKey(request)
    const engine = this.engine(request)
    await this.handoffs.settleInFlight(key, arrivedAt, this.handoffDeps(engine))
    const observeOnly = request.observeOnly === true
    const flushCompaction = !observeOnly && engine.hasPendingCompaction(key)
    const effectiveRequest: ServiceEventRequest =
      flushCompaction && !request.moments.includes("compaction")
        ? { ...request, moments: ["compaction", ...request.moments] }
        : request
    const outcomes = openEventOutcomes(effectiveRequest, http)
    const configDir = request.configDir ?? this.options.configDir
    const registry = readTargetRegistry(configDir)
    const catalogue = await this.ruleCache.registerRules(engine, registry, configDir, request.program)

    const missing: ServiceMissing[] = observeOnly ? [] : this.failures(request)
    const facts = request.overrides ?? {}
    const contractState = this.stateOf(request, "contract")
    const published = this.stateOf(request, "target") as TargetSessionSnapshot | undefined
    const focus = publishFocus(engine, key, request.session, contractState)
    const { identification: observed, changedPaths, pathMatched } = this.handbooks.observeEvent(request, registry, published, {
      contract: contractState,
      focused: focus !== undefined,
    })
    const calledManuals = this.manualsCalledIn(key)
    publishManuals(engine, key, focus, calledManuals)
    const merged = observed ? mergeScopeHandbooks(registry, published, request, observed) : undefined
    const currentPublished = merged ?? published
    if (merged) engine.setState(key, "target", merged)

    const decided = currentPublished !== undefined && currentPublished.derived === true
    const reported = this.memory.reported.get(key) ?? new Set<string>()
    this.memory.reported.set(key, reported)

    const identification = decided || observeOnly || focus ? undefined : await this.identifyForSession(key, request)
    if (identification && !identification.ok && !reported.has("model-unavailable")) {
      if (request.commitMode !== "handoff") reported.add("model-unavailable")
      missing.push({ owner: "rizzstructions", reason: "model-unavailable", detail: identification.error.message })
    }
    const identified = observed ?? (identification?.ok ? identification.identification : undefined)
    const recentPaths = rememberRecentPath(this.memory.recentPaths, key, facts.path)
    const scope = resolveEvaluatedSessionScope({
      engine, key, registry, configDir, request, published, currentPublished, decided, identified, recentPaths, fallbackScopes: this.fallbackScopes, env: this.options.env,
    })

    const openRequests = openRequestTexts(contractState)
    this.companions.syncForEvaluation(engine, key, {
      program: request.program, ...(request.idePid !== undefined ? { idePid: request.idePid } : {}),
      ...(facts.model ? { model: facts.model } : {}), ...(scope ? { scope } : {}), ...(focus ? { focus } : {}),
      contract: contractState, recentPaths, changedPaths,
      ...(facts.path ? { path: facts.path } : {}), ...(facts.command ? { command: facts.command } : {}),
      ...(facts.prompt ? { prompt: facts.prompt } : {}), openRequests,
      turn: engine.turnOf(key) + (effectiveRequest.moments.includes("prompt") ? 1 : 0),
    })

    for (const moment of effectiveRequest.moments) {
      if (moment === "prompt") engine.noteUserPrompt(key)
      if (moment === "post-tool") engine.noteToolCall(key)
    }

    const added = await this.addedLines.observe(engine, key, effectiveRequest)
    missing.push(...added.missing)
    const payload = instructionPayload(facts, changedPaths, added.lines)
    const activeScopes = scopesUnderFocus(focus, selectedScopes(scope), calledManuals)
    const scoped = registry ? scopesForMachineEnv(registry, activeScopes, this.machineEnv) : activeScopes
    const deleted = effectiveRequest.moments.includes("session-deleted")
    const env = this.options.env ?? process.env
    syncSessionContributions({
      companions: this.companions, engine, key, request: effectiveRequest,
      compiledContributions: catalogue.compiledContributions, scope, activeScopes: scoped,
      changedPaths, machineEnv: this.machineEnv, env,
    })

    return executeSessionDelivery({
      key, engine, request: effectiveRequest, observeOnly, deleted, registry, payload,
      activeScopes: scoped, missing, reported, identified, focus, pathMatched, outcomes,
      notifications: this.notifications, memory: this.memory, companions: this.companions,
      compiledContributions: catalogue.compiledContributions, env, handoffs: this.handoffs,
      handoffDeps: this.handoffDeps(engine),
      ...(this.options.history ? { history: this.options.history } : {}),
      onDeletedSession: () => this.deleteSessionState(key, engine),
    })
  }
}
