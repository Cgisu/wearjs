/** Timer functions, injected so tests control time. */
export interface Timers {
  set(callback: () => void, ms: number): unknown
  clear(handle: unknown): void
}

export const realTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export interface RunContext {
  /** True once a newer request for the same key exists, or the queue is disposed: drop the result. */
  isStale(): boolean
}

export type Job = (context: RunContext) => Promise<void>

/**
 * Runs CLI jobs for the editor: a request waits `delayMs` and a newer request
 * for the same key replaces it (a burst of saves gives one run); one job runs
 * at a time; and a job learns that its result is stale when a newer request
 * for its key came in while it ran, which then runs after it.
 */
export class RunQueue {
  private readonly timers = new Map<string, unknown>()
  private readonly ready = new Map<string, Job>()
  private readonly generations = new Map<string, number>()
  private running = false
  private disposed = false
  private idle: (() => void)[] = []

  constructor(
    private readonly delayMs: number,
    private readonly clock: Timers = realTimers,
  ) {}

  request(key: string, job: Job): void {
    if (this.disposed) {
      return
    }
    this.generations.set(key, (this.generations.get(key) ?? 0) + 1)
    const pending = this.timers.get(key)
    if (pending !== undefined) {
      this.clock.clear(pending)
    }
    this.timers.set(
      key,
      this.clock.set(() => {
        this.timers.delete(key)
        // Delete first so the key moves to the end: requests run in the order they settle.
        this.ready.delete(key)
        this.ready.set(key, job)
        void this.pump()
      }, this.delayMs),
    )
  }

  /** Resolves when nothing waits, is ready, or runs. */
  whenIdle(): Promise<void> {
    if (this.isIdle()) {
      return Promise.resolve()
    }
    return new Promise(resolve => this.idle.push(resolve))
  }

  dispose(): void {
    this.disposed = true
    for (const handle of this.timers.values()) {
      this.clock.clear(handle)
    }
    this.timers.clear()
    this.ready.clear()
    this.settle()
  }

  private isIdle(): boolean {
    return this.timers.size === 0 && this.ready.size === 0 && !this.running
  }

  private settle(): void {
    if (this.isIdle()) {
      const waiting = this.idle
      this.idle = []
      waiting.forEach(resolve => resolve())
    }
  }

  private async pump(): Promise<void> {
    if (this.running) {
      return
    }
    if (this.disposed) {
      this.settle()
      return
    }
    const next = this.ready.entries().next()
    if (next.done) {
      this.settle()
      return
    }
    const [key, job] = next.value
    this.ready.delete(key)
    this.running = true
    const generation = this.generations.get(key)
    try {
      await job({
        isStale: () => this.disposed || this.generations.get(key) !== generation,
      })
    } catch {
      // A job reports its own failures; one that throws must not stop the queue.
    } finally {
      this.running = false
    }
    void this.pump()
  }
}
