import { awaitedTextsOf } from "./awaited-texts.js"
import type { RuleSessionLedger, SessionRuntime } from "./ledger.js"
import type { ExpiryPolicyMode } from "./lifecycle-policy.js"
import { executeUnifiedStep, planUnifiedStep, type UnifiedStepPlan } from "./session-ledger.js"
import { SessionQueue } from "./session-queue.js"
import { SessionStore, type SessionRuntimeSnapshot } from "./session-store.js"
import { matchesEnvFilter, priorityRank, resolvePromptForms } from "./prompt.js"
import type {
  InstructionContext,
  ConditionalInstruction,
  InstructionEvent,
  DeliveredInstruction,
  DeliverySink,
  EvaluationOutcome,
  TraceEntry,
} from "./types.js"

/** Default maximum in-memory trace entries kept in the bounded diagnostic ring buffer. */
export const DEFAULT_MAX_TRACE = 500

/** The options of the engine. */
export interface RizzstructionsEngineOptions {
  /** Clock override (for deterministic tests). */
  now?: () => number
  /** Maximum in-memory trace entries kept in the ring buffer (default: 500). */
  maxTrace?: number
  /** The environment of the machine the engine runs on (for example `wsl`). */
  env?: readonly string[]
  /** End-of-window expiry policy mode (defaults to `"explicit-ongoing"`, the developer's 1A policy). */
  expiryPolicyMode?: ExpiryPolicyMode
  /** Called every time a prompt is delivered. */
  onDeliver?: (delivered: DeliveredInstruction) => void
  /** Called for every trace entry (fired, withdrawn, skipped, error). */
  onTrace?: (entry: TraceEntry) => void
}

/**
 * The engine of rizzstructions.
 *
 * It holds the prompts of every owner, the state of every session, the activation windows of the
 * prompts, what the context of every session holds and an inspectable audit trace. It is
 * host-agnostic: the text of a prompt always leaves the engine through the one way a program
 * carries a prompt out — into the transcript of the session.
 */
export class RizzstructionsEngine {
  private readonly rules = new Map<string, ConditionalInstruction>()
  private readonly sessions: SessionStore
  private readonly trace: TraceEntry[] = []
  private readonly nowFn: () => number
  private readonly maxTrace: number
  private readonly deliverListeners = new Set<(delivered: DeliveredInstruction) => void>()
  private readonly traceListeners = new Set<(entry: TraceEntry) => void>()
  private readonly sessionQueue = new SessionQueue()
  private machineEnv: readonly string[]
  private readonly expiryPolicyMode: ExpiryPolicyMode
  private attachedCount = 0

  constructor(options: RizzstructionsEngineOptions = {}) {
    this.nowFn = options.now ?? (() => Date.now())
    this.sessions = new SessionStore(this.nowFn)
    this.maxTrace = options.maxTrace ?? DEFAULT_MAX_TRACE
    this.machineEnv = options.env ?? []
    this.expiryPolicyMode = options.expiryPolicyMode ?? "explicit-ongoing"
    if (options.onDeliver) this.deliverListeners.add(options.onDeliver)
    if (options.onTrace) this.traceListeners.add(options.onTrace)
  }

  /** The environment of the machine the engine runs on. */
  setMachineEnv(env: readonly string[]): void {
    this.machineEnv = env
  }

  /** Whether at least one host adapter (e.g. OpenCode location) is attached to this engine. */
  isAttached(): boolean {
    return this.attachedCount > 0
  }

  /** Refcounted attach/detach so one worktree closing never detaches other open worktrees. */
  setAttached(attached: boolean): void {
    this.attachedCount = attached ? this.attachedCount + 1 : Math.max(0, this.attachedCount - 1)
  }

  /** Snapshot live session counters and ledgers so a new published build can inherit them. */
  exportSessions(): SessionRuntimeSnapshot[] {
    return this.sessions.exportSessions()
  }

  /** Restore session counters and ledgers exported from a previous engine instance. */
  importSessions(snapshots: readonly SessionRuntimeSnapshot[]): void {
    this.sessions.importSessions(snapshots)
  }

  /** Subscribe to prompt deliveries (returns unsubscribe function). */
  onDeliver(listener: (delivered: DeliveredInstruction) => void): () => void {
    this.deliverListeners.add(listener)
    return () => this.deliverListeners.delete(listener)
  }

  /** Subscribe to trace entries (returns unsubscribe function). */
  onTrace(listener: (entry: TraceEntry) => void): () => void {
    this.traceListeners.add(listener)
    return () => this.traceListeners.delete(listener)
  }

  /** Register or update a prompt definition by its `id`. */
  register(instruction: ConditionalInstruction): () => void {
    if (!instruction.render) resolvePromptForms(instruction.forms, instruction.id)
    this.rules.set(instruction.id, instruction)
    return () => {
      if (this.rules.get(instruction.id) === instruction) this.rules.delete(instruction.id)
    }
  }

  /** Atomically replace all prompts belonging to `owner` (used on plugin hot-reload). */
  replaceOwnerRules(owner: string, instructions: readonly ConditionalInstruction[]): void {
    for (const instruction of instructions) { if (!instruction.render) resolvePromptForms(instruction.forms, instruction.id) }
    for (const [id, existing] of this.rules) { if (existing.owner === owner) this.rules.delete(id) }
    for (const instruction of instructions) this.rules.set(instruction.id, instruction)
  }

  unregister(id: string): boolean { return this.rules.delete(id) }

  listRules(): ConditionalInstruction[] {
    return [...this.rules.values()].sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority))
  }

  /**
   * The texts that the prompts of a session wait for until an agent has written them into a file.
   *
   * Whether a call wrote a text is not in its arguments, and the answer costs time at every call.
   * So the caller asks first whether a prompt of the session needs it.
   */
  async awaitedTexts(sessionID: string): Promise<readonly string[]> {
    const ctx = this.contextOf(sessionID, "tool.after", {})
    const texts = new Set<string>()
    for (const instruction of this.rules.values()) {
      const awaited = awaitedTextsOf(instruction)
      if (awaited.length === 0 || !matchesEnvFilter(instruction.env, this.machineEnv)) continue
      // A condition that cannot be read is named in the trace when the event is evaluated.
      const belongs = await Promise.resolve().then(() => instruction.when?.(ctx) ?? true).catch(() => false)
      if (belongs) for (const text of awaited) texts.add(text)
    }
    return [...texts]
  }

  private contextOf(sessionID: string, event: InstructionEvent, payload: Record<string, unknown>): InstructionContext {
    const rt = this.session(sessionID)
    return {
      sessionID,
      event,
      payload,
      turn: rt.turn,
      toolCalls: rt.toolCalls,
      now: this.nowFn(),
      state: <T = unknown>(ns: string) => rt.state.get(ns) as T | undefined,
      notes: rt.notes,
    }
  }

  private session(sessionID: string): SessionRuntime { return this.sessions.runtime(sessionID) }
  private ledger(rt: SessionRuntime, ruleId: string): RuleSessionLedger { return this.sessions.ledger(rt, ruleId) }
  setState(sessionID: string, namespace: string, value: unknown): void { this.sessions.setState(sessionID, namespace, value) }
  getState<T = unknown>(sessionID: string, namespace: string): T | undefined { return this.sessions.getState<T>(sessionID, namespace) }
  deleteState(sessionID: string, namespace: string): void { this.sessions.deleteState(sessionID, namespace) }
  noteUserPrompt(sessionID: string): number { return this.sessions.noteUserPrompt(sessionID) }
  noteToolCall(sessionID: string): number { return this.sessions.noteToolCall(sessionID) }
  turnOf(sessionID: string): number { return this.sessions.turnOf(sessionID) }
  /** Whether an observe-only compaction is awaiting flush on the next speakable event. */
  hasPendingCompaction(sessionID: string): boolean { return this.session(sessionID).pendingCompaction === true }
  /** Return the live runtime for `sessionID` (used by two-phase handoff committers). */
  sessionRuntime(sessionID: string): SessionRuntime { return this.session(sessionID) }
  /** Record trace entries produced by a two-phase planned step into the diagnostic ring and listeners. */
  recordTraces(entries: readonly TraceEntry[]): void {
    for (const entry of entries) this.recordTrace(entry)
  }
  /** Notify delivery listeners once a planned delivery has been committed. */
  emitDelivered(record: DeliveredInstruction): void { this.notifyDeliver(record) }
  clearSession(sessionID: string): void { this.sessions.clearSession(sessionID) }

  getTrace(sessionID?: string): TraceEntry[] {
    if (!sessionID) return [...this.trace]
    return this.trace.filter((e) => e.sessionID === sessionID)
  }

  private recordTrace(entry: TraceEntry): void {
    this.trace.push(entry)
    if (this.trace.length > this.maxTrace) {
      this.trace.splice(0, this.trace.length - this.maxTrace)
    }
    for (const listener of this.traceListeners) {
      try {
        listener(entry)
      } catch {
        // Observability listeners never break evaluation.
      }
    }
  }

  /**
   * Evaluate every prompt subscribed to `event` for `sessionID` and deliver the ones that speak.
   *
   * A prompt speaks when it belongs to the session and the context of the session does not hold it;
   * the text leaves the engine through the sink, which is the transcript of the session.
   */
  async evaluate(
    sessionID: string,
    event: InstructionEvent,
    payload: Record<string, unknown>,
    sink: DeliverySink,
    options?: { readonly observeOnly?: boolean },
  ): Promise<DeliveredInstruction[]> {
    const outcome = await this.evaluateEvent(sessionID, event, payload, sink, options)
    return [...outcome.deliveries]
  }

  /** Plan one event for `sessionID` without committing delivery effects or forgetting withdrawals. */
  async planEvent(
    sessionID: string,
    event: InstructionEvent,
    payload: Record<string, unknown>,
    options?: { readonly observeOnly?: boolean; readonly expiryPolicyMode?: ExpiryPolicyMode },
  ): Promise<{ readonly plan: UnifiedStepPlan; readonly rt: SessionRuntime; readonly ctx: InstructionContext }> {
    return this.sessionQueue.run(sessionID, async () => {
      const rt = this.session(sessionID)
      const ctx = this.contextOf(sessionID, event, payload)
      const plan = await planUnifiedStep({
        rt,
        ctx,
        event,
        rules: this.listRules(),
        machineEnv: this.machineEnv,
        observeOnly: options?.observeOnly === true,
        expiryPolicyMode: options?.expiryPolicyMode ?? this.expiryPolicyMode,
        ledgerOf: (ruleId) => this.ledger(rt, ruleId),
      })
      return { plan, rt, ctx }
    })
  }

  /**
   * Evaluate one event for `sessionID` and return its evaluation-local deliveries, traces, step,
   * and before/after active rule snapshots.
   *
   * Evaluations for the same session are serialized so async predicates cannot interleave session
   * state or trace records; different sessions progress independently.
   */
  async evaluateEvent(
    sessionID: string,
    event: InstructionEvent,
    payload: Record<string, unknown>,
    sink: DeliverySink,
    options?: { readonly observeOnly?: boolean; readonly expiryPolicyMode?: ExpiryPolicyMode },
  ): Promise<EvaluationOutcome> {
    return this.sessionQueue.run(sessionID, () => {
      const rt = this.session(sessionID)
      return executeUnifiedStep({
        rt,
        ctx: this.contextOf(sessionID, event, payload),
        event,
        rules: this.listRules(),
        machineEnv: this.machineEnv,
        sink,
        observeOnly: options?.observeOnly === true,
        expiryPolicyMode: options?.expiryPolicyMode ?? this.expiryPolicyMode,
        ledgerOf: (ruleId) => this.ledger(rt, ruleId),
        recordTrace: (entry) => this.recordTrace(entry),
        notifyDeliver: (record) => this.notifyDeliver(record),
      })
    })
  }

  private notifyDeliver(record: DeliveredInstruction): void {
    for (const listener of this.deliverListeners) {
      try {
        listener(record)
      } catch {
        // Observability listeners never break evaluation.
      }
    }
  }
}
