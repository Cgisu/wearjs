# State with wearx

The `state` object of `defineApp`, with the `set` in each screen's context, is the app's own state, shared by all its screens. `@wearjs/wearx` is for state with a life of its own: the current workout, a signed-in user, cached data. A store is a plain object with a few functions around it. There is no `Proxy` anywhere, so wearx runs on every watch engine.

## Creating a store

```js
// run
import { defineApp, WScreen, WMetric, WButton } from '@wearjs/ui'
import { createStore } from '@wearjs/wearx'

const session = createStore({
  name: 'session',
  state: { workoutId: undefined, hr: 0 },
  computed: {
    inWorkout: state => state.workoutId !== undefined,
  },
  actions: {
    start(set, id) {
      set({ workoutId: id })
    },
    setHr(set, hr) {
      set({ hr })
    },
  },
})

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: session.computed.inWorkout ? 'In workout' : 'Idle',
        body: [
          WMetric({ label: 'Heart rate', value: session.select(state => state.hr), unit: 'bpm' }),
          WButton({ label: 'Start', onTap: () => session.actions.start('run') }),
        ],
      }),
  },
}).start()
// expect: Idle
```

`createStore({ state, computed, actions, name })` takes:

| Option     | Meaning                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| `state`    | The initial state, a plain object.                                                                                          |
| `computed` | Derived values. Each is a function of the state, evaluated on every read.                                                   |
| `actions`  | Mutations. Each receives `set` first, then the caller's arguments.                                                          |
| `name`     | Optional. Named stores can be observed and patched by [developer tools](developer-tools.md); unnamed ones are not reported. |

## Reading

- `store.select(state => slice)` returns the slice. Inside a screen function it also records the selector and the value it returned.
- `store.computed.name` returns the derived value, and is recorded the same way.
- `store.getState()` returns the current state without recording anything, for logic outside a render.

The runtime records what a screen read from each store while it rendered and subscribes to exactly those stores. After a write to one of them, it runs the selectors and computed values that the last render read again, on the new state, and compares each result with the value read, by `Object.is`. The screen renders again only when one of them differs, so a screen that shows the UI state of a store does not run its function for each sample that a sensor stream writes to the same store. A selector that throws on the new state counts as a change, and the render reports the error. Reading with `select` or `computed` outside a render records nothing.

The comparison is by identity, which decides what is worth selecting:

- A selector that returns a value from the state (`state => state.mode`, `state => state.user.zones.max`) renders the screen only when that value changes.
- A selector that returns the whole state (`state => state`), or that builds a new object or array (`state => state.runs.filter(...)`), returns a new value after every write, so the screen renders after every write to that store, as any read did before. A `computed` value that builds a new object behaves the same way.
- A value read through `getState()` in a screen function is not recorded: a write that changes only that value does not render the screen. Read it with `select`.
- Write new objects and arrays instead of changing them in place. A write that keeps the same array after a `push` leaves a selector that returns that array unchanged, and the screen keeps the old list.

## Writing

- `store.actions.name(...args)` calls the action with `set` injected.
- `store.setState(partial)` merges a partial object, or `store.setState(state => partial)` merges what the function returns. The merge is shallow: `{ ...state, ...partial }`.
- `set` inside an action is the same function as `setState`.

Each write notifies subscribers, so a write renders the screen when it changes a value the screen read, from a handler or from outside one (a timer, a sensor stream, a `fetch` callback). The writes of a handler that the shell dispatched are sent as one render, and other writes as one render after the code that made them returns; a render that would send the payload already on screen sends nothing ([The app model](app-model.md#what-a-render-is)). A subscriber or a `whenever` callback that throws does not stop the others, the screens' renders among them: every one runs, then `setState` throws the first error.

## whenever

`store.whenever(selector, callback)` runs a side effect when the selected slice changes. The change is detected with `Object.is`, the callback receives the new and the previous value, and the initial value is not reported. It returns a function that stops watching. Use it for reactions that are not rendering: saving to storage, starting a stream, playing a haptic.

```js
// run
import { defineApp, WScreen, WMetric, WButton } from '@wearjs/ui'
import { createStore } from '@wearjs/wearx'

const laps = createStore({ state: { count: 0, best: 0 } })

const stop = laps.whenever(
  state => state.count,
  (next, previous) => console.log(`laps ${previous} -> ${next}`),
)

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: 'Laps',
        body: [
          WMetric({ label: 'Laps', value: laps.select(state => state.count) }),
          WButton({
            label: 'Add lap',
            onTap: () => laps.setState(state => ({ count: state.count + 1 })),
          }),
          WButton({ label: 'Stop logging', onTap: () => stop() }),
        ],
      }),
  },
}).start()
// expect: Laps
```

A change to `best` in this store would not call the callback, because the selector returns `count`.

## Several stores

A screen subscribes to every store it reads, and a store change does not render a screen that did not read it, nor one whose reads of that store return the same values. Named stores are listed by `getNamedStores()`; creating a second store with a name that is already used replaces the first one in that list.

## When to use which

| State                                      | Where                                                               |
| ------------------------------------------ | ------------------------------------------------------------------- |
| Only the app's screens read it             | `state` and `set` in `defineApp`                                    |
| Several screens or non-screen code read it | A wearx store                                                       |
| Must survive a restart                     | Either, saved with `@wearjs/plugin-storage` ([Plugins](plugins.md)) |
