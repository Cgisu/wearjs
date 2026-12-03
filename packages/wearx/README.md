# @wearjs/wearx

Explicit, selector-based global state for wear.js apps. A screen's own `set`
covers that screen; **wearx** holds state that outlives or crosses screens —
the current workout, auth, cached data — and drives re-renders when it
changes.

No magic: state is a plain object, `setState` merges and notifies, and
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
  also subscribes that screen to the store, so the screen re-renders when the
  slice's store changes (and _only_ screens that read a store re-render for
  it).
- **`store.getState()`** — a plain snapshot, no subscription. For logic
  outside a render.
- **`store.computed.inWorkout`** — a derived value, recomputed from current
  state on each read. Read inside a screen, it subscribes that screen to the
  store just as `select` does.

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

Both notify subscribers, which re-renders the screens that read the store —
including from async sources (a sensor stream, a timer, a fetch) that fire
outside any screen handler.

## Why explicit

wearx is deliberately un-magical: predictable, debuggable, and portable to
the most constrained engine wear.js targets. An app's own state, the
one `defineApp` holds and screens change with `set`, is already shared by
all of its screens; reach for wearx when state should live outside the app
definition, be derived, or be driven by something other than a screen.

## License

MIT
