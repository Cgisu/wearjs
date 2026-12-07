# Debugging

A fault that shows only on a watch can be read today: an error event with its stack mapped to your source, the app's state and the bridge traffic in the inspector. It cannot be stopped at, because no debugger attaches to the engine of a watch. A recording closes that gap. `wear dev --record` keeps what the watch sent into the script, and `wear replay` runs it again on the development machine, where Node's debugger gives breakpoints, stepping, variables and expressions.

## What you can do where

| Where the app runs                  | What you can do                                                                                                                                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The preview in the page             | Breakpoints, stepping, variables and expressions in the browser's debugger, in your own files ([The browser's debugger](developer-tools.md#the-browsers-debugger)). The inspector, with the preview's development fallbacks. |
| A simulator, an emulator or a watch | The inspector (render tree, state, navigation, bridge calls, console), errors with their frame mapped to your source ([Source positions on a device](developer-tools.md#source-positions-on-a-device)), and a recording.     |
| A replay on the development machine | Everything of the first row, for the script the watch ran, in Node's debugger.                                                                                                                                               |

The sections below follow the order of a session: record, replay, write a test from the recording, stop in a debugger.

## Recording a session

```sh
npx wear dev --target watchos --record
```

`--record` needs a device session, so it comes with `--target <platform>` or `--devices`. The page's Record button does the same ([In the page](#in-the-page)). A recording starts at a script start that a reload made: the server sends the device the development bundle with the recorder in front of it, and the script restarts and is recorded from its first statement. What happened before that reload is not recorded, and neither is anything on a build that was not started from the server. The terminal prints what is written and what is left out:

```text message
recording each script start of a device session to <recordings folder>/: plugin answers and events, request results and tool commands are written there. Answers of calls marked redact are withheld; the app's state and screens are left out (--include-app-data includes them).
```

A recording is a folder under `.wear/recordings/`, named after the time and the device. The folder `.wear/recordings/` holds a `.gitignore` that ignores it, and a project made by `create-wear` ignores `/.wear/` as well.

| File            | Content                                                                                                                                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `header.json`   | The platform, the engine, the id of the script, the time, the time zone, the random seed, the snapshot the script was offered, and what the server knows of the session (device, versions, shell, capabilities, CLI version, whether app data is included, the names of `--redact`). |
| `records.jsonl` | One line per entry; a line `{"gap":[from,to]}` marks entries that did not arrive.                                                                                                                                                                                                    |
| `events.jsonl`  | The session's protocol events, only with `--include-app-data`.                                                                                                                                                                                                                       |
| `bootstrap.js`  | The shell's bootstrap script, as this CLI generates it for the platform.                                                                                                                                                                                                             |
| `app.js`        | The script the watch ran (as esbuild wrote it for QuickJS, lowered for Rhino), at the same lines, with an empty line where the recorder was.                                                                                                                                         |
| `app.js.map`    | One map from `app.js` to your sources, with their content.                                                                                                                                                                                                                           |
| `app.stage1.js` | The bundle before the lowering, with its map inline. A script that is not lowered (QuickJS) has none: `app.js` is that bundle.                                                                                                                                                       |

An entry begins when the shell calls a global of the script (a timer, a request's result, a plugin's answer or event, a command of the developer tools) and ends when the next one begins. Its record holds the call with its arguments, every value the clock gave, the number of random numbers drawn, and, for what the script sent out (plugin calls, timers, requests, console lines), an identity and a 32-bit digest of the data. A recording holds no render payload, no call argument and no request body: the inputs are stored whole because a replay needs them, and the outputs are compared by digest.

| Option               | Effect                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--record`           | Records each script start of a device session.                                                                                                                                                    |
| `--include-app-data` | Also writes the session's events to `events.jsonl`, with the app's state and screens, and lets the reload offer the app's saved snapshot, so a fault that needs a restored state can be recorded. |
| `--redact <name>`    | Withholds the answers and events of a plugin, or the response bodies of a host, from the recording. It can be given more than once. See [Privacy](#privacy).                                      |

A recording ends at Stop, when the script is replaced by a reload, when the app exits, and at 64 MB.

Recording changes the timing on the watch: each entry is wrapped, and the records add traffic, most on the console transport of a physical Apple Watch. A fault that depends on timing can disappear while recording.

When a reload replaces the script while the app is in front, the shell tells the old script that the app leaves the front, and the recorder sends what waits before that entry begins. A reload of an app that is not in front tells it nothing, and what waited is lost. The entry that carries that event is the last of its script, and it is not part of the recording: the replay ends before it.

## Replaying a recording

```sh
npx wear replay
```

`wear replay [recording]` takes the newest recording of the project, or the one named by a folder name under `.wear/recordings/` or by a path. It runs the stored `bootstrap.js` and the `app.js` that the watch ran, in a context made for the recorded engine, and calls each entry with the arguments, the clock values and the random draws it had on the watch. After each entry it compares what the entry sent out with its record. A replay waits for nothing, so an hour of use replays in the time its entries take to run, and it opens no network connection: a request, a timer and a plugin call go nowhere, and their results are recorded entries.

| Option             | Effect                                                                                                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `--list`           | Lists the project's recordings, newest first, with their platform and number of entries.                                                   |
| `--strict`         | Stops at the first difference of any kind.                                                                                                 |
| `--unlowered`      | Runs the bundle before the ES5 lowering instead of the watch's script ([Stepping the script as written](#stepping-the-script-as-written)). |
| `--until <n>`      | Ends the replay after entry `n` and reports what ran up to it.                                                                             |
| `--inspect=<port>` | Opens Node's inspector and waits for a debugger ([Stopping in a debugger](#stopping-in-a-debugger)).                                       |
| `--break <where>`  | With `--inspect`: where a `debugger` statement runs.                                                                                       |

The report names each entry where the replay differs from the watch:

```text
replay of 2026-12-04-0905-series-10 (quickjs, 1243 entries, unlowered script)
entry 400  render differs (Ui.render.211)
             watch:  metric "Started" value="09:05"
             replay: metric "Started" value="9:05 AM"
entry 812  __wearNativeEvent Health sample
             the watch then called Health.stopUpdates (Health.stopUpdates.7)
             the replay set timer 9 (1000 ms)
stopped at entry 812.
```

- A different call, timer or request, or more or fewer operations, means the runs have parted: later records no longer fit. The replay stops at that entry, names what each side did, and exits with 3. A gap in the records stops it the same way.
- The same identity with another digest, another number of clock reads or random draws, an error the watch did not report (or the reverse), or a call that threw on one side only, is listed and the replay goes on. For a render, the first differing line of the two trees is shown when the recording has the session's events. The exit status is 1 when only these occurred, and 0 without a difference.

With `--until <n>` the replay ends after entry `n`, as if the recording ended there, and the report closes with the number of entries that ran and the differences found in them, for example `stopped after entry 812, as --until asked: 813 entries ran, no difference.` An entry the recording does not have is refused. The status is 0 or 1 as for a full replay; 3 is kept for a replay that parted from the recording.

### What a replay does not reproduce

| Source                                                                                    | In a replay                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Order and content of what the shell sends in                                              | Fed in order. A gap in the records stops the replay.                                                                                                                                                                                                                                                            |
| The clock and `Math.random`                                                               | The same values in the same order; a different number of reads or draws is listed.                                                                                                                                                                                                                              |
| The time zone                                                                             | The process takes a zone of whole hours with the watch's offset. Another offset, or a change during the recording, is said at the start.                                                                                                                                                                        |
| Text the engine formats by locale (`toLocaleString`)                                      | Not reproduced: each engine has its own. A difference shows in a render or a call.                                                                                                                                                                                                                              |
| Engine semantics (number text, error text, sort order of equal keys, regular expressions) | Not reproduced: the replay runs in Node's engine, cut down to the library of the recorded engine. A difference shows at the first entry it appears in.                                                                                                                                                          |
| The shells' limits (ten seconds per entry, memory, stack depth)                           | Not enforced. The watch's error is in `events.jsonl` when the recording has it.                                                                                                                                                                                                                                 |
| Withheld data                                                                             | The stand-in of the same shape. What the app computes from it differs and is listed.                                                                                                                                                                                                                            |
| Native state from before the recording, and faults in native handlers                     | Not needed or not reproduced: only the answers and events reach the script, and a native handler is debugged in Xcode or Android Studio.                                                                                                                                                                        |
| A developer-tools hook that stops and starts again                                        | When the hook drops its transport, it removes `__wearDevtoolsCommand` only if it is still the hook's own function; the recorder's wrapper is not, so the old receiver stays installed until the script restarts. The shells never replace the transport of a running script, so this does not occur on a watch. |

A fault that depends on the engine itself, and a fault that recording perturbs, are the ones a replay may not show.

## Writing a recording as a scenario

```sh
npx wear replay --to-scenario
```

`wear replay [recording] --to-scenario=<file>` writes a recording as a scenario file in the form [Testing](testing.md) describes, so that a recorded session becomes a test that `wear test` runs. It replays the recording once, to read the screens its actions were sent for, and it prints the path of the file and the line that runs it:

```text
wrote .wear/recordings/2026-12-04-0905-series-10.scenario.js: 41 actions, 2 left out as comments
Run it with: wear test .wear/recordings/2026-12-04-0905-series-10.scenario.js
```

The file is text that you edit, and it holds what the watch sent into the app: plugin answers, events, request results, tool commands, and the labels of the nodes the actions hit. Read it before you share it.

| Option                 | Effect                                                                                                                                                                                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--to-scenario=<file>` | Writes the file in place of the report. The file is optional: without one, it is `<recording name>.scenario.js` in `.wear/recordings/`, beside the recording's folder; with one, the path is relative to the project and ends in `.scenario.js` or `.scenario.ts`. Write the file after an equals sign. |
| `--update`             | Replaces the file when it exists. Without it the command stops and leaves the file as it is.                                                                                                                                                                                                            |
| `--until <n>`          | Writes the entries up to entry `n`.                                                                                                                                                                                                                                                                     |

A file that exists is not replaced:

```text message
<file> already exists. Add --update to replace it with a new one written from the recording.
```

The default file is in `.wear/recordings/`, which git ignores and which `wear test` does not search for scenario files. Run it by its path, as the last line of the output says, and move it under the app folder to keep it with the project's scenarios.

`--to-scenario` does not go with `--list`, `--strict`, `--unlowered`, `--inspect`, `--break` or `--to`: it writes a file and prints no report or debugger address.

### What the file holds

| The recording                                                                                     | The scenario                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A tap, a selection or a change on a node, and the back action; a tool command that dispatches one | `t.tap`, `t.select`, `t.change` or `t.back()`. The node is the one that holds the action's handler in the render the action was sent for, written as `t.get(type, match)` with its label, its key (`'#key'`), or props that no other node of its type shares; a type with one node on the screen has no match. |
| A lifecycle phase, and any other event of a plugin                                                | `t.phase(name)` and `t.event(plugin, name, data)`.                                                                                                                                                                                                                                                             |
| A tool command other than a question (`requestSnapshot`, `requestFailures`)                       | `t.command(command)`. The two questions are left out: a scenario reads the state through `t`.                                                                                                                                                                                                                  |
| The answers of plugin calls                                                                       | The `plugins` table, one answer for each call of a key in the order of the calls (the last one repeats, so equal answers at the end are written once): `ok(data)`, `raw(text)` for text that is not JSON, and `hold()` for a call that no answer reached.                                                      |
| A failure                                                                                         | `fail(TABLE, 'id', params)` of the plugin's failure table, when an entry of the table gives the recorded code and message for the platform. Otherwise `fail(code, message)`, with a comment when the plugin is one of a package, where `wear test` refuses a failure written by hand.                          |
| A plugin answered `DISABLED` by the shell                                                         | `capabilities: { <capability>: false }`, the setting of a build with the capability off, and no answer.                                                                                                                                                                                                        |
| The result of a request                                                                           | The `fetch` table, by URL: `{ status, body }`, `{ error }`, or `{ hold: true }` for a request that got no result. A URL requested more than once gets a function that answers by the number of the request.                                                                                                    |
| The clock, and the timers that fired                                                              | `clock` and `seed` of the header, `timeZone` for an offset of whole hours, and `t.advance(ms)`: to the time the watch read before an input, and to the time a timer was due before the entry in which it fired.                                                                                                |

For example:

```js
import { scenario, ok, fail } from '@wearjs/testing'
import { HEALTH_FAILURES } from '@wearjs/plugin-health/failures'

export default scenario({
  name: 'recording 2026-12-04-0905-series-10',
  platforms: ['wearos'],
  clock: 1767225600000,
  seed: -1601705229,
  plugins: {
    'Storage.get': ok({ value: null }),
    'Health.readHeartRate': [
      ok({ reading: { bpm: 64, timestamp: 1767225600000, source: 'measured' } }),
      fail(HEALTH_FAILURES, 'notInFront'),
    ],
  },
  steps: [
    async t => {
      // Entry 8, on 'Tempo'
      await t.select(t.get('list'), 'easy')
      // Entry 10, on 'Easy run'
      await t.tap(t.get('button', 'Start'))
      // Entry 20
      await t.advance(300000)
      await t.event('Health', 'sample', { metric: 'steps', value: 1500, timestamp: 1767225900000 })
    },
  ],
})
```

Each statement has a comment with the number of its entry in `records.jsonl` and, for an action, the title of the screen it was sent from. The file makes no assertions: a scenario that passes means the app took the input without an error. Add `t.equal` and `t.expect` for what the fault was, and see [Testing](testing.md) for the rest of `t`.

### What is left out

An input that cannot be tied to one thing a scenario can do becomes a comment that says why, and the file still parses. The reasons:

- The action was sent for a render that was not on top. `t.tap`, `t.select` and `t.change` act on the screen on top, so an action that the watch sent for an older render, as the second tap of a double tap, is left out.
- No node of the screen holds the action's handler, or the node has no label, key or props that tell it from another of its type.
- The recording has no render of the screen: the replay stopped before it, or drew it differently from the watch and the recording has no `events.jsonl`. With `events.jsonl`, the watch's own render is used.
- The action carries a value that `t` cannot send (it sends text), or an event's data is not JSON text.
- The recording has a gap. The scenario ends before it.

The script's state is not copied, and neither is the snapshot a recording started from. A recording made with `--include-app-data` says in its file where the state would go: `await t.command({ type: 'setState', partial: { … } })` at the start of the first step. A recording that began from a saved snapshot says so, and a scenario starts the app without it; `t.relaunch()` offers the snapshot the app saved during the run.

A value that the watch withheld ([Privacy](#privacy)) stays withheld. Its answer is the stand-in the recording holds, with every string `[redacted]` and every number 0, and a comment above it marks it for you to fill in.

### How it differs from the replay

The scenario runs the project's own bundle in the Node context of `wear test`, with the developer-tools hook and no transport. It is not the script the watch ran, and it draws no screen on a watch. Two things are not kept:

- An answer arrives as soon as its call is made, and a request's result as soon as the request is. An answer that came on the watch after other input is `hold()` in the table and `t.answer(t.calls(key)[n], answer)` in the steps, where it came. A request's result cannot be held back, and the file says so in a comment.
- A timer fires when its time comes. When it fired on the watch after an input that followed its due time, a comment says so, and the scenario fires it before that input.

The timers that hand the hook's events to the transport do not exist under `wear test`, and the file has none of them.

## Stopping in a debugger

```sh
npx wear replay --inspect=9229 --break error
```

`--inspect=<port>` opens Node's inspector on `127.0.0.1` (`0` picks a free port), prints its address, and waits for a debugger before the replay runs. Write the port after an equals sign: `--inspect 9229` would be read as the port of the next argument, and `--inspect` alone uses 9229. Chrome's DevTools (`chrome://inspect`), the editor's JavaScript debugger and any other client of Node's inspector protocol attach to it.

`--break <where>` also sets a `debugger` statement:

- `start` stops before the app script runs.
- `error` stops before the first entry the watch flagged `error`: the entry in which the runtime reported an error, or a timer callback threw.
- `<n>` stops before entry `<n>`.

Without `--break` the debugger's own breakpoints stop the replay. The report is printed when the replay ends; as with `node --inspect`, the process then waits until the debugger disconnects. The pause is in the replay's own call of the entry; a step into it enters the shell's bootstrap and then your callback.

The replayed script carries the recording's map inline, so the debugger shows your sources. A source that is a file of the project, with the content the recording stored, is shown as that file, and a breakpoint set in the file binds. A file that has changed since the recording is shown from the stored content, under a `recording/` path, so what the debugger shows is what ran. The script is the lowered one: each statement maps to its source line, an `await` is a state machine and a class is a function, so a step over an `await` may need a breakpoint after it.

### Stepping the script as written

```sh
npx wear replay --inspect=0 --break error --unlowered
```

`--unlowered` runs `app.stage1.js`, the bundler's output before the lowering to ES5, in place of the lowered `app.js`. A recording of a QuickJS shell (watchOS, or Wear OS by default) holds the script that was not lowered: `--unlowered` changes nothing there, and the report says `unlowered script` without it. A debugger steps it as the code is written: a class is a class, an `await` is an `await`, and a default parameter is one. The report names the script that ran (`unlowered script`), and a recording of a lowered script that has no `app.stage1.js` is refused.

For a recording of Rhino, the script of `--unlowered` is not the one the watch ran, and where the lowering changes behavior the two differ:

- A class that extends `Error`, and a getter read through `super`, behave as the language defines them, not as the lowered text does.
- The build's checks against an engine's syntax and library apply to the lowered script, not to this one.
- Its lines and columns are those of the bundle, not the lowered script's.

The report compares the replay with the same records either way. A fault that shows only with the lowered script may come from the lowering; one that shows with both is not caused by it.

### In the editor

The Visual Studio Code extension starts a replay under the debugger with `wear.js: Replay with Debugger…`: it runs `wear replay <name> --inspect=0 --break error` (or `start`), reads the address from the line `Waiting for a debugger on ws://127.0.0.1:<port>/<id>`, and attaches the editor's own JavaScript debugger to it. See [Visual Studio Code extension](developer-tools.md#visual-studio-code-extension).

## In the page

With `--target` or `--devices`, the page's toolbar has the recording controls:

- **Record** is offered while a device is the target. It builds the recording form of the bundle, reloads the device sessions to it, and shows the statement of what is written and left out. **Stop** builds the plain bundle again and reloads the sessions to it; the recording ends when the session says hello for the new script. The page's Record leaves app data out; `--record --include-app-data` at the start includes it.
- A list of the project's recordings, with **Replay** and **Replay with debugger**. A replay runs as a process of its own, says hello to the server as a device named after the recording, and the page lists it in the target selector: choose it and the stage mirrors the replayed app and the inspector reads it. **Replay with debugger** starts the process with `--inspect=0 --break error`; the page shows the address to attach to.

The same process can be started by hand against a running server, with the address and the token of its `device:` line:

```sh
npx wear replay --to http://127.0.0.1:5180 --token <token>
```

## Privacy

A recording is off until it is started, per start of the server or per press of Record. It is written to the project and nowhere else: no command uploads a recording, and a replay opens no connection.

- The answer of a call made with `redact` (sign-in, attestation, secure storage) is withheld on the watch before anything is posted: it is replaced by a value of the same shape, with every string `[redacted]`, every number 0 and booleans and null kept. The replay answers with that value and reaches the next screen, and what the app computes from the value differs and is listed.
- `--redact <name>` puts a plugin's answers and events, or a host's response bodies, under the same rule. A name is a plugin as it is on the bridge (`Health`) or a host (`api.example.com`); `Ui` is refused, because its answers and events carry the screens and the actions the replay needs. Without `--include-app-data`, a withheld value is in no file. With it, the bridge events of a named plugin are written to `events.jsonl` without their arguments and data, and marked `redacted`.
- `events.jsonl` holds `state` and `render` events whole. A value that is withheld from `records.jsonl` and that the app copies into its state or onto a screen is therefore in `events.jsonl`. The withholding is a statement about the inputs, not about the folder; leave `--include-app-data` off to keep the file out.
- Outputs need no rule: they are digests.
- A release build never records. The recorder is text of a bundle that the dev server delivers by the reload path, which debug builds alone have; it posts through the developer-tools transport, which a release build does not define; and `wear build --release` refuses a development bundle.

A developer can still copy a folder out of the project. Recordings hold what the watch sent into the app, which can be personal data: treat the folder as such.

## Why no debugger attaches to the watch

The engine on watchOS and, by default, on Wear OS is QuickJS, whose interrupt callback has no position and no scope; breakpoints and stepping need a patch to the interpreter and its line table. Rhino, the other engine on Wear OS, has debug interfaces for interpreted code, and an adapter to a debugger protocol would be written for it. Neither is planned: a replay gives breakpoints, stepping, scopes and expressions in a frame with the standard tools, from one implementation. What it does not reach is listed above.
