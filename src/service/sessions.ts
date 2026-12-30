import { RizzstructionsEngine } from "../core/engine.js"
import { detectMachineEnv } from "../core/machine-env.js"
import { CONTRACT_STATE_NAMESPACE } from "../conditional-instructions/contract-snapshot.js"
import { openRequestTexts } from "../core/open-requests.js"
import { ContractStore, restoreContract } from "./contract-store.js"
import { currentFocus, publishFocus, publishManuals } from "./focus.js"
import { SessionMemory } from "./session-memory.js"
import { NO_SKILLS, stepSkills } from "../skills/held-skills.js"
import { wrongHintsOf } from "../targets/match-hints.js"
import { readTargetRegistry } from "../targets/registry.js"
import { scopesForMachineEnv, scopesUnderFocus, selectedScopes } from "../targets/session-scopes.js"
import type { TargetIdentificationResult, TargetRegistry, TargetSessionSnapshot } from "../targets/types.js"
import {
  sessionKey,
  type MachineStatePublication,
  type ServiceDelivery,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type ServiceIdentificationRequest,
  type ServiceMissing,
  type ServiceMoment,
  type ServiceMomentRecord,
  type ServiceSession,
  type ServiceWithdrawal,
  type StatePublication,
} from "./protocol.js"
import { SessionIdeMcpState } from "./session-ide-mcp-state.js"
import { SessionQuotaAdviceState } from "./session-quota-advice-state.js"
import { SessionWakeupState } from "./session-wakeup-state.js"
import { formatSkillStepDeliveries, rememberRecentPath, resolveServiceSkills } from "./skills.js"
import { AddedLineTracker } from "./added-line-tracker.js"
import { instructionPayload, notifiedDelivery, sortDeliveries } from "./delivery.js"
import { type IdentificationOutcome } from "./identification.js"
import { SessionHandbookResolver } from "./handbook-resolution.js"
import { identifyWithinTheMoment, persistActiveSessionTargets, publishIdentifiedScope } from "./session-scope.js"
import { identifiedSnapshot, mergeScopeHandbooks, refreshScopeDomains } from "./scope.js"
import { RuleCache } from "./rule-cache.js"
import { undeliveredInstructions } from "./missing.js"
import { publishedFailures } from "./published-failures.js"
import { registryDeliveries } from "./registry-deliveries.js"
import { openEventOutcomes, type EventHttpContext } from "./event-outcome.js"
import { MomentLog, type MomentListener } from "./moment-log.js"
import { writeHistory } from "./history-writer.js"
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

/** The moments that can bring a skill: before a tool call, nothing is handed over. */
const SKILL_STEP_MOMENTS = new Set<ServiceMoment>(["prompt", "post-tool", "compaction"])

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
  /** Session-to-IDE PID links and machine-wide stale MCP server state. */
  private readonly ideMcp = new SessionIdeMcpState()
  private readonly addedLines = new AddedLineTracker()
  /** Machine-wide quota-advice snapshots pushed by quotapus and per-session dedup state. */
  private readonly quotaAdvice: SessionQuotaAdviceState
  /** Machine-wide deferred-wakeups snapshots pushed by rattorney and per-session dedup state. */
  private readonly wakeupState: SessionWakeupState
  /** Service-side per-session handbook resolution (active paths, hosts, task project, and LLM tie-breaker). */
  private readonly handbooks: SessionHandbookResolver

  constructor(private readonly options: ServiceSessionsOptions) {
    // The environment of the machine is detected once, at the start of the service: a prompt
    // or a scope may belong to one machine only.
    this.machineEnv = options.machineEnv ?? detectMachineEnv()
    this.ruleCache = new RuleCache(this.machineEnv, options.env)
    this.memory = new SessionMemory(this.options.memoryDir)
    this.contracts = new ContractStore(this.options.contractFile)
    this.quotaAdvice = new SessionQuotaAdviceState(this.memory.advisedTargets)
    this.wakeupState = new SessionWakeupState(this.memory.nudgedWakeUps)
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

    if (publication.namespace === "ide") {
      this.ideMcp.recordIdePid(key, (publication.value as { pid?: unknown } | undefined)?.pid)
    }

    if (publication.namespace === "target") {
      // A session may carry two project handbooks, so every one of them is a moment of its own.
      const snapshot = publication.value as TargetSessionSnapshot | undefined
      this.handbooks.syncPublished(key, snapshot)
      const handbooks = snapshot?.handbooks ?? []
      const known = this.targets.get(key) ?? []
      this.targets.set(key, [...handbooks])
      persistActiveSessionTargets(publication.session, handbooks, this.options.env)
      for (const handbook of handbooks) {
        if (known.includes(handbook)) continue
        this.momentLog.record(publication, "target.loaded", { target: handbook })
      }
      this.memory.keep(engine, key)
    }

    if (!publication.notify) return
    const queued = this.notifications.get(key) ?? []
    queued.push(notifiedDelivery(publication.notify))
    this.notifications.set(key, queued)
  }

  /** Publish machine-wide state (such as stale MCP servers or quota advice) without creating a fake session. */
  publishMachineState(publication: MachineStatePublication): void {
    this.ideMcp.publishMachineState(publication)
    this.quotaAdvice.publishMachineState(publication)
    this.wakeupState.publishMachineState(publication)
  }

  /** Read the latest machine-wide state published under a namespace. */
  machineStateOf(namespace: string): unknown {
    return this.ideMcp.machineStateOf(namespace)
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

  /**
   * The instructions that are due for the moments of a session.
   *
   * The instructions of the registry are the deterministic part — the same evaluation the hosts
   * do on their own. The instructions that need the state of the session are the rules of the
   * engine, and they see the state the programs published.
   */
  async evaluate(request: ServiceEventRequest, http?: EventHttpContext): Promise<ServiceEventAnswer> {
    const key = sessionKey(request)
    const engine = this.engine(request)
    const observeOnly = request.observeOnly === true
    const flushCompaction = !observeOnly && this.memory.pendingCompaction.has(key)
    if (flushCompaction) this.memory.pendingCompaction.delete(key)
    const effectiveRequest: ServiceEventRequest =
      flushCompaction && !request.moments.includes("compaction")
        ? { ...request, moments: ["compaction", ...request.moments] }
        : request
    const outcomes = openEventOutcomes(effectiveRequest, http)
    const configDir = request.configDir ?? this.options.configDir
    const registry = readTargetRegistry(configDir)
    await this.ruleCache.registerRules(engine, registry, configDir, request.program)

    const deliveries: ServiceDelivery[] = []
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
      reported.add("model-unavailable")
      missing.push({ owner: "rizzstructions", reason: "model-unavailable", detail: identification.error.message })
    }
    const identified = observed ?? (identification?.ok ? identification.identification : undefined)
    const baseScope = decided
      ? currentPublished
      : identified
        ? identifiedSnapshot(registry, request, identified)
        : currentPublished
    const recentPaths = rememberRecentPath(this.memory.recentPaths, key, facts.path)
    const scope = refreshScopeDomains(registry, baseScope, request, recentPaths)
    if (scope && scope !== published) {
      engine.setState(key, "target", scope)
      persistActiveSessionTargets(request.session, scope.handbooks, this.options.env)
    }

    const openRequests = openRequestTexts(contractState)
    this.ideMcp.syncForEvaluation(engine, key, request.idePid)
    this.quotaAdvice.syncForEvaluation(engine, key, request.program, facts.model)
    this.wakeupState.syncForEvaluation(engine, key, {
      scope, focus, contract: contractState, recentPaths, changedPaths,
      path: facts.path, command: facts.command, prompt: facts.prompt, openRequests,
      turn: engine.turnOf(key) + (effectiveRequest.moments.includes("prompt") ? 1 : 0),
    })

    for (const moment of effectiveRequest.moments) {
      if (moment === "prompt") engine.noteUserPrompt(key)
      if (moment === "post-tool") engine.noteToolCall(key)
    }

    if (!observeOnly && effectiveRequest.moments.includes("compaction")) this.memory.removeIdleSkills(key, focus)
    const { joined, idle } = this.memory.waitingSkillsOf(key)
    const resolved = resolveServiceSkills(effectiveRequest, registry, configDir, {
      published: scope, joined, idle, recentPaths, focus, calledManuals, requests: openRequests, changedPaths, machineEnv: this.machineEnv,
    })

    const before = engine.getTrace(key).length
    const added = await this.addedLines.observe(engine, key, effectiveRequest)
    missing.push(...added.missing)
    const payload = instructionPayload(facts, changedPaths, added.lines)
    const due = await registryDeliveries(engine, key, effectiveRequest, payload)

    if (observeOnly) {
      if (request.moments.includes("compaction")) this.memory.pendingCompaction.add(key)
      this.memory.keep(engine, key)
      outcomes.end({ engine, key, groups: due.groups, extra: [], identified, focus, pathMatched })
      return { ok: true, deliveries: [], missing: [], withdrawals: [] }
    }

    const withdrawals: ServiceWithdrawal[] = [...due.withdrawals]
    deliveries.push(...due.deliveries)
    this.quotaAdvice.noteDelivered(key, due.deliveries)
    this.wakeupState.noteDelivered(key, due.deliveries)

    const trace = engine.getTrace(key)
    const fresh = trace.length >= before ? trace.slice(before) : trace
    missing.push(...undeliveredInstructions(fresh, resolved.refused, wrongHintsOf(registry), reported))

    const deleted = effectiveRequest.moments.includes("session-deleted")
    const shouldStepSkills = effectiveRequest.moments.some((moment) => SKILL_STEP_MOMENTS.has(moment)) || deleted
    let skillDeliveries: ServiceDelivery[] = []
    let skillReasons: Map<string, string> | undefined
    if (shouldStepSkills) {
      const stepped = stepSkills(this.memory.heldSkills.get(key) ?? NO_SKILLS, {
        skills: deleted ? [] : resolved.skills,
        compacted: effectiveRequest.moments.includes("compaction"),
      })
      this.memory.heldSkills.set(key, stepped.held)
      const formattedSkills = formatSkillStepDeliveries(stepped)
      withdrawals.push(...formattedSkills.withdrawals)
      skillDeliveries = formattedSkills.deliveries
      skillReasons = formattedSkills.reasons
      deliveries.push(...skillDeliveries)
    }

    const queued = this.notifications.get(key) ?? []
    this.notifications.set(key, [])
    deliveries.push(...queued)

    if (this.options.history) {
      const recordedFailures = this.memory.recordedFailures.get(key) ?? new Set<string>()
      this.memory.recordedFailures.set(key, recordedFailures)
      const activeScopes = scopesUnderFocus(focus, selectedScopes(scope), calledManuals)
      writeHistory({
        engine,
        key,
        request: effectiveRequest,
        scopes: registry ? scopesForMachineEnv(registry, activeScopes, this.machineEnv) : activeScopes,
        groups: due.groups,
        skillDeliveries: [...skillDeliveries, ...queued],
        skillReasons,
        skillFailures: deleted ? [] : resolved.refused.map(({ id, cause }) => ({ id: `skill:${id}`, reason: cause })),
        recordedFailures,
        history: this.options.history,
      })
    }

    outcomes.end({ engine, key, groups: due.groups, extra: [...skillDeliveries, ...queued], identified, focus, pathMatched })

    if (deleted) {
      this.handbooks.clearSession(key)
      this.memory.forget(key)
      this.ideMcp.deleteSession(key)
      this.wakeupState.deleteSession(key)
      this.contracts.forget(key)
      this.addedLines.forget(key)
      engine.clearSession(key)
      this.engines.delete(key)
      this.live.delete(key)
      this.targets.delete(key)
      this.notifications.delete(key)
    } else {
      this.memory.keep(engine, key)
    }

    return { ok: true, deliveries: sortDeliveries(deliveries), missing, withdrawals }
  }
}
