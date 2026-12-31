/**
 * Per-session FIFO async serialization queue.
 *
 * Overlapping operations targeting the same session key execute strictly one after another,
 * while operations targeting different session keys run concurrently without blocking each other.
 * A rejected task releases the queue so later work for the same session still proceeds.
 */
export class SessionQueue {
  private readonly tails = new Map<string, Promise<void>>()

  /** Run `work` after any previously queued work for `key` has settled. */
  async run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = previous.then(() => current)
    this.tails.set(key, tail)
    await previous
    try {
      return await work()
    } finally {
      release()
      if (this.tails.get(key) === tail) {
        this.tails.delete(key)
      }
    }
  }
}
