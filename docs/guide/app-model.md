# The app model

An app is a state object and a set of screens. Each screen is a function of the current state that returns a description of what to draw; the runtime turns that description into a JSON render tree and hands it to the shell, which draws it with native widgets. Handlers (taps, list selections, toggles) stay in JavaScript: the tree carries an id for each handler, and the shell sends the id back when the user acts.

## defineApp

```js
// run
import { defineApp, WScreen, WMetric, WButton } from '@wearjs/ui'

const app = defineApp({
  state: { count: 0 },
  screens: {
    home: ({ state, set }) =>
      WScreen({
        title: 'Counter',
        body: [
          WMetric({ label: 'Taps', value: state.count }),
          WButton({ label: 'Add', role: 'primary', onTap: () => set({ count: state.count + 1 }) }),
        ],
      }),
  },
})

app.start()
// expect: Counter
```

`defineApp({ state, screens })` returns the app. `screens` must contain `home`, the root screen. A screen function receives a context and returns a screen node:

| Member     | Meaning                                                                                                   |
| ---------- | --------------------------------------------------------------------------------------------------------- |
| `state`    | The current app state, read-only.                                                                         |
| `params`   | The parameters the `navigate` call that pushed this screen passed; `{}` at the root and when none passed. |
| `set`      | Merges a partial object into the state and renders again.                                                 |
| `navigate` | Pushes a screen, optionally with parameters.                                                              |
| `back`     | Pops the stack; does nothing at the root.                                                                 |

The app object has `start(host?)`, `stop()`, `navigate(id, params?)`, `back()`, `setState(partial)` (the same store as `set`, reachable from outside a screen, for example from a timer or a sensor stream), and `currentScreen()`.

`start()` renders the home screen. The payload goes to a UI host chosen in this order: the argument to `start`; on a watch, the native bridge; a host that a page provided as `globalThis.__WEAR_HOST__` (`wear dev` does this); otherwise the console host, which prints each payload as JSON. A watch never reads the global.

## Navigation and parameters

`navigate(id, params)` pushes a screen. Parameters live on the stack frame, so going back to a screen restores the parameters it was entered with. Navigating to an id that is not in `screens` throws `Unknown screen "<id>"`.

```js
// run
import { defineApp, WScreen, WList, WText, WButton } from '@wearjs/ui'

const app = defineApp({
  state: {},
  screens: {
    home: ({ navigate }) =>
      WScreen({
        title: 'Pick',
        body: [
          WList({
            items: [
              { id: 'run', label: 'Run' },
              { id: 'swim', label: 'Swim' },
            ],
            onSelect: id => navigate('detail', { workout: id }),
          }),
        ],
      }),
    detail: ({ params, back }) =>
      WScreen({
        title: 'Detail',
        body: [
          WText(`Selected ${params.workout}`),
          WButton({ label: 'Back', onTap: () => back() }),
        ],
      }),
  },
})

app.start()
// expect: Pick
```

The shells mirror the stack natively. Each payload carries `depth`, the number of screens below the current one; the system back button and the edge swipe on watchOS, and system back and swipe-to-dismiss on Wear OS, send the reserved action `__back`, which pops the stack. Covered screens keep their scroll position.

## Typed routes

A TypeScript project can give `defineApp` a second type argument that maps each screen id to its parameters (`undefined` for a screen without parameters). `navigate` is then checked at compile time: an unknown id, missing parameters, a wrong parameter type, and parameters passed to a screen without any are errors, and each screen reads its own parameters fully typed from `ctx.params`. Without the second argument, ids and parameters are untyped.

```ts
interface Routes {
  home: undefined
  detail: { workout: string }
}

const app = defineApp<{ count: number }, Routes>({
  state: { count: 0 },
  screens: {
    home: ({ navigate }) =>
      WScreen({
        body: [WButton({ label: 'Open', onTap: () => navigate('detail', { workout: 'run' }) })],
      }),
    detail: ({ params }) => WScreen({ title: params.workout, body: [] }),
  },
})
```

The CLI reads the entry from `<appDir>/app.js` only; [ROADMAP.md](../../ROADMAP.md) lists a TypeScript entry as planned work.

## Lifecycle hooks and guards

A screen can be an object instead of a function: `render` draws it, and three optional hooks run around it.

| Hook            | Runs                                                                                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `canEnter(ctx)` | Before a screen is pushed by `navigate`, with the target's parameters in the context. Returns `true` or nothing to allow, `false` to block, or `{ redirect, params }`. |
| `onEnter(ctx)`  | After the screen is pushed and drawn, and once for `home` after the first render at `start()`.                                                                         |
| `onLeave(ctx)`  | When `back` pops the screen, before it is removed.                                                                                                                     |

Returning to a screen that another screen covered does not run `onEnter` again. A `set` inside `onEnter` renders again, which is how a screen loads its data after it appears. A redirect runs the target's own guard; guards that redirect to each other fail after 10 redirects with `Guard redirect loop: more than 10 redirects (a -> b -> ...)`. Guards run on `navigate`, not for `home` at start.

```js
// run
import { defineApp, WScreen, WText } from '@wearjs/ui'

const app = defineApp({
  state: { signedIn: false, note: 'loading' },
  screens: {
    home: {
      render: ({ state }) => WScreen({ title: 'Home', body: [WText(state.note)] }),
      onEnter: ({ set }) => set({ note: 'loaded' }),
    },
    account: {
      canEnter: ({ state }) => (state.signedIn ? true : { redirect: 'home' }),
      render: () => WScreen({ title: 'Account', body: [] }),
    },
  },
})

app.start()
// expect: Home
```

## What a render is

A render calls the current screen's function with a fresh context, serializes the returned tree, and sends it to the host with a new `renderId`. It happens

- once at `start()`;
- after each `set` or `setState`;
- after `navigate` pushes a screen and after `back` pops one;
- when `defineTheme` changes the theme;
- when a wearx store that the last render read changes (see [State with wearx](state.md)).

Every write renders on its own, with one exception. While the runtime dispatches an action from the shell, renders are deferred and one render is sent when the handler returns. A handler that calls `set`, writes a store, and calls `back` therefore produces a single render. This holds for the synchronous part of the handler: writes after an `await`, a `set` inside `home`'s `onEnter` at `start()`, and writes from timers or streams each render separately.

If a screen function throws, the screen that is already on the watch stays, and the error is reported as `[wear] render of screen "<id>": <Name>: <message>` with its stack. A handler that throws is reported as `[wear] handler on screen "<id>": ...`.

## Actions and stale taps

Each render has its own table of handlers, and the shell sends the `renderId` of the tree the user tapped with every action. The runtime keeps the tables of the last four renders. An action is dropped, and not run, when:

- its render is older than those four, or its `renderId` is unknown; or
- its screen is no longer on top of the stack.

The second rule is what stops the second tap of a double tap from repeating a navigation. An action from a shell that sends no `renderId` runs against the latest render. An action whose handler id is not in the table does nothing.

## Next

[Building screens](screens.md) covers the nodes, the `W*` components, `defineGlance`, and themes.
