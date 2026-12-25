import { RizzstructionsEngine } from "../core/engine.js"
import { detectMachineEnv } from "../core/machine-env.js"
import { CONTRACT_STATE_NAMESPACE } from "../conditional-instructions/response-opening.js"
import { openRequestTexts } from "../core/open-requests.js"
import { ContractStore, restoreContract } from "./contract-store.js"
import { currentFocus, publishFocus, publishManuals } from "./focus.js"
import { loadPersistedSkillState, savePersistedSkillState } from "./skill-persistence.js"
import { EMPTY_SCHEDULE_STATE, observeSkillStep, type SkillScheduleState } from "../skills/scheduler.js"
import { stepSessionSkills } from "../skills/session.js"
import { triggeredSkillIds } from "../skills/triggers.js"
import { wrongHintsOf } from "../targets/match-hints.js"
import { readTargetRegistry } from "../targets/registry.js"
import { scopesUnderFocus, selectedScopes } from "../targets/session-scopes.js"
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
import { formatSkillStepDeliveries, rememberRecentPath, resolveServiceSkills } from "./skills.js"
import { instructionPayload, notifiedDelivery, sortDeliveries } from "./delivery.js"
import { type IdentificationOutcome } from "./identification.js"
import { SessionHandbookResolver } from "./handbook-resolution.js"
import { identifyWithinTheMoment, publishIdentifiedScope } from "./session-scope.js"
import { identifiedSnapshot, mergeScopeHandbooks, refreshScopeDomains } from "./scope.js"
import { RuleCache } from "./rule-cache.js"
import { undeliveredInstructions } from "./missing.js"
import { publishedFailures } from "./published-failures.js"
import { registryDeliveries } from "./registry-deliveries.js"
import { openEventOutcomes } from "./event-outcome.js"
import { MomentLog } from "./moment-log.js"
import { writeHistory } from "./history-writer.js"
import type { HistoryStore } from "./history-store.js"
import type { ModelAccess } from "./model-access.js"

/** The options of the sessions of the service. */
export interface ServiceSessionsOptions {
  /** The directory the registry of the rules is read from. */
  readonly configDir: string
  /** Optional path to persist skill scheduler state across service restarts. */
  readonly stateFile?: string
  /** The file that keeps the contracts of the sessions over a restart; without it they live in memory. */
  readonly contractFile?: string
  /** Optional model access used only when deterministic signals do not decide. */
  readonly model?: ModelAccess
  /** Optional history store recording session steps for inspection views. */
  readonly history?: HistoryStore
  /** Environment used to locate machine-wide config such as `cmoniq-tools.json`. */
  readonly env?: NodeJS.ProcessEnv
}

/** Moments that advance the attention-budget clock for skills (`pre-tool` never double-steps). */
const SKILL_STEP_MOMENTS = new Set<ServiceMoment>(["prompt", "post-tool", "compaction"])

/**
 * The sessions of the service: the state the programs publish and the instructions that are due.
 *
 * Every session of every program has its own engine, so that the state, the counters and the
 * ledgers of one session never reach another one — the sessions of two programs stay apart
 * even when they carry the same id.
 */
export class ServiceSessions {
  /** Recently touched file paths per session, preventing path-matched domains from flapping on non-path steps. */
  private readonly recentPaths = new Map<string, string[]>()
  /** Sessions whose compaction happened on an observeOnly event and awaits flush on the next speakable event. */
  private readonly pendingCompaction = new Set<string>()

  private readonly engines = new Map<string, RizzstructionsEngine>()
  /** The sessions the service holds, with the program that owns them. */
  private readonly live = new Map<string, ServiceSession>()
  /** The instructions already reported as missing in a session — one report is enough. */
  private readonly reported = new Map<string, Set<string>>()
  /** The accounts of the attention budget of every session — one per session of a program. */
  private readonly skillStates = new Map<string, SkillScheduleState>()
  /** The skills of the general layer that joined a session by their trigger. */
  private readonly joinedSkills = new Map<string, Set<string>>()
  /** The usage manuals that the tool calls of every session selected. */
  private readonly calledManuals = new Map<string, Set<string>>()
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
  /** Machine-wide quota-advice snapshots pushed by quotapus and per-session dedup state. */
  private readonly quotaAdvice = new SessionQuotaAdviceState()
  /** Service-side per-session handbook resolution (active paths, hosts, task project, and LLM tie-breaker). */
  private readonly handbooks: SessionHandbookResolver

  constructor(private readonly options: ServiceSessionsOptions) {
    // The environment of the machine is detected once, at the start of the service: a prompt
    // or a scope may belong to one machine only.
    this.machineEnv = detectMachineEnv()
    this.ruleCache = new RuleCache(this.machineEnv, options.env)
    loadPersistedSkillState(this.options.stateFile, this.skillStates, this.joinedSkills, this.calledManuals)
    this.contracts = new ContractStore(this.options.contractFile)
    const { configDir, model } = this.options
    this.handbooks = new SessionHandbookResolver({ configDir, ...(model ? { model } : {}) }, this.calledManuals)
  }

  /** The engine of a session — the state and the ledgers of the session live there. */
  private engine(session: ServiceSession): RizzstructionsEngine {
    const key = sessionKey(session)
    this.live.set(key, { program: session.program, session: session.session })
    let engine = this.engines.get(key)
    if (!engine) {
      engine = new RizzstructionsEngine()
      engine.setMachineEnv(this.machineEnv)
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
    const engine = this.engines.get(key)
    // After a restart a program may ask for the contract before the first event of the session.
    if (!engine && namespace === CONTRACT_STATE_NAMESPACE) return this.contracts.of(key)
    return engine?.getState(key, namespace)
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
      for (const handbook of handbooks) {
        if (known.includes(handbook)) continue
        this.momentLog.record(publication, "target.loaded", { target: handbook })
      }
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
  }

  /** Read the latest machine-wide state published under a namespace. */
  machineStateOf(namespace: string): unknown {
    return this.ideMcp.machineStateOf(namespace)
  }

  /** Resolve the project handbook(s) for a prompt or tool call of a session. */
  async identify(request: ServiceIdentificationRequest): Promise<IdentificationOutcome> {
    const contract = this.stateOf(request, "contract")
    const focus = currentFocus(request.session, contract)
    const outcome = await this.handbooks.identify(request, { contract, focused: focus !== undefined })
    publishManuals(this.engine(request), sessionKey(request), focus, this.manualsCalledIn(sessionKey(request)))
    return outcome
  }

  /** The usage manuals that the tool calls of a session selected. */
  private manualsCalledIn(key: string): readonly string[] { return [...(this.calledManuals.get(key) ?? [])] }

  /** Keep what a restart of the service must not lose. */
  private persist(): void {
    savePersistedSkillState(this.options.stateFile, this.skillStates, this.joinedSkills, this.calledManuals)
  }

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
      (identification) =>
        publishIdentifiedScope(
          this.engines.get(key),
          key,
          request,
          identification,
          this.options.configDir,
        ),
    )
  }

  /** The moments a program has not seen yet — the log holds the cursor of every program. */
  momentsOf(program: string, after = 0): { readonly moments: readonly ServiceMomentRecord[]; readonly cursor: number } {
    return this.momentLog.momentsOf(program, after)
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
  async evaluate(request: ServiceEventRequest): Promise<ServiceEventAnswer> {
    const key = sessionKey(request)
    const observeOnly = request.observeOnly === true
    const flushCompaction = !observeOnly && this.pendingCompaction.has(key)
    if (flushCompaction) this.pendingCompaction.delete(key)
    const effectiveRequest: ServiceEventRequest =
      flushCompaction && !request.moments.includes("compaction")
        ? { ...request, moments: ["compaction", ...request.moments] }
        : request
    const outcomes = openEventOutcomes(effectiveRequest)
    const engine = this.engine(request)
    const configDir = request.configDir ?? this.options.configDir
    const registry = readTargetRegistry(configDir)
    await this.ruleCache.registerRules(engine, registry, configDir, request.program)

    const deliveries: ServiceDelivery[] = []
    const missing: ServiceMissing[] = observeOnly ? [] : this.failures(request)
    const facts = request.overrides ?? {}
    const contractState = this.stateOf(request, "contract")
    const published = this.stateOf(request, "target") as TargetSessionSnapshot | undefined
    const focus = publishFocus(engine, key, request.session, contractState)
    const observed = this.handbooks.observeEvent(request, registry, published, { contract: contractState, focused: focus !== undefined })
    const calledManuals = this.manualsCalledIn(key)
    publishManuals(engine, key, focus, calledManuals)
    const merged = observed ? mergeScopeHandbooks(registry, published, request, observed) : undefined
    const currentPublished = merged ?? published
    if (merged) engine.setState(key, "target", merged)

    const decided = currentPublished !== undefined && currentPublished.derived === true
    const reported = this.reported.get(key) ?? new Set<string>()
    this.reported.set(key, reported)

    const identification = decided || observeOnly || focus ? undefined : await this.identifyForSession(key, request)
    if (identification && !identification.ok) {
      if (!reported.has("model-unavailable")) {
        reported.add("model-unavailable")
        missing.push({
          owner: "rizzstructions",
          reason: "model-unavailable",
          detail: identification.error.message,
        })
      }
    }
    const identified = observed ?? (identification?.ok ? identification.identification : undefined)
    const baseScope = decided
      ? currentPublished
      : identified
        ? identifiedSnapshot(registry, request, identified)
        : currentPublished
    const recentPaths = rememberRecentPath(this.recentPaths, key, facts.path)
    const scope = refreshScopeDomains(registry, baseScope, request, recentPaths)
    if (scope && scope !== published) engine.setState(key, "target", scope)

    this.ideMcp.syncForEvaluation(engine, key, request.idePid)
    this.quotaAdvice.syncForEvaluation(engine, key, request.program, facts.model)

    for (const moment of effectiveRequest.moments) {
      if (moment === "prompt") engine.noteUserPrompt(key)
      if (moment === "post-tool") engine.noteToolCall(key)
    }

    const joined = this.joinedSkills.get(key) ?? new Set<string>()
    this.joinedSkills.set(key, joined)
    const resolved = resolveServiceSkills(effectiveRequest, registry, configDir, {
      published: scope, joined, recentPaths, focus, calledManuals, requests: openRequestTexts(contractState),
    })
    const { budget, work } = resolved
    engine.setBudget(budget)

    const before = engine.getTrace(key).length
    const payload = instructionPayload(facts)
    const due = await registryDeliveries(engine, key, effectiveRequest, payload)

    if (observeOnly) {
      const isCompaction = request.moments.includes("compaction")
      const isStep = request.moments.some((moment) => SKILL_STEP_MOMENTS.has(moment))
      if (isCompaction) this.pendingCompaction.add(key)
      if (isCompaction || isStep) {
        const current = this.skillStates.get(key) ?? EMPTY_SCHEDULE_STATE
        this.skillStates.set(key, observeSkillStep(current, { step: isStep && !isCompaction, compacted: isCompaction }))
        this.persist()
      }
      outcomes.end({ engine, key, groups: due.groups, extra: [], identified })
      return { ok: true, deliveries: [], missing: [], withdrawals: [], deliveryBudget: { promptBytes: budget.promptBytes ?? 5600, toolBytes: budget.toolBytes ?? 1800 } }
    }

    const withdrawals: ServiceWithdrawal[] = [...due.withdrawals]
    deliveries.push(...due.deliveries)
    this.quotaAdvice.noteDelivered(key, due.deliveries)

    const trace = engine.getTrace(key)
    const fresh = trace.length >= before ? trace.slice(before) : trace
    missing.push(...undeliveredInstructions(fresh, resolved.refused, wrongHintsOf(registry), reported))

    const deleted = effectiveRequest.moments.includes("session-deleted")
    const shouldStepSkills = effectiveRequest.moments.some((moment) => SKILL_STEP_MOMENTS.has(moment)) || deleted
    let skillDeliveries: ServiceDelivery[] = []
    let skillReasons: Map<string, string> | undefined
    if (shouldStepSkills) {
      const skills = deleted ? [] : resolved.skills
      const stepped = stepSessionSkills(this.skillStates.get(key) ?? EMPTY_SCHEDULE_STATE, budget, {
        skills,
        triggered: triggeredSkillIds(skills, work),
        compacted: effectiveRequest.moments.includes("compaction"),
      })
      this.skillStates.set(key, stepped.state)
      const formattedSkills = formatSkillStepDeliveries(stepped.step, skills)
      withdrawals.push(...formattedSkills.withdrawals)
      skillDeliveries = formattedSkills.deliveries
      skillReasons = formattedSkills.reasons
      deliveries.push(...skillDeliveries)
    }

    const queued = this.notifications.get(key) ?? []
    this.notifications.set(key, [])
    deliveries.push(...queued)

    if (this.options.history) {
      writeHistory({
        engine,
        key,
        request: effectiveRequest,
        scopes: scopesUnderFocus(focus, selectedScopes(scope), calledManuals),
        groups: due.groups,
        skillDeliveries: [...skillDeliveries, ...queued],
        skillReasons,
        history: this.options.history,
      })
    }

    outcomes.end({ engine, key, groups: due.groups, extra: [...skillDeliveries, ...queued], identified })

    if (deleted) {
      this.handbooks.clearSession(key)
      this.pendingCompaction.delete(key)
      this.skillStates.delete(key)
      this.joinedSkills.delete(key)
      this.recentPaths.delete(key)
      this.reported.delete(key)
      this.ideMcp.deleteSession(key)
      this.quotaAdvice.deleteSession(key)
      this.contracts.forget(key)
      engine.clearSession(key)
    }

    this.persist()

    return { ok: true, deliveries: sortDeliveries(deliveries), missing, withdrawals, deliveryBudget: { promptBytes: budget.promptBytes ?? 5600, toolBytes: budget.toolBytes ?? 1800 } }
  }
}
