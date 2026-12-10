/**
 * Compile-time test for the motion hint of the builders. This file is never
 * run and never shipped — it is excluded from the build and checked by
 * `pnpm typecheck` (tsconfig.typecheck.json). The `@ts-expect-error` lines are
 * the assertions: if the type they guard stops being an error, tsc reports the
 * directive as unused and the check fails.
 */
import { WButton, WCard, WMetric, WProgressRing, WText } from './index'
import type { AnimateHint } from './index'

const noop = (): void => undefined

// Text and metric take the hint beside a key.
export const laps = WMetric({ key: 'laps', label: 'Laps', value: 3, animate: 'value' })
export const status = WText('Paused', { key: 'status', role: 'body', animate: 'value' })
export const hint: AnimateHint = 'value'
// Without the hint a key is optional, as before.
export const plain = WMetric({ label: 'Laps', value: 3 })
export const keyed = WText('Paused', { key: 'status' })

// @ts-expect-error the hint needs a key
WMetric({ label: 'Laps', value: 3, animate: 'value' })
// @ts-expect-error the hint needs a key
WText('Paused', { animate: 'value' })
// @ts-expect-error no other value
WText('Paused', { key: 'status', animate: 'presence' })
// @ts-expect-error only text and metric take it
WButton({ label: 'Stop', onTap: noop, key: 'stop', animate: 'value' })
// @ts-expect-error only text and metric take it
WProgressRing({ value: 0.5, key: 'ring', animate: 'value' })
// @ts-expect-error only text and metric take it
WCard({ body: [], key: 'card', animate: 'value' })
