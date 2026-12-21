import { RizzstructionsEngine } from "../core/engine.js"
import { detectMachineEnv } from "../core/machine-env.js"
import { filterByFocus, publishFocus } from "./focus.js"
import { loadPersistedSkillState, savePersistedSkillState } from "./skill-persistence.js"
import { EMPTY_SCHEDULE_STATE, type SkillScheduleState } from "../skills/scheduler.js"
import { stepSessionSkills } from "../skills/session.js"
import { triggeredSkillIds } from "../skills/triggers.js"
import { readTargetRegistry } from "../targets/registry.js"
import type { TargetIdentificationResult, TargetRegistry, TargetSessionSnapshot } from "../targets/types.js"
import {
  sessionKey,
  type MachineStatePublication,
  type ServiceDelivery,
  type ServiceEventAnswer,
  type ServiceEventRequest,
  type ServiceIdentificationRequest,
  type ServiceMissing,
  type ServiceMomentRecord,
  type ServiceSession,
  type ServiceWithdrawal,
  type StatePublication,
} from "./protocol.js"
import { SessionIdeMcpState } from "./session-ide-mcp-state.js"
import { formatSkillStepDeliveries, rememberRecentPath, resolveServiceSkills } from "./skills.js"
import { instructionPayload, sortDeliveries } from "./delivery.js"
import { type IdentificationOutcome } from "./identification.js"
import { IdentificationStore } from "./identification-store.js"
import { contractReadingOf as readContractOf, identifyWithinTheMoment, publishIdentifiedScope } from "./session-scope.js"
import { identifiedSnapshot } from "./scope.js"
import { RuleCache } from "./rule-cache.js"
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
  /** Optional model access used only when deterministic signals do not decide. */
  readonly model?: ModelAccess
  /** Optional history store recording session steps for inspection views. */
  readonly history?: HistoryStore
  /** Environment used to locate machine-wide config such as `cmoniq-tools.json`. */
  readonly env?: NodeJS.ProcessEnv
}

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

  private readonly engines = new Map<string, RizzstructionsEngine>()
  /** The sessions the service holds, with the program that owns them. */
  private readonly live = new Map<string, ServiceSession>()
  /** The instructions already reported as missing in a session — one report is enough. */
  private readonly reported = new Map<string, Set<string>>()
  /** The accounts of the attention budget of every session — one per session of a program. */
  private readonly skillStates = new Map<string, SkillScheduleState>()
  /** The skills of the general layer that joined a session by their trigger. */
  private readonly joinedSkills = new Map<string, Set<string>>()
  /** The environment of the machine the service runs on. */
  private readonly machineEnv: readonly string[]
  /** The rules of the service, compiled once per directory and set of channels. */
  private readonly ruleCache: RuleCache
  /** The instructions a program asked the service to make to its session. */
  private readonly notifications = new Map<string, ServiceDelivery[]>()
  /** The moments the service recorded, per program. */
  private readonly momentLog = new MomentLog()
  /** The project handbooks every session wore when it was published the last time. */
  private readonly targets = new Map<string, readonly string[]>()
  /** Session-to-IDE PID links and machine-wide stale MCP server state. */
  private readonly ideMcp = new SessionIdeMcpState()
  /** The identification of the work of a session — the answer of the model is kept for the session. */
  private readonly identifications: IdentificationStore

  constructor(private readonly options: ServiceSessionsOptions) {
    // The environment of the machine is detected once, at the start of the service: a prompt
    // or a scope may belong to one machine only.
    this.machineEnv = detectMachineEnv()
    this.ruleCache = new RuleCache(this.machineEnv, options.env)
    loadPersistedSkillState(this.options.stateFile, this.skillStates, this.joinedSkills)
    this.identifications = new IdentificationStore({
      configDir: this.options.configDir,
      ...(this.options.model ? { model: this.options.model } : {}),
    })
  }

  /** The engine of a session — the state and the ledgers of the session live there. */
  private engine(session: ServiceSession): RizzstructionsEngine {
    const key = sessionKey(session)
    this.live.set(key, { program: session.program, session: session.session })
    let engine = this.engines.get(key)
    if (!engine) {
      engine = new RizzstructionsEngine()
      engine.setMachineEnv(this.machineEnv)
      this.engines.set(key, engine)
    }
    return engine
  }

  /**
   * The sessions the service keeps right now.
   *
   * A view reads the live sessions from here: a session that the service still holds is live,
   * a session that only its history knows is historic.
   */
  liveSessions(): readonly ServiceSession[] {
    return [...this.live.values()]
  }

  /** How many sessions the service keeps — one per program and session id. */
  sessionCount(): number {
    return this.engines.size
  }

  /**
   * The state a program published for a session, under a namespace.
   *
   * A program reads the state of its session back from the service: the service is the one
   * that holds it, so that every program sees the same state of the same session.
   */
  stateOf(session: ServiceSession, namespace: string): unknown {
    return this.engines.get(sessionKey(session))?.getState(sessionKey(session), namespace)
  }

  /** A program publishes the state of its session under a namespace. */
  publish(publication: StatePublication): void {
    const engine = this.engine(publication)
    const key = sessionKey(publication)
    engine.setState(key, publication.namespace, publication.value)

    if (publication.namespace === "ide") {
      this.ideMcp.recordIdePid(key, (publication.value as { pid?: unknown } | undefined)?.pid)
    }

    if (publication.namespace === "target") {
      // A session may carry two project handbooks, so every one of them is a moment of its own.
      const handbooks = (publication.value as { handbooks?: readonly string[] } | undefined)?.handbooks ?? []
      const known = this.targets.get(key) ?? []
      this.targets.set(key, [...handbooks])
      for (const handbook of handbooks) {
        if (known.includes(handbook)) continue
        this.momentLog.record(publication, "target.loaded", { target: handbook })
      }
    }

    const notify = publication.notify
    if (!notify) return
    const delivery: ServiceDelivery = {
      id: notify.id,
      owner: notify.owner,
      label: notify.label,
      ...(notify.form ? { form: notify.form } : {}),
      text: notify.text,
      ...(notify.metadata ? { metadata: notify.metadata } : {}),
    }
    const queued = this.notifications.get(key) ?? []
    queued.push(delivery)
    this.notifications.set(key, queued)
  }

  /** Publish machine-wide state (such as stale MCP servers observed by wotter) without creating a fake session. */
  publishMachineState(publication: MachineStatePublication): void {
    this.ideMcp.publishMachineState(publication)
  }

  /** Read the latest machine-wide state published under a namespace. */
  machineStateOf(namespace: string): unknown {
    return this.ideMcp.machineStateOf(namespace)
  }

  /**
   * The identification of a piece of work of a session.
   *
   * The answer of the model is kept for the session: the same work is not asked twice, and the
   * answer of the model stays the identification of the session until a new work arrives.
   */
  async identify(request: ServiceIdentificationRequest): Promise<IdentificationOutcome> {
    return await this.identifications.identify(request, this.contractReadingOf(request))
  }

  /**
   * The reading of the request contract, as the model reads it.
   *
   * The service holds the state of the contract namespace, so the reading of the contract
   * travels with the work into the question.
   */
  private contractReadingOf(session: ServiceSession): string | undefined {
    return readContractOf(this.stateOf(session, "contract"))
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
      this.identifications.identifyForMoments(request, this.contractReadingOf(request)),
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
    const snapshot = this.engines
      .get(key)
      ?.exportSessions()
      .find((entry) => entry.sessionID === key)
    return publishedFailures(snapshot?.state)
  }

  /**
   * The instructions that are due for the moments of a session.
   *
   * The instructions of the registry are the deterministic part — the same evaluation the hosts
   * do on their own. The instructions that need the state of the session are the rules of the
   * engine, and they see the state the programs published.
   */
  async evaluate(request: ServiceEventRequest): Promise<ServiceEventAnswer> {
    const outcomes = openEventOutcomes(request)
    const key = sessionKey(request)
    const engine = this.engine(request)
    const configDir = request.configDir ?? this.options.configDir
    const registry = readTargetRegistry(configDir)
    await this.ruleCache.registerRules(engine, registry, configDir, request.program)

    const deliveries: ServiceDelivery[] = []
    const missing: ServiceMissing[] = this.failures(request)
    const facts = request.overrides ?? {}
    const published = this.stateOf(request, "target") as TargetSessionSnapshot | undefined
    // The deterministic evaluation speaks for a program that published nothing: a program
    // that published its target has decided it, and the engine speaks for it — otherwise
    // every instruction of the registry would be delivered twice. A program that published a
    // state without a decision has not decided yet: the service identifies the work itself,
    // so that the rules of the project handbook travel with the transcript of the first turn.
    const decided = published !== undefined && published.derived === true

    // The instructions already reported as missing in this session — one report is enough.
    const reported = this.reported.get(key) ?? new Set<string>()
    this.reported.set(key, reported)

    // The identification of the work belongs to the service: the model is asked only when the
    // deterministic signals do not decide, and only for the prompt of the session.
    const identification = decided ? undefined : await this.identifyForSession(key, request)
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
    const identified = identification?.ok ? identification.identification : undefined

    // The scope of the session: the one the program published, or the one the service
    // identified on its own. The service speaks for the session it identified: the scope of
    // the work is published, so that the rules of the project handbook and of the craft
    // domains travel with the transcript of the session.
    const scope = decided
      ? published
      : identified
        ? identifiedSnapshot(registry, request, identified)
        : published
    if (!decided && scope) {
      engine.setState(key, "target", scope)
    }

    const focus = publishFocus(engine, key, request.session, this.stateOf(request, "contract"))

    this.ideMcp.syncForEvaluation(engine, key, request.idePid)

    // The counters of the session come first: the turn a prompt speaks in decides whether its
    // activation window is still open.
    for (const moment of request.moments) {
      if (moment === "prompt") engine.noteUserPrompt(key)
      if (moment === "post-tool") engine.noteToolCall(key)
    }

    // The instructions of the registry: the engine speaks for the session. The service that
    // identified the session on its own published its scope above, so that the rules of the
    // project handbook and of the craft domains travel with the transcript as well.

    const before = engine.getTrace(key).length
    const payload = instructionPayload(facts)
    const due = await registryDeliveries(engine, key, request, payload)
    const withdrawals: ServiceWithdrawal[] = [...due.withdrawals]
    deliveries.push(...due.deliveries)

    const trace = engine.getTrace(key)
    const fresh = trace.length >= before ? trace.slice(before) : trace
    for (const entry of fresh) {
      if (entry.action !== "skipped") continue
      if (entry.reason !== "transcript-unavailable") continue
      // One report per instruction and session: the instruction stays due, and the agent and
      // the developer have to hear about it once, not at every moment.
      if (reported.has(entry.ruleId)) continue
      reported.add(entry.ruleId)
      missing.push({
        id: entry.ruleId,
        owner: entry.owner,
        reason: "transcript-unavailable",
        detail: `the program cannot carry the instruction "${entry.ruleId}" into the transcript of the session`,
      })
    }

    const joined = this.joinedSkills.get(key) ?? new Set<string>()
    this.joinedSkills.set(key, joined)
    const resolved = resolveServiceSkills(request, registry, configDir, scope, joined, rememberRecentPath(this.recentPaths, key, facts.path))
    // A session that is deleted has no skills any more: every skill of it leaves with it.
    const deleted = request.moments.includes("session-deleted")
    const skills = deleted ? [] : filterByFocus(focus, resolved.skills, registry)
    const { budget, work } = resolved
    const stepped = stepSessionSkills(this.skillStates.get(key) ?? EMPTY_SCHEDULE_STATE, budget, {
      skills,
      triggered: triggeredSkillIds(skills, work),
      compacted: request.moments.includes("compaction"),
    })
    this.skillStates.set(key, stepped.state)
    const formattedSkills = formatSkillStepDeliveries(stepped.step, skills)
    withdrawals.push(...formattedSkills.withdrawals)
    const skillDeliveries = formattedSkills.deliveries
    const skillReasons = formattedSkills.reasons
    deliveries.push(...skillDeliveries)

    const queued = this.notifications.get(key) ?? []
    this.notifications.set(key, [])
    deliveries.push(...queued)

    // The history of the session: one record per evaluated step, before the session is
    // cleared — a deleted session keeps its history, and the record of its last step is
    // the one that says so.
    if (this.options.history) {
      writeHistory({
        engine,
        key,
        request,
        scope,
        groups: due.groups,
        skillDeliveries: [...skillDeliveries, ...queued],
        skillReasons,
        history: this.options.history,
      })
    }

    outcomes.end({ engine, key, groups: due.groups, extra: [...skillDeliveries, ...queued], identified })

    if (deleted) {
      // The session is gone: nothing of it is kept any more.
      this.skillStates.delete(key)
      this.joinedSkills.delete(key)
      this.recentPaths.delete(key)
      this.reported.delete(key)
      this.ideMcp.deleteSession(key)
      engine.clearSession(key)
    }

    savePersistedSkillState(this.options.stateFile, this.skillStates, this.joinedSkills)

    return { ok: true, deliveries: sortDeliveries(deliveries), missing, withdrawals, deliveryBudget: { promptBytes: budget.promptBytes ?? 5600, toolBytes: budget.toolBytes ?? 1800 } }
  }
}
