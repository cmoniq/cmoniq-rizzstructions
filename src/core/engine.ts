import { decideActivation, decideDelivery, factsOf, isStepEvent, windowEnd } from "./activation.js"
import { awaitedTextsOf } from "./awaited-texts.js"
import { removeIdleSkills } from "./idle-skills.js"
import { forgetHeldTexts, isHeldByContext, noteHeldText } from "./known-text.js"
import type { RuleSessionLedger, SessionRuntime } from "./ledger.js"
import { SessionStore, type SessionRuntimeSnapshot } from "./session-store.js"
import {
  eventList,
  matchesEnvFilter,
  priorityRank,
  resolvePromptForms,
  selectPromptForm,
  type PromptFacts,
  type PromptFormKind,
} from "./prompt.js"
import { announceWithdrawal, closeWindow, type WindowEnd } from "./withdrawal.js"
import type { InstructionContext, ConditionalInstruction, InstructionEvent, DeliveredInstruction, DeliverySink, TraceEntry } from "./types.js"

/** The options of the engine. */
export interface RizzstructionsEngineOptions {
  /** Clock override (for deterministic tests). */
  now?: () => number
  /** Maximum in-memory trace entries kept in the ring buffer (default: 500). */
  maxTrace?: number
  /** The environment of the machine the engine runs on (for example `wsl`). */
  env?: readonly string[]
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
  private machineEnv: readonly string[]
  private attachedCount = 0

  constructor(options: RizzstructionsEngineOptions = {}) {
    this.nowFn = options.now ?? (() => Date.now())
    this.sessions = new SessionStore(this.nowFn)
    this.maxTrace = options.maxTrace ?? 500
    this.machineEnv = options.env ?? []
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
    const rt = this.session(sessionID)
    const ctx = this.contextOf(sessionID, event, payload)
    const { now } = ctx
    const facts = factsOf(ctx, this.machineEnv)
    const matching = this.listRules().filter((instruction) => eventList(instruction.on).includes(event))
    const delivered: DeliveredInstruction[] = []

    if (isStepEvent(event)) rt.steps += 1
    // Only a finished compaction empties the context: while the summary is written, the agent may go
    // on for minutes in the context that holds every text.
    if (event === "compaction") forgetHeldTexts(rt.rules)
    if (options?.observeOnly) {
      for (const instruction of matching) {
        if (instruction.surface === "silent" && instruction.when) await instruction.when(ctx)
      }
      return []
    }

    if (event === "compaction") {
      for (const { id, owner } of removeIdleSkills(matching, (id) => this.ledger(rt, id), facts)) {
        this.recordTrace({ at: now, sessionID, ruleId: id, owner, event, action: "withdrawn", reason: "compaction" })
      }
    }

    // The first pass closes the windows that are over before the second pass opens the new ones:
    // the closing of one prompt may be the condition that opens another one.
    const windows = new Map<string, { readonly applies: boolean }>()
    for (const instruction of matching) {
      const led = this.ledger(rt, instruction.id)
      led.matches += 1
      if (!matchesEnvFilter(instruction.env, this.machineEnv)) {
        this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "env-mismatch" })
        continue
      }
      let applies = true
      try {
        applies = instruction.when ? Boolean(await instruction.when(ctx)) : true
      } catch (err) {
        // A condition that cannot be read leaves out its own prompt for this event and is named in
        // the trace; the window and the ledger of the prompt stay as they were, and the other
        // prompts still speak (SRQ-RIZ-037).
        this.recordTrace({
          at: now,
          sessionID,
          ruleId: instruction.id,
          owner: instruction.owner,
          event,
          action: "error",
          reason: err instanceof Error ? err.message : String(err),
        })
        continue
      }
      windows.set(instruction.id, { applies })
      if (!applies) {
        if (led.active) {
          led.active = false
          this.closeWindow(instruction, led, ctx, facts, sink, delivered, "when=false")
        } else {
          this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "when=false" })
        }
        continue
      }
      const end = led.active ? windowEnd(instruction, led, rt, facts) : undefined
      if (end) {
        led.active = false
        this.closeWindow(instruction, led, ctx, facts, sink, delivered, end)
      }
    }

    for (const instruction of matching) {
      const led = this.ledger(rt, instruction.id)
      const window = windows.get(instruction.id)
      if (!window) continue
      if (!window.applies) continue
      try {
        const activation = decideActivation(instruction, led, rt, facts)
        if (!activation.isActive) {
          this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: instruction.trigger ? "not-triggered" : "expired" })
          continue
        }

        const rendered = instruction.render ? await instruction.render(ctx) : undefined
        if (instruction.render && !rendered) {
          this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "render-empty" })
          continue
        }
        const forms = resolvePromptForms(rendered?.forms ?? instruction.forms, instruction.id)
        const isHeld = isHeldByContext(led, forms.full)
        const decision = decideDelivery(instruction, led, activation, isHeld, rt.turn)
        if (!decision) {
          this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "held" })
          continue
        }
        const text = selectPromptForm(forms, decision.form, instruction.id)
        const sent = await this.deliver(instruction, sessionID, text, decision.form, sink)
        if (!sent) {
          this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "transcript-unavailable" })
          continue
        }
        led.fires += 1
        led.lastFiredAt = now
        led.lastTurnFired = rt.turn
        // What is said before a compaction goes to the summary, not into the context of the session.
        if (decision.form === "full" && event !== "compaction.before") noteHeldText(led, forms.full)
        const record: DeliveredInstruction = {
          sessionID,
          ruleId: instruction.id,
          owner: instruction.owner,
          label: instruction.label,
          surface: instruction.surface ?? "sidebar",
          event,
          form: decision.form,
          reason: decision.reason,
          text,
          brief: forms.brief,
          summary: rendered?.summary ?? text.slice(0, 160),
          detail: rendered?.detail,
          ...(rendered?.compact ? { compact: true } : {}),
          at: now,
        }
        delivered.push(record)
        this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "fired", detail: `${decision.form}:${decision.reason}` })
        for (const listener of this.deliverListeners) {
          try {
            listener(record)
          } catch {
            // Observability listeners never break evaluation.
          }
        }
      } catch (err) {
        // A text that cannot be built is left out and named in the trace; the other prompts still
        // speak (SRQ-RIZ-037, SRQ-RIZ-044). A prompt that never spoke has no window yet, so its
        // first word is the full form once its text is there.
        if (led.fires === 0) led.active = false
        this.recordTrace({
          at: now,
          sessionID,
          ruleId: instruction.id,
          owner: instruction.owner,
          event,
          action: "error",
          reason: err instanceof Error ? err.message : String(err),
        })
      }
    }

    return delivered
  }

  /**
   * Close the activation window of a prompt.
   *
   * A prompt with a trigger may open a new window when its trigger matches again (a silent
   * rollover) and may leave the session silently while it waits for its trigger. Of any other
   * prompt the agent is told that it left. Only a window that ran out is over for good: a prompt
   * whose scope left or that the focus dropped belongs again when the scope or the focus returns.
   */
  private closeWindow(
    instruction: ConditionalInstruction,
    led: RuleSessionLedger,
    ctx: InstructionContext,
    facts: PromptFacts,
    sink: DeliverySink,
    delivered: DeliveredInstruction[],
    reason: WindowEnd,
  ): void {
    const outcome = closeWindow(instruction, facts, reason)
    if (outcome === "rollover") {
      this.recordTrace({ at: ctx.now, sessionID: ctx.sessionID, ruleId: instruction.id, owner: instruction.owner, event: ctx.event, action: "withdrawn", reason: `${reason}:rollover` })
      return
    }
    if (outcome === "silent") {
      this.recordTrace({ at: ctx.now, sessionID: ctx.sessionID, ruleId: instruction.id, owner: instruction.owner, event: ctx.event, action: "withdrawn", reason })
      return
    }
    led.expired = reason === "until"
    announceWithdrawal(instruction, led, ctx, sink, delivered)
    this.recordTrace({ at: ctx.now, sessionID: ctx.sessionID, ruleId: instruction.id, owner: instruction.owner, event: ctx.event, action: "withdrawn", reason })
  }

  private async deliver(
    instruction: ConditionalInstruction,
    sessionID: string,
    text: string,
    form: PromptFormKind,
    sink: DeliverySink,
  ): Promise<boolean> {
    if (!sink.pushTranscript) return false
    await sink.pushTranscript(text, { harness: instruction.owner, instruction: instruction.id, form })
    return true
  }
}
