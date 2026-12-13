/**
 * Compile-time test: the types of `select` and `whenever` with an `equal`
 * argument. Never run nor shipped; checked by `pnpm typecheck`.
 */
import { createStore, shallowEqual } from '@wearjs/wearx'

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

const log = createStore({ state: { hr: 60, runs: [{ id: 1, done: true }] } })

export const done = log.select(s => s.runs.filter(r => r.done), shallowEqual)
export const selected: Same<typeof done, { id: number; done: boolean }[]> = true

log.select(
  s => s.hr,
  (next, prev) => {
    // The comparison receives the selected type.
    const sum: number = next + prev
    return sum > 0
  },
)

log.whenever(
  s => s.runs.map(r => r.id),
  (next, prev) => {
    const ids: number[] = next.concat(prev)
    return ids
  },
  shallowEqual,
)

log.select(
  // @ts-expect-error equal compares values of the selected type
  s => s.hr,
  (next: string, prev: string) => next === prev,
)

export const compares: Same<typeof shallowEqual, (a: unknown, b: unknown) => boolean> = true
