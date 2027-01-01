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

| Member     | Meaning                                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `state`    | The app state when the context was made, read-only.                                                                           |
| `getState` | Returns the current app state; after an `await` in a handler it includes the `set` calls made since.                          |
| `params`   | The parameters the `navigate` call that pushed this screen passed; `{}` at the root and when none passed.                     |
| `set`      | Merges a partial object, or what a function of the current state returns (`set(state => ({ n: state.n + 1 }))`), and renders. |
| `navigate` | Pushes a screen, optionally with parameters.                                                                                  |
| `back`     | Pops the stack; does nothing at the root.                                                                                     |

The app object has `start(host?)`, `stop()`, `navigate(id, params?)` (typed against the routes like the context's `navigate`), `open(request)` ([Opening the app at a screen](#opening-the-app-at-a-screen)), `back()`, `setState(update)` (the same store as `set`, reachable from outside a screen, for example from a timer or a sensor stream; it takes a partial object or a function too), `getState()`, and `currentScreen()`.

```js
// run
import { defineApp, WScreen, WButton } from '@wearjs/ui'

const app = defineApp({
  state: { laps: 0 },
  screens: {
    home: ({ state, set, getState }) =>
      WScreen({
        title: `Laps ${state.laps}`,
        body: [
          WButton({
            label: 'Two laps',
            onTap: async () => {
              set(current => ({ laps: current.laps + 1 }))
              await Promise.resolve()
              set(current => ({ laps: current.laps + 1 }))
              console.log(getState().laps)
            },
          }),
        ],
      }),
  },
})
app.start()
app.setState(current => ({ laps: current.laps + 10 }))
console.log(app.getState().laps)
// expect: Laps 10
```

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

The shells mirror the stack. Each payload carries `depth`, the number of screens below the current one; the system back button and the edge swipe on watchOS, and system back and swipe-to-dismiss on Wear OS, send the reserved action `__back`, which pops the stack. Covered screens keep their scroll position.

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

The entry can be `<appDir>/app.ts`: `wear dev` and `wear sync` remove the types without checking them, and `tsc --noEmit` checks them ([Getting started](getting-started.md#a-typescript-app)). `wear init --typescript` and `npm create wear` write a starter that uses this map.

## Lifecycle hooks and guards

A screen can be an object instead of a function: `render` draws it, and three optional hooks run around it.

| Hook            | Runs                                                                                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `canEnter(ctx)` | Before a screen is pushed by `navigate`, with the target's parameters in the context. Returns `true` or nothing to allow, `false` to block, or `{ redirect, params }`. |
| `onEnter(ctx)`  | After the screen is pushed, before the push is drawn, and once for `home` after the first render at `start()`.                                                         |
| `onLeave(ctx)`  | When `back` pops the screen, before it is removed.                                                                                                                     |

Returning to a screen that another screen covered does not run `onEnter` again. What `onEnter` sets before it returns is drawn with the push, and what it sets later, after an `await`, renders again: that is how a screen loads its data after it appears. A redirect runs the target's own guard; guards that redirect to each other fail after 10 redirects with `Guard redirect loop: more than 10 redirects (a -> b -> ...)`. Guards run on `navigate` and when a saved stack is restored, not for `home` at start.

`onEnter` and `onLeave` may be `async`. A hook that throws, or whose promise rejects, is reported as `[wear] onEnter of screen "<id>": ...` (or `onLeave`), and the navigation goes on: `back` removes the screen even when its `onLeave` throws. A guard decides synchronously; a guard that throws or returns a promise is reported as `[wear] canEnter of screen "<id>": ...` and blocks the navigation.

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

## App hooks and restoring the app

Two app-level hooks follow the app as it leaves and returns to the front. `onPause` runs when the app stops being in front and interactive: the wrist goes down or the user leaves the app. `onResume` runs when it is in front and interactive again. Neither runs for `start()`, and `onResume` runs only after an `onPause`.

| Option     | Meaning                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| `onPause`  | Receives `{ state, phase, set, getState, navigate, back }`; `phase` is `inactive` or `background`.           |
| `onResume` | Receives the same context; `phase` is `active`.                                                              |
| `restore`  | `true`, or `{ maxAgeSeconds }`: return to the screen the user left after the system ended the app's process. |

The shell reports one of three phases: `active` (in front and interactive), `inactive` (visible, not interactive) and `background` (not visible). watchOS reads them from the scene phase, Wear OS from the Activity lifecycle: resumed is `active`, started but not resumed is `inactive`, stopped is `background`. A move between `inactive` and `background` runs no hook. A hook that throws is reported like a handler error and does not stop the app. On a host that reports no phases, such as the console host and tests, the hooks never run; the dev page reports a hidden browser tab as `inactive` and a visible one as `active`, so switching tabs tries them.

```js
// run
import { defineApp, WScreen, WText } from '@wearjs/ui'

const app = defineApp({
  state: { pausedAt: 0, label: 'ready' },
  onPause: ({ set }) => set({ pausedAt: Date.now() }),
  onResume: ({ state, set }) => set({ label: state.pausedAt ? 'welcome back' : 'ready' }),
  screens: {
    home: ({ state }) => WScreen({ title: 'Hooks', body: [WText(state.label)] }),
  },
})

app.start()
// expect: Hooks
```

### The dimmed screen

With the always-on display, lowering the wrist dims the screen and the app stays in front. From Wear OS 5 on, it stays there for a time that the user can set in the system settings, then the system returns to the watch face ([Android's documentation](https://developer.android.com/training/wearables/always-on)). An app with an ongoing activity or, from Wear OS 7 on, a Live Update stays longer. A running workout of the [health plugin](../plugins/health.md) and a running session of the [sessions plugin](../plugins/sessions.md) have an ongoing activity when the app may show notifications. The shell draws the app's latest render each time the system updates the dimmed screen. On watchOS, during a workout or audio session, the system updates it about once a second; otherwise about once a minute. Two hooks follow the dimmed screen:

| Option   | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onDim`  | Runs when the screen dims, before `onPause`; when the phase change reaches the shell before the display change, it runs after `onPause`, and the snapshot `onPause` saved holds the state from before the dimming. Receives the context and `{ updates, burnIn, lowBit }`: `updates` is `minute` or `second`, and `burnIn` and `lowBit` describe the Wear OS screen (both are `false` on watchOS). While dimmed, it runs again when these change, for example when a workout session starts. A render made here is the one the dimmed screen shows. |
| `onWake` | Runs when the screen is on again, before `onResume`. After a relaunch that restored a snapshot saved while dimmed, it runs once the screen is on, so the state that `onDim` set can be undone.                                                                                                                                                                                                                                                                                                                                                      |

While dimmed, the app's phase is the one the platform reports:

- On Wear OS, it is `inactive`.
- On watchOS, it is `inactive`, or `background` for an app with a workout or an audio session.

`onPause` runs as it does for any move out of `active`, and `onDim` runs in every case. Timers keep running, so stop the ones that tick faster than the dimmed screen is drawn:

```js
// run
import { defineApp, WScreen, WMetric } from '@wearjs/ui'

let ticker
const startTicker = () => {
  if (ticker === undefined) ticker = setInterval(() => app.setState({ now: Date.now() }), 1000)
}

const app = defineApp({
  state: { startedAt: Date.now(), now: Date.now() },
  onDim: (_ctx, details) => {
    if (details.updates === 'minute') {
      clearInterval(ticker)
      ticker = undefined
    }
  },
  onWake: ({ set }) => {
    set({ now: Date.now() })
    startTicker()
  },
  screens: {
    home: ({ state }) => {
      const seconds = Math.round((state.now - state.startedAt) / 1000)
      return WScreen({
        title: 'Timer',
        body: [WMetric({ label: 'Elapsed', value: seconds, unit: 's', dimmed: 'placeholder' })],
      })
    },
  },
})

app.start()
startTicker()
// expect: Timer
```

The `dimmed` hint on a node says how the renderers draw it while dimmed: the elapsed seconds above read `--` until the screen is on (see [The dimmed screen](screens.md#the-dimmed-screen)). The always-on display is on by default for watchOS and off for Wear OS; `display.alwaysOn` in [Configuration](configuration.md#keys) changes that. Wear OS 6 keeps an app that targets API 36 or higher, the default `wearos.targetSdkVersion`, visible while the screen is dimmed, until the system returns to the watch face, whether it asks for the always-on display or not ([Android: always-on apps](https://developer.android.com/training/wearables/always-on)); on such a watch the shell dims the screen, holds renders and runs `onDim` and `onWake` as with the always-on display on. Otherwise, without the always-on display, the screen turns off and the app gets `onPause`. The dev page's Dim button and `t.dim()` in a [scenario](testing.md#the-step-object) dim the screen without a watch.

### Restoring after a relaunch

A watch ends the process of an app that is not in front whenever it needs the memory. With `restore` on, the app comes back on the screen the user left when they return within the window, 600 seconds by default:

```js
// run
import { defineApp, WScreen, WText, WButton } from '@wearjs/ui'

const app = defineApp({
  state: { sets: 0 },
  restore: { maxAgeSeconds: 900 },
  screens: {
    home: ({ state, navigate }) =>
      WScreen({
        title: 'Session',
        body: [
          WText(`${state.sets} sets`),
          WButton({ label: 'Log a set', onTap: () => navigate('log', { exercise: 'squat' }) }),
        ],
      }),
    log: {
      render: ({ params, state }) =>
        WScreen({ title: `Log ${params.exercise}`, body: [WText(`${state.sets}`)] }),
      onEnter: ({ state, set }) => set({ sets: state.sets + 1 }),
    },
  },
})

app.start()
// expect: Session
```

What happens:

- When the app leaves the front, the runtime runs `onPause` and then saves a snapshot: the app state, the navigation stack and each frame's parameters, with the window. The shell keeps it in one file that backups and transfers to another device do not include, and writes it in one step. The file also holds the time and the app's version and build.
- At the next launch, before the app script runs, the shell reads the file and deletes it, so a snapshot that makes the app fail does not do so twice. It hands the snapshot to the app when it is younger than its window and the version and build match.
- `start()` uses it when every screen on the saved stack exists in `screens`; otherwise the whole snapshot is dropped and the app starts at `home`. The state is the initial state with the saved value for each key the initial state has; keys that the app no longer declares are dropped. The first render is the restored screen, and going back leads to the screens below it.
- `onEnter` runs again for each restored screen, from the bottom of the stack to the top, with that screen's parameters, because whatever an earlier `onEnter` started did not survive the process. Before that, the `canEnter` guard of each restored screen above `home` runs again, from the bottom up, with the restored state and that screen's parameters, since what a guard reads may not be in the snapshot (a wearx store, for example). The stack ends below the first screen whose guard blocks, redirects or throws; the state is kept.
- The snapshot is removed when the app is in front again, when the app starts without `restore`, and on Wear OS when the user leaves the app for good (back from the root screen). A reload after a source edit uses the snapshot, in the browser preview ([A reload that keeps the app's place](developer-tools.md#a-reload-that-keeps-the-apps-place)) and in the `wear dev` script reload on a device ([Reload without a rebuild](device-sessions.md#reload-without-a-rebuild)).

Each screen on the restored stack comes back scrolled to where the user left it. The shell, not the script, knows the scroll position, so it keeps one position per navigation level in the same file as the snapshot, beside it, and the position follows the same rules: the window, the version and the build, and use once. A position names a row of the screen's list: the row at the top on watchOS, and the item nearest the centre with its offset on Wear OS. After the first draw of the restored top screen the list is scrolled there once; the screens below it are scrolled when the user goes back to them. Later renders of a screen do not scroll it again. A screen that is covered by another while the app runs keeps its position as before.

The limits: a row is identified by its place in the list, not by its content. When the list has changed since the app was saved, the row at that place is shown, which may be another one; when the list now has fewer rows than the saved place, the screen starts at the top. A position that cannot be read is ignored and the snapshot is still used. On watchOS the position is the row nearest the top of the list, taken from the rows' geometry; when the list has not reported that, the lowest row that has appeared is used instead, which can be a row or two above it.

What is not restored: timers, requests in flight, subscriptions and wearx stores. Make `onEnter` start again what a screen needs.

The state must be JSON-serializable and its snapshot at most 256 kB. When serializing throws or the snapshot is larger, the runtime reports one error, `[wear] saving the app snapshot: ...`, and saves nothing; the app starts normally at the next launch. Do not keep secrets in app state: the file is private to the app but is not encrypted. Use the SecureStorage plugin for those. The browser preview keeps the snapshot in the page across a reload after a source edit, and not across the toolbar's Reload or a reload by the browser.

## Opening the app at a screen

An open request asks the app to show a screen: a tap on a notification or on a surface (a complication, a widget, a tile) that should land on the run it names. The shell holds the newest request that native code hands it. A request it holds when the app is about to run is offered before the app script runs; one that comes while the app runs is handed over at once. `app.open`, the [testing kit](testing.md#the-step-object) and the developer tools' `navigate` command with an `open` field make requests through the same path.

A screen is closed to requests unless it declares `open`: `true` for a route without parameters, or a function that turns the request's raw parameters into the route's parameters and returns `undefined` to refuse them. The raw parameters come from outside the app, so the function checks every value it takes.

```js
// run
import { defineApp, WScreen, WText } from '@wearjs/ui'

const app = defineApp({
  state: { signedIn: true },
  screens: {
    home: () => WScreen({ title: 'Runs', body: [] }),
    run: {
      render: ({ params }) => WScreen({ title: `Track ${params.id}`, body: [WText('Pace')] }),
      open: raw =>
        typeof raw.id === 'string' && /^[a-z0-9]{1,16}$/.test(raw.id) ? { id: raw.id } : undefined,
      canEnter: ({ getState }) => getState().signedIn,
    },
    summary: { render: () => WScreen({ title: 'Summary', body: [] }), open: true },
  },
  onOpen(request) {
    // A request without a route: the app chooses the place from its details.
    const run = request.detail.run
    if (request.route === undefined && typeof run === 'string') {
      return { route: 'run', params: { id: run } }
    }
  },
})

app.start()
console.log(app.open({ route: 'run', params: { id: 'r7' } }))
// expect: Track r7
```

A request carries `source` (`notification`, `surface`, `url`, `session`, `plugin`, `devtools`, `test` or `script`), `route` when it names a screen, `params`, `detail` (what the source tells about it, as JSON data), and `launch`, `true` when the request opened the app. It goes through these steps, in order:

1. Its form: a known `source`, and `params` and `detail` JSON objects of at most 4096 and 8192 bytes.
2. Its route, when it has one: a screen of `screens`.
3. The screen's `open`, which must accept the parameters. A function that throws refuses them.
4. `onOpen(request, ctx)`, when the app has it. `ctx` holds `state`, `getState` and `set`. Returning nothing or `true` opens the request's route; a request without a route then changes nothing. `false` ignores the request, and `{ route, params }` opens that place instead, as app code: it does not go through that screen's `open`. A hook that throws is reported and ignores the request.
5. The guard of the target, with the request's parameters. A redirect is followed as `navigate` follows it.

A request that fails one of the first three steps is dropped: it changes nothing, as if it never came, and the runtime prints one warning line. A notification posted by an older version of the app may name a screen that no longer exists, so this is not reported as an error.

```text message
[wear] open request dropped: <reason> (<source>, <route>)
```

A development build prints the reason, the source and the route, each name as it is when it is a plain name and `?` otherwise. A release build prints the number of the reason only:

```text message
[wear] open request dropped: reason <n>
```

| Number | Reason                                                     |
| ------ | ---------------------------------------------------------- |
| 1      | not JSON                                                   |
| 2      | not a request object                                       |
| 3      | version is not 1                                           |
| 4      | unknown source                                             |
| 5–7    | `params` is not an object, is not JSON, is over 4096 bytes |
| 8–10   | `detail` is not an object, is not JSON, is over 8192 bytes |
| 11     | unknown route                                              |
| 12     | the screen does not declare open                           |
| 13     | the screen refused the params                              |

What a request does depends on when it comes:

- A request that opens the app, taken before the first user action and before the first phase other than `active` after the first `active`, wins over a restored stack: the stack becomes `home` and the target, the restored screens are not entered, and the restored state and the dimmed flag stay. When the shell offers the request before the app script runs, the first render is the target; when it hands the request over later, the restored screens are left from the top first. When the guard refuses, the app shows `home` alone. A request that is dropped or ignored leaves the restore as it is.
- A request while the app runs pushes the target. When the screen on top is already the target with equal parameters, nothing changes; with other parameters the top screen is replaced, so a second tap on the same notification does not stack the screen twice.

On Wear OS, a link of one of the app's own schemes, `<scheme>://open/<route>?<key>=<value>…`, makes a request with the source `url` when `links.schemes` lists the scheme ([Links](configuration.md#links)). The query values arrive as strings, so `open` converts them, and `detail.url` holds the whole link. The watchOS shell does not read links.

No screen is placed between `home` and the target. `app.open({ route, params?, detail? })` makes a request with the source `script` while the app runs, for a place that a message from the phone or a plugin event names, and returns what became of it: `opened`, `replaced`, `unchanged`, `ignored`, `refused` or `dropped`. In a development build each request also sends a `navigation` event to the developer tools with that outcome.

## What a render is

A render calls the current screen's function with a fresh context, serializes the returned tree, and sends it to the host with a new `renderId`. The runtime renders

- once at `start()`, before `start` returns;
- after `set` or `setState`;
- after `navigate` pushes a screen and after `back` pops one;
- when `defineTheme` changes the theme;
- when a write to a wearx store changes a value that the last render read from it (see [State with wearx](state.md#reading)).

Changes made together are drawn by one render:

- While the runtime dispatches an action from the shell, the render waits for the handler to return. A handler that calls `set`, writes a store, and calls `back` produces a single render. This holds for the synchronous part of the handler.
- Any other change renders in a promise job, after the code that made it returns: writes after an `await`, writes from timers, sensor streams and `fetch` callbacks, `onEnter`, and the app's own `navigate` and `back`. On a watch, that is when the call the shell made into the script (an event, a timer, a plugin's answer) returns. Ten samples that one callback writes send one payload; samples that arrive in separate callbacks send one each.

A render whose payload would be the same as the last one sent is not sent, because the shell already shows it. That payload keeps its `renderId`, and the handlers of the new render take its place under that id, so a tap on the unchanged screen runs the current handler.

A screen function only reads. If it sets state, writes a store or navigates while it runs, the tree it returns is already outdated: the runtime drops it and calls the function again, which sees the change, and sends only that tree. A screen that redirects to a login screen from its render function therefore sends the login screen alone. When 10 calls in a row each change something again, the runtime sends the last tree and reports `[wear] render of screen "<id>": Error: a render was requested while rendering, 10 times in a row; ...`. Load data in `onEnter` or in a handler instead.

How often a screen function runs is not something an app can depend on. A render may follow any `set`, `setState` or store write, and the runtime leaves one out when it can tell that nothing the screen read has changed ([State with wearx](state.md#reading)). Neither behaviour is guaranteed. A screen function that counts its calls, starts a request or writes a log entry on each call depends on a number that the runtime does not fix. Work that has to happen once belongs in `onEnter`, in a handler or in a `whenever` callback.

The tree that a screen function returns stays as it is. Do not change a node, a `body` array or a list's `items` after the function has returned them, neither later in the app nor in the next call of the function. The runtime reads the tree when the function returns, and whether a change made afterwards is ever drawn is not defined. Build the tree from the state on each call. A node that is made once and placed in several trees is allowed, as long as nothing changes it.

If a screen function throws, or returns a tree that cannot be sent (two buttons with `primaryAction`, for example), the screen that is already on the watch stays, and the error is reported as `[wear] render of screen "<id>": <Name>: <message>` with its stack. This holds for the first render too: `start()` does not throw, and `home`'s `onEnter` still runs. A handler that throws, or an async handler whose promise rejects, is reported as `[wear] handler on screen "<id>": ...`. When the shell rejects a render, the runtime reports `[wear] drawing render <renderId>: ...`.

## Actions and stale taps

Each render that is sent has its own table of handlers, and the shell sends the `renderId` of the tree the user tapped with every action. The runtime keeps the tables of the last four renders it sent. A render that sends nothing does not count, so updates that change nothing on screen, such as a stream of samples the screen does not show, do not age out the tree the user sees. An action is dropped, and not run, when:

- its render is older than those four, or its `renderId` is missing or unknown; or
- its screen is no longer on top of the stack.

The second rule is what stops the second tap of a double tap from repeating a navigation. An action whose handler id is not in the table does nothing.

## Next

[Building screens](screens.md) covers the nodes, the `W*` components, `defineGlance`, and themes.
