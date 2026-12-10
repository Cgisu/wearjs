/**
 * The development stand-in for the shell's holder of open requests (WearOpen
 * in each shell), for a page or a test without a watch: a plugin's
 * development fallback submits a request here as a source of a shell submits
 * one there, and the app takes it the way it takes one from a shell.
 *
 * A request submitted before an app listens is offered the way a shell
 * offers one before the app script runs: it is kept in
 * `globalThis.__WEAR_OPEN__`, as bootstrap.js's `__wearOpen` keeps it, and
 * the app reads it when it starts. One submitted while an app listens is
 * held and the app is told, and it takes the request once, as with the Ui
 * event `open` and `Ui.takeOpen`. The newest request is kept.
 */

let held: string | undefined
let signal: (() => void) | undefined

/** Submits an open request (`{ v, source, route?, params?, detail? }`). */
export function submitDevOpen(request: Record<string, unknown>): void {
  const text = JSON.stringify(request)
  if (signal === undefined) {
    ;(globalThis as Record<string, unknown>).__WEAR_OPEN__ = text
    return
  }
  held = text
  signal()
}

/** Tells `listener` of each request submitted from now on; returns the unsubscribe. */
export function listenDevOpen(listener: () => void): () => void {
  signal = listener
  return () => {
    if (signal === listener) signal = undefined
  }
}

/** The held request as JSON text, handed over once; `undefined` when none is held. */
export function takeDevOpen(): string | undefined {
  const text = held
  held = undefined
  return text
}

/** Forgets the held request and the listener (tests). */
export function resetDevOpen(): void {
  held = undefined
  signal = undefined
}
