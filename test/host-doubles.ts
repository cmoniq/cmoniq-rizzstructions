/**
 * The doubles of the host that the tests need: the catalogue of the skills and the stream
 * of the events.
 *
 * They are not written for the plugin alone — the host is what decides how a catalogue
 * behaves, and the plugin has to live with it.
 */

/** One raw event on the fake host event stream. */
export interface FakeHostEvent {
  readonly type: string
  readonly properties?: unknown
  readonly data?: unknown
}

/** The editor the host hands to a transform. */
export interface CatalogueEditor {
  add(skill: Record<string, unknown>): void
  remove(id: string): void
  get(id: string): { id: string; path?: string } | undefined
  list(): Array<{ id: string; path?: string }>
}

/** One skill in the catalogue of the host. */
export interface CatalogueEntry {
  id: string
  name: string
  description: string
  path: string
  content: string
}

/**
 * The catalogue of the skills of the host.
 *
 * The host keeps one catalogue for the whole server. A transform that is registered is
 * applied to it, and it is applied again on every reload — that is how a skill of a
 * plugin survives a reload, and that is how a skill that was taken out stays out.
 */
export class FakeCatalogue {
  readonly entries = new Map<string, CatalogueEntry>()
  /** The ids that were written into the catalogue, in the order they were written. */
  readonly added: string[] = []
  /** The ids that were taken out of the catalogue, in the order they were taken out. */
  readonly removed: string[] = []

  private apply: ((editor: CatalogueEditor) => void) | undefined

  readonly skill = {
    transform: async (cb: (editor: CatalogueEditor) => void) => {
      this.apply = cb
      this.run()
      return {
        dispose: async () => {
          this.apply = undefined
        },
      }
    },
    reload: async () => {
      this.run()
    },
  }

  /** Put a skill of the host into the catalogue, as the scan of the disk would. */
  seed(entry: CatalogueEntry): void {
    this.entries.set(entry.id, { ...entry })
  }

  /** Whether the catalogue holds the skill. */
  has(id: string): boolean {
    return this.entries.has(id)
  }

  private run(): void {
    const apply = this.apply
    if (!apply) return
    apply({
      add: (skill) => {
        const id = String(skill.id)
        this.entries.set(id, {
          id,
          name: String(skill.name ?? id),
          description: String(skill.description ?? ""),
          path: String(skill.path ?? ""),
          content: String(skill.content ?? ""),
        })
        this.added.push(id)
      },
      remove: (id) => {
        this.entries.delete(id)
        this.removed.push(id)
      },
      get: (id) => this.entries.get(id),
      list: () => [...this.entries.values()],
    })
  }
}

/**
 * The stream of the events of the host.
 *
 * The host has no hook for a session that goes away, so the plugin has to hear the
 * event on the stream.
 */
export class FakeEvents {
  /** The events of the host, in the order they happened. */
  private readonly history: FakeHostEvent[] = []
  private readonly waiters: Array<() => void> = []
  private aborted = false

  readonly event = {
    subscribe: (options?: { types?: readonly string[]; signal?: AbortSignal }) => {
      const signal = options?.signal
      const stop = () => {
        this.aborted = true
        this.wake()
      }
      if (signal?.aborted) stop()
      else signal?.addEventListener("abort", stop)
      // Every subscriber reads the whole stream: the host delivers the event to each of
      // them, not to the one that happens to be first.
      return this.stream()
    },
  }

  /** Let the plugin hear an event. */
  push(event: FakeHostEvent): void {
    this.history.push(event)
    this.wake()
  }

  private wake(): void {
    // Every subscriber waits for the event: the host delivers it to all of them.
    const waiters = this.waiters.splice(0)
    for (const waiter of waiters) waiter()
  }

  private async *stream(): AsyncGenerator<FakeHostEvent> {
    let cursor = 0
    while (!this.aborted) {
      if (cursor < this.history.length) {
        yield this.history[cursor++] as FakeHostEvent
        continue
      }
      await new Promise<void>((resolve) => this.waiters.push(resolve))
    }
  }
}

/** Let the pending work of the plugin settle. */
export async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20))
}

/**
 * The host that drives the delivery of the project handbooks.
 *
 * The delivery answers the events of the interface; the host turns them into the hooks of
 * its program and puts what the delivery says where the program expects it.
 */
export function attachDelivery(
  // The fake host of a test is cast to the context of the client of the service, whose
  // hooks are optional and overloaded: the double takes the host as it is.
  ctx: any,
  delivery: { handle: (event: any) => Promise<{ say?: string }> },
): void {
  ctx.session.hook("prompt", async (ev: any) => {
    const answer = await delivery.handle({
      kind: "prompt",
      sessionID: ev.sessionID,
      prompt: ev.prompt?.text ?? "",
      metadata: ev.metadata,
    })
    if (answer.say) ev.system?.push?.({ type: "text", text: `\n\n${answer.say}\n` })
  })
  ctx.session.hook("context", async (ev: any) => {
    const answer = await delivery.handle({ kind: "context", sessionID: ev.sessionID })
    if (answer.say) ev.system.push({ type: "text", text: `\n\n${answer.say}\n` })
  })
  ctx.tool.hook("execute.before", async (ev: any) => {
    await delivery.handle({
      kind: "tool.before",
      sessionID: ev.sessionID,
      tool: ev.tool,
      input: ev.input,
    })
  })
}
