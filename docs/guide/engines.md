# What the watch engines support

A wear.js app does not run in a browser or in Node.js. Each shell runs the bundled script in QuickJS. The script talks to the watch through globals that the shell defines before the app starts, and through the plugin bridge ([Plugins](plugins.md)). The engine has no DOM, `window`, `localStorage`, or web view.

## The Wear OS engine

The Wear OS shell runs the QuickJS of the watchOS shell, with the same C code between the engine and the shell. There, the engine is a native library, `libwearjs.so`, that the CLI ships for `arm64-v8a`, `armeabi-v7a` and `x86_64`, and `wear sync` writes into `platforms/wearos/app/src/main/jniLibs`. Building the app compiles no native code and needs neither the Android NDK nor CMake, and `wear doctor` asks for neither.

The library comes from the vendored QuickJS, the shim of the watchOS shell and the JNI layer, built by `packages/cli/scripts/build-wearos-engine.mjs` of the wear.js repository with the Android NDK 30.0.16248370, API level 30, fixed flags and no build paths in the binary. Rebuilding with the same NDK on the same host gives the same bytes, and a CI job rebuilds the libraries and compares their checksums with `provenance.json`. `assets/wearos-engine/provenance.json` in the CLI records, for each ABI, the SHA-256 checksum, the NDK version and the flags, with the version of the script, the QuickJS release and the checksum of its upstream archive, and one hash over the source files; `wear build` and `wear run` stop when a library of the project is not the recorded one, and `wear sync` writes it again. The libraries are linked with 16 KB page alignment and packaged uncompressed, as [Google Play requires for apps that target Android 15 or later](https://developer.android.com/guide/practices/page-sizes). One library serves every variant: it contains the reading of the engine's memory that the measure variant takes, and no other variant calls it.

The engine is not a setting. A `wear.config.json` of an earlier version that chooses another one is refused ([Troubleshooting](troubleshooting.md#the-configuration-names-an-engine)).

## The bundle pipeline

`wear sync` turns the app into one script per platform in two stages.

1. **Bundle.** esbuild bundles `<appDir>/app.js` (or `<appDir>/app.ts`, whose types it removes without checking them) and everything it imports, including `@wearjs/ui`, into one script (an IIFE) with the target set to ES2017. It resolves a package's ES module build where the package offers one (the `module` export condition, or the `module` field before `main`), which the wear.js packages do, so code the app does not use is left out. It defines `__WEAR_DEV__` as `false`, so the code that only development builds take is removed, the developer-tools hook and the plugins' development fallbacks among it.
2. **Minify.** Release bundles are minified, because the engines parse the script on every launch. `--dev` bundles stay readable, with `__WEAR_DEV__` set to `true`.

The result is copied to `platforms/watchos/app/app.js` and `platforms/wearos/app/src/main/assets/app/app.js`: each shell loads the same script. Before it is copied, the script is checked against what the engines of the added platforms lack ([Checked at build time](#checked-at-build-time)). `wear sync --check` runs the same stages and writes nothing: it prints the errors and the warnings that esbuild and that check report, with their file, line, and column where they are known (`--json` for editors). An esbuild warning, such as a BigInt literal that the ES2017 target cannot express, does not stop `wear sync`, which does not print it. The browser page of `wear dev` does not use this pipeline: it bundles for the browser, with `__WEAR_DEV__` on. The script that `wear dev` hands to a device is the one that `wear sync --dev` writes.

## Syntax

Write modern JavaScript. Arrow functions, classes, default and destructured parameters, spread, optional chaining (`?.`), nullish coalescing (`??`), template literals, `async` and `await`, and generators work on the watch: stage 1 rewrites what is newer than ES2017, and QuickJS parses the rest. The starter app uses `??` (`params.workout ?? '-'`), and the tutorial app uses array spread and an `async` function.

The pipeline rewrites syntax. It adds no library functions, so what the engine provides at run time is what the script can call.

A logical assignment to a `super` property (`super.x ||= y`, `&&=`, `??=`) is the exception: stage 1 rewrites it into a form that does not parse. Write it as `super.x = super.x || y`.

A class runs as it is written, a class that extends a built-in such as `Error`, `Map` or `Date` included:

```js
// run
import { defineApp, WScreen, WText } from '@wearjs/ui'

class NotFound extends Error {
  constructor(what) {
    super(`${what} not found`)
    this.name = 'NotFound'
  }
  get hint() {
    return 'Check the name'
  }
}

let label = 'No error'
try {
  throw new NotFound('Workout')
} catch (error) {
  label = error instanceof NotFound ? `${error.message}. ${error.hint}` : 'Another error'
}

defineApp({
  state: { label },
  screens: { home: ({ state }) => WScreen({ title: 'Errors', body: [WText(state.label)] }) },
}).start()
// expect: Errors
```

## Run-time APIs

- **Present** among the functions probed: `globalThis`, `Promise` with `all`, `race`, `any`, `allSettled` and `finally`, `Map`, `Set`, `WeakMap`, `WeakSet`, `WeakRef`, `Symbol`, `Proxy`, `Reflect`, `BigInt`, typed arrays and `JSON`; the statics of `Object` and `Array` such as `fromEntries`, `hasOwn` and `from`; the array and string methods up to `at`, `findLast`, `flatMap`, `replaceAll` and `matchAll`; and regular expressions with the `u` flag, named groups and lookbehind.
- **Missing:** `queueMicrotask`, `structuredClone`, `Intl`, `TextEncoder`, `TextDecoder`, `URL`, `URLSearchParams`, `AbortController`, `atob` and `btoa`, and `Error.captureStackTrace`. `wear sync` reports the use of `queueMicrotask`, `structuredClone`, `Intl`, `TextEncoder` and `URL`; `packages/cli/src/engine-facts.ts` holds that list.
- **No Java or Swift classes.** Scripts cannot reach host-language APIs. Native functionality goes through plugins.

## Checked at build time

`wear sync` parses the script and compares it with the list above, for the engines of the platforms the project has added. The findings name every added platform, also when one platform is synced. The list comes from a set of probes that runs in the engine as the shell creates it (`packages/cli/conformance`); a spec compares the table `wear sync` uses with their results.

| What the script contains                                                                       | Result                                                                                                                               |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| A regular-expression literal with a flag or syntax the engine lacks (`/x/u`)                   | An error: the engine would refuse the whole script. `wear sync` stops and writes nothing.                                            |
| `new RegExp("…")` with such a pattern or flag                                                  | A warning: the call throws when it runs.                                                                                             |
| A missing global (`new Proxy(…)`) that the bundle does not declare and no `typeof` test guards | A warning. A reference inside the branches of an `if`, a conditional, `&&` or `\|\|` whose test has `typeof <name>` is not reported. |
| A missing static (`Promise.any`)                                                               | A warning, unless it is the subject of the test itself (`if (!Symbol.asyncIterator)`) or inside a branch that tests it.              |
| A call of a missing prototype method (`.findLast(`)                                            | A warning; a method of the app's own with that name is reported too.                                                                 |

esbuild rewrites a regular-expression literal that the ES2017 target cannot express (a named group, a lookbehind, a `\p{…}` class, the `s` flag) into `new RegExp(…)`, so those arrive as warnings; a literal whose only such feature is the `u` flag (`/x/u`) stays a literal and stops the sync. A warning is printed by `wear sync`, `wear build` and `wear run` and does not stop them. A development bundle (`--dev`) gives each finding the file, line and column in the developer's source; a release bundle gives the line of the script before minifying and the module it belongs to. The packages of wear.js keep to the same list: a lint rule in the repository refuses these names in their sources.

```text message
<engine> cannot parse the regular expression <literal>: it uses <feature>. The engine refuses the whole script.
```

```text message
A watch engine cannot parse the bundle; nothing was written.
```

## Globals the shells define

`bootstrap.js` runs before the app in each shell and defines these on the global object.

| Global                                                                          | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `console.log`, `console.info`, `console.debug`, `console.warn`, `console.error` | Native log output in debug builds (standard output on watchOS, logcat on Wear OS); release builds drop it. Objects are printed with `JSON.stringify`, errors with their name, message, and stack; `debug`, `warn` and `error` are prefixed with `debug:`, `warn:` and `error:`, the levels the developer tools give them. Other methods are not defined by the shells.                                                            |
| `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`                    | Native timers. An error thrown by a callback is reported as the runtime reports a handler's error: `console.error` prints `[wear] timer callback:` followed by the error's name, message and stack, a development build sends it to the developer tools as an `error` event, and the app keeps running.                                                                                                                           |
| `fetch(url, options)`                                                           | Native HTTP. Options read: `method`, `headers`, and a string `body`. Header values are sent as text, as a browser sends them (`String(value)`); a `null` or `undefined` value is left out. The response has `ok`, `status`, `text()`, and `json()`. There is no streaming, no `Headers`, and no `Request`. A response body over 8 MB rejects the promise, and so does a URL the platform cannot parse (`invalid URL` on watchOS). |
| `WEAR_PLATFORM`, and the platform's bridge object                               | `watchos` or `wearos`, and `WearWatchosBridge` or `WearAndroidBridge`, which `@wearjs/core` uses to detect the platform and to post bridge requests. The bridge object has `version`, the bridge protocol the shell speaks (`WEAR_VERSIONS.bridge` of the release that generated the shell), `postMessage(callbackId, plugin, method, argsJson)`, and `incompatible(protocol, scriptVersion)` ([Plugins](plugins.md#the-bridge)). |
| `__wearTimerFire`, `__wearFetchDone`, `__wearRestore`                           | The functions the shell calls when a timer fires, when a `fetch` completes, and with the snapshot it kept for a relaunch, before the app runs. The app does not call them.                                                                                                                                                                                                                                                        |

In development builds the runtime hook wraps the `console` methods that exist and the global `fetch`, so their output and the app's requests also reach the inspector. Release builds leave `console` and `fetch` untouched. `fetch` follows the [network policy](configuration.md#network-policy).

## How the shell calls the script

The shell enters the script in two ways: it evaluates a whole script file (`bootstrap.js`, the developer-tools transport in debug builds, and the app bundle), and it calls a global function by name with argument values: `__wearNativeResponse`, `__wearNativeEvent`, `__wearTimerFire`, `__wearFetchDone`, `__wearRestore`, and `__wearDevtoolsCommand` in debug builds. No script text is built from data. The arguments are strings, numbers, booleans or `undefined`; structured data is JSON text that the script parses once, so a response, an event, a fetch body or a snapshot arrives as the characters the shell sent, U+2028 and U+2029 included. A name that is not a function when the shell calls it is skipped. A function the shell calls receives the global object as `this`; the functions of `bootstrap.js` and `@wearjs/core` do not use it.

The script reaches the shell through one host function, `__wearHost(operation, ...payloads)`, with string payloads. A bridge request is four of them: the callback id, the plugin, the method and the arguments as JSON text. The operation `incompatible`, with the protocol and the script's version, keeps its shape in every bridge version, so that a script can always report a protocol mismatch.

Each call into the script is queued on the script's thread and runs as an entry of its own, never inside another one: a handler that answers at once is answered after the entry that called it has ended. After an entry, the promise jobs it queued run before the next entry starts, also when the entry ended with an error; an entry that reaches the time limit drops them instead ([Execution limits](#execution-limits)).

A promise that is rejected with no handler is reported, not thrown: debug builds log `Unhandled promise rejection: <message>`, and a development build sends it to the inspector as an error. It does not end the entry.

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

- **Time.** An evaluation that runs longer than 10 seconds is aborted and the runtime stays usable. The error is `script exceeded the 10 second execution limit`, with the code `TIMEOUT`, on each platform, whatever text the engine itself produces. The limit is per entry, not per app lifetime: the script's startup is one, and each call the shell makes into the script after that is another. An entry's limit covers the promise jobs it queues as well, so a chain of jobs that keep queueing the next one is stopped too. When an entry reaches the limit, the promise jobs still queued are dropped on each platform; the promises they would have settled stay pending, and the script's globals stay as they were.
- **Memory.** The engine has a heap of its own, capped at 64 MB. An evaluation that runs out of memory reports `script failed: out of memory or uncatchable error`. A promise job that runs out of it rejects its promise instead, so a chain of promises in which each one waits for the next, such as a callback that returns the promise of its own next run, ends at the cap with one unhandled-rejection report, `Unhandled promise rejection: script failed: out of memory or uncatchable error`, and no error of the entry; its memory comes back and the app keeps running. Memory the script keeps reachable from its globals stays in use, so later entries can be stopped the same way.
- **Recursion.** Too deep a recursion of script functions fails as an error the script can catch on each platform, and the runtime stays usable. The error is `InternalError: stack overflow`; the engine runs on a thread with a 4 MiB stack and stops at 3 MiB, on watchOS and on Wear OS.
- **Nested data.** `JSON.parse` of too deeply nested text throws a `SyntaxError` (`stack overflow`), and `JSON.stringify` of too deeply nested values an `InternalError`; the script can catch both.
- **Response size.** `fetch` reads at most 8 MB of a response body; a larger body rejects the promise with `response body exceeds the 8 MB fetch limit`.
- **Logs.** A failed evaluation is logged with its message in debug builds only; a release build logs that it failed and in which file, and no `console` output.
- **Threads.** Scripts run on one thread on each platform, so callbacks never run in parallel. A long synchronous loop delays every timer and every tap.
- **Network.** Requests are subject to the network policy. A request fails after 30 seconds without an answer or data on each platform (on Wear OS, 30 second connect and read timeouts), and follows at most five redirects.
- **Code.** A release build of each shell runs only the JavaScript bundled with the app; a debug build launched by the development tools can also load a script from the development machine. No function of the shells downloads code, but the engine has `eval` and `Function`, which run text as script.

The shells' and the CLI's code is the source for these limits; the vendor documentation for the platforms is at [developer.apple.com/documentation/watchos-apps](https://developer.apple.com/documentation/watchos-apps) and [developer.android.com/training/wearables](https://developer.android.com/training/wearables/get-started/creating).
