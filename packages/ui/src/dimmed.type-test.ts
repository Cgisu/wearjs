/**
 * Compile-time test for the dimmed hint of the builders. This file is never
 * run and never shipped — it is excluded from the build and checked by
 * `pnpm typecheck` (tsconfig.typecheck.json). The `@ts-expect-error` lines are
 * the assertions: if the type they guard stops being an error, tsc reports the
 * directive as unused and the check fails.
 */
import { WButton, WCard, WDivider, WMetric, WSectionHeader, WText } from './index'
import type { DimmedHint } from './index'

const noop = (): void => undefined

// Text and metric take either hint.
export const pace = WText('5:12', { dimmed: 'placeholder' })
export const heart = WMetric({ label: 'HR', value: 72, dimmed: 'placeholder' })
export const hidden = WText('Balance', { dimmed: 'hide' })
export const hint: DimmedHint = 'hide'

// Every other node takes `hide` only.
export const stop = WButton({ label: 'Stop', onTap: noop, dimmed: 'hide' })
export const card = WCard({ body: [], dimmed: 'hide' })
export const header = WSectionHeader('Today', { dimmed: 'hide' })
export const line = WDivider({ dimmed: 'hide' })
// @ts-expect-error a placeholder is drawn for text and metric only
WButton({ label: 'Stop', onTap: noop, dimmed: 'placeholder' })
// @ts-expect-error a placeholder is drawn for text and metric only
WCard({ body: [], dimmed: 'placeholder' })
// @ts-expect-error no other value
WText('5:12', { dimmed: 'keep' })
