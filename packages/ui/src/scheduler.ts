import { reportError } from '@wearjs/core'

/**
 * How many times one render may run the screen function again because a
 * render was requested while it ran, before the runtime reports a loop.
 */
export const MAX_RENDER_PASSES = 10

/** Runs a job once the code running now has returned. */
export type Defer = (job: () => void) => void

/**
 * Queues a promise job. The watch engines run the pending jobs when an
 * evaluation of the shell returns: QuickJS (watchOS) after every
 * evaluation, Rhino (Wear OS) when a script completes. Browsers and Node run
 * them after each task. An engine without promises gets a timer, and one
 * without either runs the job at once.
 */
export const promiseJob: Defer = job => {
  if (typeof Promise === 'function') {
    void Promise.resolve().then(job)
  } else if (typeof setTimeout === 'function') {
    setTimeout(job, 0)
  } else {
    job()
  }
}

/** What the scheduler renders. */
export interface RenderTarget<T> {
  /**
   * Run the screen function once and return what to send, or `undefined`
   * when the render failed; the target reports the failure.
   */
  build(): T | undefined
  /** Send the result of the last pass of a render. */
  commit(result: T): void
  /** The id of the screen on top, for reports. */
  screenId(): string
}

/**
 * Decides when the app renders.
 *
 * - A render requested while a native action is dispatched waits for the
 *   end of the action, which renders once.
 * - Any other request marks the app as needing a render and queues a job
 *   (see {@link promiseJob}); the first job that runs renders once for all
 *   the requests made before it. A job is queued per request, so a job the
 *   engine drops (Rhino drops the queue when the shell replaces a stopped
 *   context) delays a render until the next request instead of stopping
 *   every later one.
 * - A render requested while a render runs (a screen function that sets
 *   state or navigates) makes the running render discard its result and run
 *   the screen function again, up to {@link MAX_RENDER_PASSES} times.
 *
 * An engine that stops a script at its execution limit unwinds without
 * running `finally` blocks, so an action or a render can be left marked as
 * running. Neither can be running when a new action or a job starts, so a
 * mark found then is such a leftover: it is cleared and reported.
 */
export class RenderScheduler<T> {
  // A render was requested and has not run yet.
  private dirty = false
  // Between the first pass of a render and its commit.
  private rendering = false
  // A render was requested while one ran: the pass in progress is outdated.
  private again = false
  // A native action is being dispatched.
  private inAction = false
  // Identifies the action in progress to the timer that checks it ended.
  private actionCount = 0

  constructor(
    private readonly target: RenderTarget<T>,
    private readonly defer: Defer = promiseJob,
  ) {}

  /** Ask for a render: after the running render, after the action, or in a job. */
  request(): void {
    this.dirty = true
    if (this.rendering) {
      // The pass in progress is outdated. The job queued below then finds
      // nothing to do, unless the engine stopped this render: a job never
      // runs during a render, so it finds the mark and renders.
      this.again = true
    }
    if (!this.inAction) {
      this.defer(this.flush)
    }
  }

  /** Whether a render is running (between its first pass and its commit). */
  isRendering(): boolean {
    return this.rendering
  }

  /** Render now; inside a render, the running one renders again instead. */
  renderNow(): void {
    if (this.rendering) {
      this.dirty = true
      this.again = true
      return
    }
    this.rendering = true
    let result: T | undefined
    let passes = 0
    try {
      do {
        this.again = false
        passes++
        result = this.target.build()
      } while (this.again && passes < MAX_RENDER_PASSES)
    } finally {
      this.rendering = false
    }
    // Every request made during the passes is drawn by the last one.
    this.dirty = false
    if (this.again) {
      this.again = false
      reportError(
        new Error(
          `a render was requested while rendering, ${MAX_RENDER_PASSES} times in a row; a screen function must not set state, write a store or navigate`,
        ),
        `render of screen "${this.target.screenId()}"`,
      )
    }
    if (result !== undefined) {
      this.target.commit(result)
    }
  }

  /** Dispatch a native action: the renders it causes are sent once, when it returns. */
  runAction(run: () => void): void {
    // An action never arrives inside another one or inside a render, so a
    // mark found here was left by a script the engine stopped. What it left
    // unsent is drawn when this action ends.
    this.clearLeftovers()
    const token = ++this.actionCount
    // The same leftover, noticed as soon as the engine is free again: a timer
    // cannot fire while the action runs, so if it finds this action still
    // open, its handler never returned.
    const watch =
      typeof setTimeout === 'function'
        ? setTimeout(() => {
            if (this.inAction && this.actionCount === token) {
              this.clearLeftovers()
              if (this.dirty) {
                this.renderNow()
              }
            }
          }, 0)
        : undefined
    this.inAction = true
    try {
      run()
    } finally {
      this.inAction = false
      if (watch !== undefined) {
        clearTimeout(watch)
      }
      if (this.dirty) {
        this.renderNow()
      }
    }
  }

  /** Forget every request and mark (the app stopped). Queued jobs find nothing to do. */
  reset(): void {
    this.dirty = false
    this.rendering = false
    this.again = false
    this.inAction = false
  }

  // A job runs on its own turn: no action and no render can be running then.
  private readonly flush = (): void => {
    try {
      this.clearLeftovers()
      if (this.dirty) {
        this.renderNow()
      }
    } catch (error) {
      // Nothing calls a job back; report what escaped it.
      reportError(error, `render of screen "${this.target.screenId()}"`)
    }
  }

  /** Clear and report the marks of an action or a render the engine stopped. */
  private clearLeftovers(): void {
    if (this.rendering) {
      this.rendering = false
      this.again = false
      // Nothing of that render was sent.
      this.dirty = true
      reportError(
        new Error('a render did not return; the engine stopped it at its execution limit'),
        `render of screen "${this.target.screenId()}"`,
      )
    }
    if (this.inAction) {
      this.inAction = false
      reportError(
        new Error('a handler did not return; the engine stopped it at its execution limit'),
        `handler on screen "${this.target.screenId()}"`,
      )
    }
  }
}
