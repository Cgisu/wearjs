# @wearjs/wearx

Explicit, selector-based global state for wear.js apps. A screen's own `set`
covers that screen; wearx holds state that outlives or crosses screens —
the current workout, auth, cached data — and drives re-renders when it
changes.

State is a plain object, `setState` merges and notifies, and
`select` reads a slice. Computed values are lazy getters and there is no
`Proxy` anywhere, so wearx runs on every engine wear.js targets.

```ts
import { createStore } from '@wearjs/wearx'

export const session = createStore({
  state: { workoutId: undefined as string | undefined, hr: 0 },
  computed: {
    inWorkout: s => s.workoutId !== undefined,
  },
  actions: {
    startWorkout(set, id: string) {
      set({ workoutId: id })
    },
    setHr(set, hr: number) {
      set({ hr })
    },
  },
})
```

## Reading state

- **`store.select(s => s.hr)`** — reads a slice. Called inside a screen, it
  also records the selector and the value it returned, so the screen
  re-renders when a write to the store makes the selector return another
  value (by `Object.is`). A write to a slice the screen did not read does not
  run the screen function. A second argument, `equal(next, prev)`, replaces
  `Object.is`; `shallowEqual` compares a derived array or object entry by
  entry: `store.select(s => s.runs.filter(r => r.done), shallowEqual)`.
  `store.whenever(selector, callback, equal?)` takes the same argument.
- **`store.getState()`** — a plain snapshot, no subscription. For logic
  outside a render.
- **`store.computed.inWorkout`** — a derived value, recomputed from current
  state on each read. Read inside a screen, it is recorded and compared the
  same way as a `select`.

```ts
// In a screen function:
home: () =>
  WScreen({
    title: 'Vitals',
    body: [WMetric({ label: 'Heart rate', value: session.select(s => s.hr), unit: 'bpm' })],
  })
```

## Changing state

- **`store.actions.setHr(88)`** — actions declared with `(set, ...args)` are
  called with just `...args`; `set` is injected. Use `set(prev => …)` for
  read-modify-write.
- **`store.setState({ hr: 88 })`** — merge directly when you don't need a
  named action.

Both notify subscribers, which re-renders the screens whose last render read
a value that the write changed — including from async sources (a sensor
stream, a timer, a fetch) that fire outside any screen handler. Write new
objects and arrays instead of changing them in place: a selector that
returns the same array after a `push` reads as unchanged.

## Why explicit

wearx uses no `Proxy`, so it runs on the most constrained engine wear.js
targets. An app's own state, the
one `defineApp` holds and screens change with `set`, is already shared by
all of its screens; reach for wearx when state should live outside the app
definition, be derived, or be driven by something other than a screen.

## License

MIT
