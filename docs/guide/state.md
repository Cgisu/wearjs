# State with wearx

The `state` object of `defineApp`, with the `set` in each screen's context, is the app's own state, shared by all its screens. `@wearjs/wearx` is for state with a life of its own: the current workout, a signed-in user, cached data. A store is a plain object with a few functions around it. There is no `Proxy` anywhere, so wearx runs on every watch engine.

The two also differ in what a write costs at present. `set` and `setState` of the app cause a render ([What a render is](app-model.md#what-a-render-is)), whichever key they change. A write to a store causes one only when a value the screen read differs ([Reading](#reading)). In both cases a tree that is the same as the one on screen is not sent to the watch. Keep the values that most screens show in the app's state, and put a value that is written often and shown by few screens, such as the samples of a sensor, in a store.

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
- A selector that returns the whole state (`state => state`), or that builds a new object or array (`state => state.runs.filter(...)`), returns a new value after every write, so the screen renders after every write to that store, as any read did before. A `computed` value that builds a new object behaves the same way. For a derived list or object, pass `shallowEqual` as the second argument of `select` ([Comparing a derived value](#comparing-a-derived-value)).
- A value read through `getState()` in a screen function is not recorded: a write that changes only that value does not render the screen. Read it with `select`.
- Write new objects and arrays instead of changing them in place. A write that keeps the same array after a `push` leaves a selector that returns that array unchanged, and the screen keeps the old list.

## Comparing a derived value

`store.select(selector, equal)` takes a second argument, `equal(next, prev)`, which replaces `Object.is` for that read: the screen renders again only when it returns `false`. `shallowEqual`, exported by `@wearjs/wearx`, is the comparison for a derived array or object. It is true for identical values, for arrays of one length, and for plain objects with the same own keys, when their entries are identical one by one (`Object.is`). Maps, sets, dates and class instances are equal only when identical. A function that throws counts as a change. Each read keeps its own `equal`, and `computed` takes none: use `select` with `equal` for a derived list that should not render after every write.

The comparison looks one level deep. An entry that was changed in place is not seen, so write a new entry instead of changing the old one.

```js
// run
import { defineApp, WScreen, WMetric, WButton } from '@wearjs/ui'
import { createStore, shallowEqual } from '@wearjs/wearx'

const log = createStore({
  state: {
    hr: 60,
    runs: [
      { id: 1, done: true },
      { id: 2, done: false },
    ],
  },
})

defineApp({
  state: {},
  screens: {
    home: () => {
      const done = log.select(state => state.runs.filter(run => run.done), shallowEqual)
      return WScreen({
        title: 'Runs',
        body: [
          WMetric({ label: 'Done', value: done.length }),
          WButton({ label: 'Sample', onTap: () => log.setState({ hr: 61 }) }),
        ],
      })
    },
  },
}).start()
// expect: Runs
```

A write to `hr` does not run the screen function: the filter builds a new array each time, and `shallowEqual` finds the same entries in it. Without `shallowEqual` that write renders the screen. `store.whenever(selector, callback, equal)` takes the same argument.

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

## Other state sources

The runtime does not depend on wearx. It reaches state through a read contract that `@wearjs/core` owns, and wearx is the built-in source of it. Another state source, such as a signal library or a cache of server data, can make screens follow it the same way.

While a screen function runs, the runtime keeps a collection open. A source registers what the screen read with `trackRead(key, make)`: `key` is an object of the source's own, and the collection holds one read per key, so ten reads of one source are one entry and one subscription. `trackRead` returns the read already registered under `key`, or the one that `make` returns, and `undefined` outside a render. A read has two functions:

| Function              | Meaning                                                                                       |
| --------------------- | --------------------------------------------------------------------------------------------- |
| `subscribe(listener)` | Calls `listener` after each write to the source and returns a function that unsubscribes.     |
| `changed()`           | Whether a value read during that render differs now. The source keeps the values in the read. |

```js
// run
import { trackRead } from '@wearjs/core'
import { defineApp, WScreen, WMetric } from '@wearjs/ui'

// A value with listeners of its own.
function source(initial) {
  let value = initial
  const listeners = new Set()
  const key = {}
  return {
    get() {
      const read = trackRead(key, () => {
        const seen = []
        return {
          seen,
          subscribe(listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
          changed: () => seen.some(old => !Object.is(old, value)),
        }
      })
      if (read) read.seen.push(value)
      return value
    },
    set(next) {
      value = next
      listeners.forEach(listener => listener())
    },
  }
}

const pace = source(5)

defineApp({
  state: {},
  screens: {
    home: () =>
      WScreen({
        title: `Pace ${pace.get()}`,
        body: [WMetric({ label: 'Pace', value: pace.get(), unit: 'min/km' })],
      }),
  },
}).start()

pace.set(6)
// expect: Pace 6
```

The runtime and every source keep these rules:

1. The runtime calls `changed()` only from a listener of the same read's `subscribe`, outside any render. `changed()` must not write.
2. A `changed()` that throws counts as a change.
3. A write that arrives while a render runs renders again, whatever `changed()` would say.
4. Subscriptions are renewed when a render is committed: the old ones end, then those of the committed render start.
5. A render that throws commits nothing: its reads are dropped and the subscriptions of the last good render stay.
6. A source that commits values on its own schedule tells its listeners when it commits, and its reads' `changed()` returns true then. That is the only way a source asks for a render.

`beginReads()` and `endReads()` open and close a collection, and `untracked(run)` runs a function with none open; the runtime uses them around a render, and a source does not need them.

The collection lives in a slot on the global object, `globalThis.__WEAR_STATE__`, which `stateSlot()` returns and makes on first use: `{ v: 1, r, s, o }`, where `r` is the open collection (a `Map` from key to read, or `undefined`), `s` the named sources and `o` the observers of their changes. Every app bundles the code that reads the slot, so its keys are one letter; the type `WearStateSlot` of `@wearjs/core` names them. Because the collection lives there, two copies of a source package in one bundle still share it. wearx writes to the slot directly and imports nothing. A named source that the [developer tools](developer-tools.md) should show and patch is entered in `s` under its name, as an object with `getState()` and `setState(partial)`, and tells each function in `o` of every change with `{ name, state, changedKeys }`; wearx does this for every named store.

## When to use which

| State                                      | Where                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------ |
| Only the app's screens read it             | `state` and `set` in `defineApp`                                               |
| Several screens or non-screen code read it | A wearx store                                                                  |
| Must survive a restart                     | Either, saved with `@wearjs/plugin-storage` ([Storage](../plugins/storage.md)) |
