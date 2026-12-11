/**
 * Compile-time test for the props of a Glance. This file is never run and
 * never shipped — it is excluded from the build and checked by
 * `pnpm typecheck` (tsconfig.typecheck.json). The `@ts-expect-error` lines are
 * the assertions: if the type they guard stops being an error, tsc reports the
 * directive as unused and the check fails.
 */
import { defineGlance, WCard, WMetric, WScreen } from './index'
import type { AuthoredCard, AuthoredScreen, MetricNode } from './index'

const Stat = defineGlance({
  render: ({ label, value }: { label: string; value: number }) => WMetric({ label, value }),
})

// A key is accepted although the props of the render do not declare it.
export const keyed: MetricNode = Stat({ key: 'hr', label: 'Heart rate', value: 72 })
export const unkeyed: MetricNode = Stat({ label: 'Heart rate', value: 72 })

// @ts-expect-error a key is a string
Stat({ key: 1, label: 'Heart rate', value: 72 })
// @ts-expect-error the props of the render are still checked
Stat({ key: 'hr', label: 'Heart rate' })
// @ts-expect-error an unknown prop
Stat({ key: 'hr', label: 'Heart rate', value: 72, unit: 'bpm' })

// The result keeps the type the render returns.
export const screen: AuthoredScreen = WScreen({
  body: [Stat({ key: 'a', label: 'A', value: 1 })],
})
// @ts-expect-error a metric is not a screen
export const notAScreen: AuthoredScreen = Stat({ label: 'A', value: 1 })

// A card is named by its type from the package index.
export const card: AuthoredCard = WCard({ body: [Stat({ label: 'A', value: 1 })] })
