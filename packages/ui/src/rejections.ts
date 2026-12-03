import { reportError } from '@wearjs/core'

/** True for a promise, or anything else with a `then` method. */
export const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === 'object' || typeof value === 'function') &&
  value !== null &&
  typeof (value as { then?: unknown }).then === 'function'

/**
 * When an async hook or handler returned a promise, report its rejection with
 * `context`, as a throw from a synchronous one is reported.
 */
export function reportRejection(value: unknown, context: string): void {
  if (isThenable(value)) {
    value.then(undefined, (error: unknown) => reportError(error, context))
  }
}
