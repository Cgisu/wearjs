# What the watch engines support

A wear.js app does not run in a browser or in Node.js. The watchOS shell runs the bundled script in QuickJS, and the Wear OS shell runs it in Rhino 1.7.15.1, interpreted. The script talks to the watch through globals that each shell defines before the app starts, and through the plugin bridge ([Plugins](plugins.md)). Neither engine has a DOM, `window`, `localStorage`, or a web view.

## The bundle pipeline

`wear sync` turns the app into one script per platform in three stages.

1. **Bundle.** esbuild bundles `<appDir>/app.js` (or `<appDir>/app.ts`, whose types it removes without checking them) and everything it imports, including `@wearjs/ui`, into one script (an IIFE) with the target set to ES2017. It resolves a package's ES module build where the package offers one (the `module` export condition, or the `module` field before `main`), which the wear.js packages do, so code the app does not use is left out. It defines `__WEAR_DEV__` as `false`, so the code that only development builds take is removed, the developer-tools hook among it.
2. **Lower to ES5.** The TypeScript compiler (version 5 or 6) rewrites the script to ES5, with `downlevelIteration` on so that `for...of`, spread, and array destructuring go through the iterator protocol and work on a `Set`, a `Map`, or a generator. Rhino 1.7.15 does not parse classes, default parameters, spread, or async functions (default parameters fail even at the ES6 language level the shell sets), so one ES5 script goes to both shells; QuickJS runs it identically.
3. **Minify.** Release bundles are minified, because the engines parse the script on every launch. `--dev` bundles stay readable, with `__WEAR_DEV__` set to `true`.

The result is copied to `platforms/watchos/app/app.js` and `platforms/wearos/app/src/main/assets/app/app.js`. `wear sync --check` runs the same stages and writes nothing: it prints the errors and the warnings that esbuild reports, with their file, line, and column (`--json` for editors). A warning, such as a BigInt literal that the ES2017 target cannot express, does not stop `wear sync`, which does not print it. `wear dev` does not use this pipeline: it bundles for the browser, with `__WEAR_DEV__` on, and does not lower the script.

## Syntax

Write modern JavaScript. Arrow functions, classes, default and destructured parameters, spread, optional chaining (`?.`), nullish coalescing (`??`), template literals, `async` and `await`, and generators are rewritten by stage 1 or 2, so they work on both engines. The starter app uses `??` (`params.workout ?? '-'`), and the tutorial app uses array spread and an `async` function.

The pipeline rewrites syntax only. It adds no library functions, so what the engines provide at run time is what the script can call.

## Run-time APIs

- **No `Proxy` on Wear OS.** Rhino 1.7.15 has no `Proxy`. wearx, the plugin registry, and the UI runtime avoid it, and libraries that need it (reactive state built on `Proxy`, for example) cannot run there. QuickJS has `Proxy`, so code that uses it works on watchOS and fails on Wear OS.
- **Present on both:** `Promise`, `Map`, `Set`, `Symbol` and `Symbol.iterator` (the ES5 lowering relies on the last), and `JSON`.
- **Not established here.** The repository does not list the rest of the standard library for each engine. A library function that a package depends on should be checked on a simulator and an emulator before it is relied on. Code that uses a missing function fails when it runs, not when `wear sync` builds.
- **No Java or Swift classes.** The Wear OS script scope is Rhino's safe standard scope, and a class shutter hides every Java class from scripts, including the Java exception behind a caught error. Scripts cannot reach host-language APIs. Native functionality goes through plugins.

## Globals the shells define

`bootstrap.js` runs before the app in both shells and defines these on the global object.

| Global                                                         | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `console.log`, `console.info`, `console.warn`, `console.error` | Native log output in debug builds (standard output on watchOS, logcat on Wear OS); release builds drop it. Objects are printed with `JSON.stringify`, errors with their name, message, and stack; `warn` and `error` are prefixed with `warn:` and `error:`. `console.debug` and other methods are not defined by the shells.                                                                                                     |
| `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`   | Native timers. An error thrown by a callback is logged with `console.error` as `timer error: <message>` and does not stop the app.                                                                                                                                                                                                                                                                                                |
| `fetch(url, options)`                                          | Native HTTP. Options read: `method`, `headers`, and a string `body`. Header values are sent as text, as a browser sends them (`String(value)`); a `null` or `undefined` value is left out. The response has `ok`, `status`, `text()`, and `json()`. There is no streaming, no `Headers`, and no `Request`. A response body over 8 MB rejects the promise, and so does a URL the platform cannot parse (`invalid URL` on watchOS). |
| `WEAR_PLATFORM`, and the platform's bridge object              | `watchos` or `wearos`, and `WearWatchosBridge` or `WearAndroidBridge`, which `@wearjs/core` uses to detect the platform and to post bridge messages.                                                                                                                                                                                                                                                                              |
| `__wearBridgeVersion`                                          | `1`: the bridge protocol the shell speaks. A rejected call is answered with an error code as well as a message ([Plugins](plugins.md#writing-a-native-plugin)).                                                                                                                                                                                                                                                                   |

In development builds the runtime hook wraps the `console` methods that exist, so their output also reaches the inspector. Release builds leave `console` untouched. `fetch` follows the [network policy](configuration.md#network-policy).

```js
// run
import { defineApp, WScreen, WText } from '@wearjs/ui'

const ok = Array.from(new Set([1, 1, 2])).length === 2
const sum = [
  ...new Map([
    ['a', 1],
    ['b', 2],
  ]).values(),
].reduce((total, n) => total + n, 0)

defineApp({
  state: { label: `Set ok: ${ok}, sum: ${sum}` },
  screens: { home: ({ state }) => WScreen({ title: 'Syntax', body: [WText(state.label)] }) },
}).start()
// expect: Syntax
```

## Execution limits

- **Time.** An evaluation that runs longer than 10 seconds is aborted and the runtime stays usable. The error is `script exceeded the 10 second execution limit`. The limit is per evaluation, not per app lifetime: the script's startup is one, and each call the shell makes into the script after that is another.
- **Memory.** The watchOS engine heap is capped at 64 MB. An evaluation that runs out of memory reports `script failed: out of memory or uncatchable error`.
- **Recursion.** Too deep a recursion, in the script or in `JSON.parse` and `JSON.stringify` of deeply nested values, fails as an error the script can catch, and the runtime stays usable. On watchOS QuickJS reports `InternalError: stack overflow`; it runs on a thread with a 4 MiB stack and stops at 3 MiB. On Wear OS a script may nest 10,000 calls (`Exceeded maximum stack depth`), and recursion that runs out of the thread's stack inside the engine fails with `script exceeded the stack: recursion or nesting is too deep`.
- **Response size.** `fetch` reads at most 8 MB of a response body; a larger body rejects the promise with `response body exceeds the 8 MB fetch limit`.
- **Logs.** A failed evaluation is logged with its message in debug builds only; a release build logs that it failed and in which file, and no `console` output.
- **Threads.** Scripts run on one thread on both platforms, so callbacks never run in parallel. A long synchronous loop delays every timer and every tap.
- **Network.** Requests are subject to the network policy. A request fails after 30 seconds without an answer or data on both platforms (on Wear OS, 30 second connect and read timeouts), and follows at most five redirects.
- **Code.** The watchOS shell executes only the JavaScript bundled with the app. There is no path for downloading code.

The shells' and the CLI's code is the source for these limits; the vendor documentation for the platforms is at [developer.apple.com/documentation/watchos-apps](https://developer.apple.com/documentation/watchos-apps) and [developer.android.com/training/wearables](https://developer.android.com/training/wearables/get-started/creating).
