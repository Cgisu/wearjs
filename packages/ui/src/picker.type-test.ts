/**
 * Compile-time test for the props of `WPicker`. This file is never run and
 * never shipped — it is excluded from the build and checked by
 * `pnpm typecheck` (tsconfig.typecheck.json). The `@ts-expect-error` lines are
 * the assertions: if the type they guard stops being an error, tsc reports the
 * directive as unused and the check fails.
 */
import { WPicker } from './index'
import type { AuthoredPicker } from './index'

const sports = [
  { id: 'run', label: 'Run' },
  { id: 'swim', label: 'Swim' },
]

// The options form: the value is an option id and the handler receives one.
export const options: AuthoredPicker = WPicker({
  label: 'Sport',
  options: sports,
  value: 'run',
  onChange: (id: string) => void id,
})

// The range form: the value is a number and the handler receives one.
export const range: AuthoredPicker = WPicker({
  key: 'minutes',
  label: 'Minutes',
  min: 0,
  max: 59,
  minDigits: 2,
  wrap: true,
  value: 5,
  onChange: (minutes: number) => void minutes,
})

// @ts-expect-error options with a handler that receives a number
WPicker({ label: 'Sport', options: sports, value: 'run', onChange: (n: number) => void n })
// @ts-expect-error a range with a handler that receives an id
WPicker({ label: 'Minutes', min: 0, max: 59, value: 5, onChange: (id: string) => void id })
// @ts-expect-error min beside options
WPicker({ label: 'Sport', options: sports, min: 0, value: 'run', onChange: () => undefined })
// @ts-expect-error a range without max
WPicker({ label: 'Minutes', min: 0, value: 5, onChange: () => undefined })
// @ts-expect-error a number value with options
WPicker({ label: 'Sport', options: sports, value: 1, onChange: () => undefined })
// @ts-expect-error no label
WPicker({ options: sports, value: 'run', onChange: () => undefined })
