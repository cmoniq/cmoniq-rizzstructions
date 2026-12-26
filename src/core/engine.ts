import { DEFAULT_ATTENTION_BUDGET, ZERO_MIN_STEPS, type AttentionBudget } from "./budget.js"
import {
  DEFAULT_PRIORITY,
  activePrompts,
  chargeForm,
  decideActivation,
  earnStep,
  factsOf,
  formOf,
  isCompactionEvent,
  isStepEvent,
  resetCompactionBudgets,
  staggerOffset,
  windowEnd,
  type Activation,
  type CadenceReason,
} from "./cadence.js"
import { digestText, holdsOlderWording } from "./known-text.js"
import type { RuleSessionLedger, SessionRuntime } from "./ledger.js"
import { SessionStore, type SessionRuntimeSnapshot } from "./session-store.js"
import {
  PROMPT_PRIORITY_WEIGHTS,
  eventList,
  matchesEnvFilter,
  promptFormLengths,
  resolvePromptForms,
  selectPromptForm,
  type PromptFacts,
  type PromptFormKind,
  type PromptPriority,
} from "./prompt.js"
import { announceWithdrawal, closeWindow, type WindowEnd } from "./withdrawal.js"
import type { InstructionContext, ConditionalInstruction, InstructionEvent, DeliveredInstruction, DeliverySink, TraceEntry } from "./types.js"

/** The options of the engine. */
export interface RizzstructionsEngineOptions {
  /** Clock override (for deterministic tests). */
  now?: () => number
  /** Maximum in-memory trace entries kept in the ring buffer (default: 500). */
  maxTrace?: number
  /** The budget of the attention of a session. */
  budget?: AttentionBudget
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
 * prompts, the pacing of the attention budget and an inspectable audit trace. It is host-agnostic:
 * the text of a prompt always leaves the engine through the one way a program carries a prompt out
 * — into the transcript of the session.
 */
export class RizzstructionsEngine {
  private readonly rules = new Map<string, ConditionalInstruction>()
  private readonly sessions: SessionStore
  private readonly trace: TraceEntry[] = []
  private readonly nowFn: () => number
  private readonly maxTrace: number
  private readonly deliverListeners = new Set<(delivered: DeliveredInstruction) => void>()
  private readonly traceListeners = new Set<(entry: TraceEntry) => void>()
  private budget: AttentionBudget
  private machineEnv: readonly string[]
  private attachedCount = 0

  constructor(options: RizzstructionsEngineOptions = {}) {
    this.nowFn = options.now ?? (() => Date.now())
    this.sessions = new SessionStore(this.nowFn)
    this.maxTrace = options.maxTrace ?? 500
    this.budget = options.budget ?? DEFAULT_ATTENTION_BUDGET
    this.machineEnv = options.env ?? []
    if (options.onDeliver) this.deliverListeners.add(options.onDeliver)
    if (options.onTrace) this.traceListeners.add(options.onTrace)
  }

  /** The budget of the attention of a session. */
  setBudget(budget: AttentionBudget): void {
    this.budget = budget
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
    return [...this.rules.values()].sort((a, b) => priorityWeight(b.priority) - priorityWeight(a.priority))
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
   * A prompt speaks when its activation window is open and its cadence allows it; the text leaves
   * the engine through the sink, which is the transcript of the session.
   */
  async evaluate(
    sessionID: string,
    event: InstructionEvent,
    payload: Record<string, unknown>,
    sink: DeliverySink,
    options?: { readonly observeOnly?: boolean },
  ): Promise<DeliveredInstruction[]> {
    const rt = this.session(sessionID)
    const now = this.nowFn()
    const ctx: InstructionContext = {
      sessionID,
      event,
      payload,
      turn: rt.turn,
      toolCalls: rt.toolCalls,
      now,
      state: <T = unknown>(ns: string) => rt.state.get(ns) as T | undefined,
      notes: rt.notes,
    }
    const facts = factsOf(ctx, this.machineEnv)
    const matching = this.listRules().filter((instruction) => eventList(instruction.on).includes(event))
    const delivered: DeliveredInstruction[] = []
    const isStep = isStepEvent(event)

    if (isStep) {
      rt.steps += 1
      const active = activePrompts(this.rules.values(), rt)
      for (const prompt of active) {
        this.ledger(rt, prompt.id).steps += 1
      }
      earnStep(rt.rules, active, this.budget)
    }

    if (isCompactionEvent(event)) resetCompactionBudgets(rt.rules)
    if (options?.observeOnly) {
      for (const instruction of matching) {
        if (instruction.surface === "silent" && instruction.when) await instruction.when(ctx)
      }
      return []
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
      const applies = instruction.when ? Boolean(await instruction.when(ctx)) : true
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
        if (activation.kind === "quiet") {
          this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: instruction.trigger ? "not-triggered" : "expired" })
          continue
        }

        const rendered = instruction.render ? await instruction.render(ctx) : undefined
        if (instruction.render && !rendered) {
          this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "render-empty" })
          continue
        }
        const forms = resolvePromptForms(rendered?.forms ?? instruction.forms, instruction.id)
        led.lengths = promptFormLengths(forms)
        const minSteps = this.budget.minSteps ?? ZERO_MIN_STEPS
        const isNewWording = holdsOlderWording(instruction, led, forms.full)
        if (!isNewWording) led.recalled = false
        const decision = isNewWording ? NEW_WORDING : formOf(instruction, led, activation, event, rt.steps, minSteps)
        if (!decision) {
          this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "cadence" })
          continue
        }
        const text = selectPromptForm(forms, decision.form, instruction.id)
        const sent = await this.deliver(instruction, sessionID, text, decision.form, sink)
        if (!sent) {
          this.recordTrace({ at: now, sessionID, ruleId: instruction.id, owner: instruction.owner, event, action: "skipped", reason: "transcript-unavailable" })
          continue
        }
        const anchorOffset =
          decision.reason === "activation" || decision.reason === "compaction"
            ? staggerOffset(instruction.id, minSteps.nudge)
            : 0
        chargeForm(led, decision.form, rt.steps, anchorOffset)
        led.fires += 1
        led.lastFiredAt = now
        led.lastTurnFired = rt.turn
        if (decision.form === "full" || led.knownText === undefined) led.knownText = digestText(forms.full)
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
          shorter: { brief: forms.brief, nudge: forms.nudge },
          summary: rendered?.summary ?? text.slice(0, 160),
          detail: rendered?.detail,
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

/** A text that changed while the service was down is new to the session. */
const NEW_WORDING = { form: "full", reason: "activation" } as const

/** The weight of the priority of a prompt in the attention budget; the stronger prompt speaks first. */
function priorityWeight(priority: PromptPriority | undefined): number {
  return PROMPT_PRIORITY_WEIGHTS[priority ?? DEFAULT_PRIORITY]
}
