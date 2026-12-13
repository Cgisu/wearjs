# Testing

A scenario drives the app as a shell does, without a watch: it sends taps, row selections, native events and lifecycle phases, answers the app's plugin calls and requests from tables, moves the clock, and reads what the app drew. A scenario runs from a scenario file with `wear test`, or from a test of your own with `launch()` of `@wearjs/testing/node`.

The app that runs is its device bundle as `wear sync --dev` builds it for the platform: lowered to ES5 for a Rhino shell and as esbuild writes it for the others. It is evaluated after the platform's `bootstrap.js`, in a Node context that lacks what the platform's engine lacks ([What the watch engines support](engines.md)).

`@wearjs/testing` is a development dependency of the project, at the version of the CLI:

```sh
npm install --save-dev @wearjs/testing@next
```

A project made by `npm create wear@next` has it, a `test` script (`wear test`), and a scenario beside the starter app: `app/app.scenario.js`, or `app/app.scenario.ts` for TypeScript. `wear init` writes the scenario too, and the script and the dependency in the `package.json` it writes with `--typescript`; for any other project, add them to `package.json`.

## A scenario file

A scenario file is a file of the app folder whose name ends in `.scenario.js` or `.scenario.ts`. Its default export is a scenario:

```js
import { scenario, ok } from '@wearjs/testing'

export default scenario({
  name: 'a finished workout is saved',
  plugins: {
    'Storage.get': ok({ value: '["run"]' }),
    'Storage.set': ok(),
    'Haptics.play': ok(),
  },
  steps: [
    async t => {
      t.equal(t.screen().title, 'Workouts')
      t.equal(t.get('metric', 'Done').value, '1')
      await t.select(t.get('list'), 'swim')
      await t.tap(t.get('button', 'Finish'))
      const saved = t.calls('Storage.set')
      t.equal(saved[saved.length - 1].args.value, '["run","swim"]')
    },
  ],
})
```

A scenario file is code of the app, not of the test runner. It is bundled as the app is, through the same stages, and runs inside the engine of the run, after the scripted shell and before the app. It can use the language and the library the watch engines have, and the build check that guards the app's bundle guards it too. It cannot import Node's modules or a test runner's API; the bundler's error for such an import is followed by this sentence:

```text message
A scenario file runs inside the watch engine, beside the app: it imports what the app can import, such as @wearjs/testing and the app's own modules, and not Node's modules or a test runner's API.
```

The fields of a scenario:

| Field          | Meaning                                                                                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | The name a report prints.                                                                                                                 |
| `steps`        | Functions of the step object `t`, run one after another. A step may be `async` and await the actions of `t`.                              |
| `plugins`      | The answers of plugin calls, by `Plugin.method` ([Answers](#answers)).                                                                    |
| `fetch`        | The answers of `fetch` calls, by URL: `{ status, body }`, `{ error }`, `{ hold: true }`, or a function of the request and `t`.            |
| `platforms`    | The platforms it runs for, `['watchos']` or `['wearos']`. By default the platforms the project has added, or every platform when none is. |
| `bundle`       | `dev` (the default), the bundle `wear dev` builds, with the developer-tools hook; or `release`.                                           |
| `clock`        | The virtual time at the start, in milliseconds since 1970. By default `1767225600000`, 2026-01-01T00:00Z.                                 |
| `seed`         | The seed of `Math.random`. By default `1`.                                                                                                |
| `timeZone`     | The time zone of the run, such as `Europe/Berlin`. `wear test` runs in UTC otherwise.                                                     |
| `capabilities` | Capabilities over those of `wear.config.json`, by key: `{ health: false }` runs the app as a build with the capability off.               |
| `open`         | An open request that opens the app at its first start, offered before the app runs: `{ route, params?, detail?, source? }`.               |

The variables of a scenario file do not outlive `t.relaunch()`, as the app's do not: the next step runs in a new engine. `t.keep(name, value)` keeps JSON data for the steps after it, and `t.kept(name)` reads it.

## The step object

Reads are synchronous. An action returns a promise that settles when the app is idle again: nothing queued and no timer due at the virtual time. A step that awaits an action goes on as a promise job of that turn. The run ends when the app is idle after the last step, so a warning the last step logged without awaiting anything is in the run's transcript.

| Kind         | Members                                                                                                                                                                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Reads        | `platform`, `now()`, `screen()`, `render()`, `renders()`, `depth()`, `get(type, match?)`, `find(type, match?)`, `all(type, match?)`, `text()`, `tree()`, `calls(key?)`, `fetches()`, `state()`, `store(name)`, `console()`, `errors()`                                   |
| Actions      | `tap(node)`, `select(node, id)`, `change(node, value)`, `back()`, `event(plugin, name, data)`, `phase(name)`, `dim(details?)`, `wake()`, `advance(ms)`, `answer(call, answer)`, `open(request)`, `navigate(screenId, params?)`, `command(command)`, `relaunch(options?)` |
| Expectations | `expect(condition, message)`, `equal(actual, expected, message?)`, `snapshot(name)`, `note(name, value)`, `keep(name, value)`, `kept(name)`                                                                                                                              |

- `get`, `find` and `all` search the screen of the last render, cards, rows and stacks included, for nodes of a type. `match` is a name (the node's `label`, its `title`, or the `value` of a `text`), a key as `#key`, an object of props that must be equal, or a function. `get` throws when no node matches and names the ones of that type on the screen; `find` returns `undefined`.
- `text()` is the values of the text nodes on the screen, in order. `tree()` is the screen as text ([The screen as text](#the-screen-as-text)).
- `calls(key?)` lists the plugin calls since the app started, each with `plugin`, `method`, `args` and `id`; `fetches()` lists the requests.
- `event(plugin, name, data)` is a native event of a plugin, as the shell sends it: `t.event('Health', 'sample', { metric: 'steps', value: 1500, timestamp: t.now() })`. `phase` takes `active`, `inactive` or `background`.
- `dim(details?)` dims the screen as a shell with the always-on display does: the display event, then the phase `inactive`, so `onDim` runs, then `onPause`. `details` takes `updates` (`minute` by default, or `second`), `burnIn` and `lowBit` (both `false` by default). `wake()` turns the screen on again: `onWake`, then `onResume`. `tree()` prints a node's `dimmed` hint.
- `state()` and `store(name)` read the app's state and the state of a wearx store as the developer tools report it, and `navigate` and `command` send a command of the developer tools, such as `{ type: 'setState', partial: { … } }`. They need the development bundle; with the release bundle they throw:

  ```text message
  <call> needs a development bundle, whose developer-tools hook reports it; this run has a release bundle
  ```

- `open(request)` hands the app an open request as a shell does while the app runs ([Opening the app at a screen](app-model.md#opening-the-app-at-a-screen)). `request` is `{ route, params?, detail?, source? }`; the source is `test` unless given, and `v: 1` is added unless given, so a test can also check how the app drops a request. Right after the start, before any action and any phase other than `active`, the request opens the app as a tap that launched it does.
- `relaunch()` starts the app again in a new engine with the snapshot it saved ([The app model](app-model.md)). In a scenario file it is the last action of a step. `relaunch({ open })` also offers the new engine an open request before the app runs, and `relaunch({ open, late: true })` hands the request over only after the first render, as a shell that has it later does.
- `equal` compares deeply and names the first difference: `at .items[0].label, "Easy" is not "Easy run"`.

A step that awaits something no action settles fails:

```text message
step <n> of <name> waits for something that no action of t settles: await the actions of t, and t.advance(ms) for time to pass
```

## Answers

| Answer                     | Meaning                                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ok(data?)`                | Success, with `data` as the result.                                                                                                                                       |
| `fail(TABLE, id, params?)` | The entry `id` of a plugin's failure table, with the code and the message the shell sends.                                                                                |
| `fail(code, message)`      | A failure written by hand, for a native plugin of the app ([Writing a native plugin](plugins.md#writing-a-native-plugin)).                                                |
| `hold()`                   | No answer yet: the call waits until a step answers it with `t.answer(call, answer)`, so a scenario decides what happens while a call is pending, and what a timeout does. |
| `raw(text)`                | The data text as it is, JSON or not.                                                                                                                                      |
| `[a, b, c]`                | One answer per call, the last one repeated.                                                                                                                               |
| `(args, t) => answer`      | An answer computed for each call.                                                                                                                                         |

Answers are strict. A call of `Ui` is always answered, and a plugin whose capability is off is answered as the shell answers it, with `DISABLED`. Any other call without an answer fails the run:

```text message
the scenario has no answer for <key>; add it to `plugins`, for example `'<key>': ok()`
```

A request without an answer in `fetch` fails the run the same way.

Each plugin package exports its failure table, without the code that registers the plugin, as `<package>/failures`:

```js
import { scenario, ok, fail } from '@wearjs/testing'
import { HEALTH_FAILURES } from '@wearjs/plugin-health/failures'

export default scenario({
  name: 'heart rate while the app is not in front',
  platforms: ['wearos'],
  plugins: {
    'Health.readHeartRate': fail(HEALTH_FAILURES, 'notInFront'),
  },
  steps: [
    async t => {
      t.equal(t.get('metric', 'Heart rate').value, '--')
    },
  ],
})
```

An entry answers a call only as a shell would answer it: the entry must be of the call's plugin, raised by the shell of the run's platform (not only by the plugin's JavaScript or its development fallback), of the method the call is when its message names one, and with a value for each placeholder of its message (`fail(HEALTH_FAILURES, 'startUpdatesFailed', { reason: 'busy' })`). The developer tools check the answers they give with the same function, `failureAnswer` of `@wearjs/core`. An answer that breaks one of these rules stops the run with the reason: before the first step for an answer the scenario lists, and at the call for one a function computes. For example:

```text
Health.notInFront is not raised on watchOS (Health.readHeartRate). Give the scenario platforms: ['wearos'], or another answer on watchOS (t.platform).
```

A failure written by hand is refused for a plugin of a package, which has a failure table; for a native plugin of the app, the run lists the call as not from a failure table. The run also lists the answers no call used.

## Time and randomness

`Date` reads a virtual clock: `new Date()`, `Date()` and `Date.now()` give the scenario's `clock` plus the time the steps have advanced, and every other form, `new Date(ms)`, `Date.parse`, `Date.UTC` and the prototype, is the engine's. `t.advance(ms)` moves the clock and fires the timers that come due, in order. `t.now()` is the virtual time.

`Math.random` is a 32-bit generator seeded with `seed`, which goes on with the same sequence after a relaunch. A run therefore does not depend on when it runs.

`wear test` runs in UTC unless the scenario names a `timeZone`, which sets `TZ` of the process for the run. A test runner's process keeps its own time zone: run the runner with `TZ=UTC` for results that do not depend on the machine. A runner that runs each test file in a worker thread or a virtual machine context with a copy of `process.env` also keeps it for a scenario file's `timeZone`.

## The screen as text

`t.tree()` prints the last render, one node per line:

```text
screen "Workouts" depth=0
  metric "Heart rate" value="72" unit="bpm" color="accent"
  progressRing "Daily goal" value=0.65 color="positive"
  list onSelect
    - run "Outdoor Run"
    - swim "Pool Swim"
```

The first line is the screen, its title, the depth of the navigation stack, and `back` when it can go back. Below it, children are indented. A line is the node's type, `#key` when it has a key, its title or label in quotes, and every other prop as `name=value` in the order of the payload; strings are quoted as JSON, numbers and booleans are plain. A handler prints as its name, without its id. A list row is `- <id>`, its label and its other props. The render id is left out, and so is the theme, unless `t.tree({ theme: true })`.

In a scenario file, `t.snapshot(name)` stores the screen as text in `__snapshots__/<file>/<name>.txt` beside the file, or in `__snapshots__/<file>/<platform>/<name>.txt` when the platforms draw it differently. A missing snapshot is written; on later runs a different screen fails the run with the lines that changed, and `wear test --update` rewrites the stored ones. With the `CI` variable set, a missing snapshot fails instead of being written:

```text message
the snapshot "<name>" is not stored (<file>), and CI is set: run wear test --update and commit it
```

## In a test runner

`launch()` of `@wearjs/testing/node` starts the app in the runner's process and runs it until it is idle. The step object it resolves with has the members of a scenario's `t`; its reads return copies of the values, and its actions run the app until it is idle again. It runs inside a test of a runner on Node; the kit bundles the app itself and uses Node's `vm` module. With Node's own runner, `node --test`:

```js
import { test } from 'node:test'
import assert from 'node:assert'
import { launch } from '@wearjs/testing/node'
import { ok } from '@wearjs/testing'

test('finishing a workout saves the log', async () => {
  const t = await launch({
    plugins: {
      'Storage.get': ok({ value: '["run"]' }),
      'Storage.set': ok(),
      'Haptics.play': ok(),
    },
  })
  await t.select(t.get('list'), 'swim')
  await t.tap(t.get('button', 'Finish'))
  const saved = t.calls('Storage.set')
  assert.strictEqual(saved[saved.length - 1].args.value, '["run","swim"]')
  assert.strictEqual(t.tree().split('\n')[0], 'screen "Workouts" depth=0')
})
```

`launch(options)` takes the fields of a scenario except `name`, `steps`, `platforms` and `timeZone`, and also `project` (by default the nearest folder above the working folder with `wear.config.json`) and `platform` (one, `watchos` by default). The app's bundle is built once per process. `t.snapshot(name)` is for scenario files; in a runner, compare `t.tree()` with the runner's own snapshot assertion.

`runScenarioFile(path, options?)` runs a scenario file on each platform and rejects with its failure; `scenarioFiles(pattern?)` lists the project's scenario files, those whose path matches `pattern` (`*` within a folder, `**` across folders) when it is given. A project that wants its scenarios among its runner's results writes one test per file with them.

## wear test

```sh
wear test [files…]
```

| Option                  | Meaning                                                                     |
| ----------------------- | --------------------------------------------------------------------------- |
| `--platform <platform>` | One platform, `watchos` or `wearos`, instead of each.                       |
| `--bundle <bundle>`     | The bundle every scenario runs, `dev` or `release`, over its own.           |
| `--update`              | Rewrite the stored snapshots.                                               |
| `--json`                | Print one result object per scenario and platform as JSON and nothing else. |
| `--engine <engine>`     | Also run each scenario in a watch engine, `quickjs` or `rhino` (below).     |
| `--target <platform>`   | Also run each scenario in the app on a simulator or an emulator (below).    |

Without files it runs every scenario file under the app folder. It prints one line per scenario and platform, `pass`, `fail` or `skip` (a platform the scenario does not name), and for a failure the step and the message, the screen as text at that moment, and the last plugin calls:

```text
pass  app/app.scenario.js  watchOS  a workout opens its detail screen
fail  app/app.scenario.js  Wear OS  a workout opens its detail screen
      step 1 of a workout opens its detail screen: "Workout" is not "Pool Swim"
      screen:
        screen "Workout" depth=1 back
          metric "Selected" value="swim"
          button "Done" onTap role="primary"
      last calls:
        Ui.render {…}
1 passed, 1 failed
```

The exit code is 1 when a scenario fails, and when the project has no scenario file. An error that escapes the app during a run fails the scenario as well. `wear test` runs no unit tests of the project and has no watch mode.

## From a recording

`wear replay --to-scenario` writes a recording of a device session as a scenario file, with its actions resolved to `t.get(type, match)` on the screens the watch drew, its plugin answers and request results as tables, and its time as `t.advance`. It turns a recorded session into a test; `wear test <file>` runs it like any other scenario, and the file is text that you edit. [Writing a recording as a scenario](debugging.md#writing-a-recording-as-a-scenario) describes what it holds and what it leaves out.

## What a run on Node shows

A run shows the app's logic against the bridge as the shells speak it, on the script the platform's shell loads (lowered to ES5 for Rhino only), with the library of the platform's engine: what the engine lacks is missing from the context, so a call of `findLast` fails a Wear OS run. `Symbol.asyncIterator` is the exception: the language does not let a script remove it, so it stays on a Wear OS run. It does not show the native side: the plugins' handlers, the native renderers drawing a payload, touch, the crown, scrolling and animation, the shells' time and memory limits, and text an engine formats by locale. Syntax an engine refuses when it parses a script is reported by the build check before the run. A run on Node does not cover the native side; the shells' interaction tests do.

## In a watch engine

`wear test --engine quickjs` runs each scenario on Node for watchOS and then in QuickJS, compiled from the watchOS shell's engine code with Xcode's clang on macOS. `wear test --engine rhino` runs each scenario on Node for Wear OS and then in Rhino, in a JVM test that Gradle runs in a copy of `platforms/wearos`; the project needs `wear add wearos`, with `wearos.engine` set to `rhino`. A project whose Wear OS shell runs QuickJS (the default) tests that engine with `--engine quickjs`, which runs the same QuickJS code as its shell. A scenario passes in the engine when its transcript there (the renders, the plugin calls, the requests, the warnings and errors, in their order) equals the one on Node. A difference prints as the entries that differ, the one on Node first:

```text
pass  app/app.scenario.js  watchOS  a workout opens its detail screen
fail  app/app.scenario.js  watchOS, QuickJS  a workout opens its detail screen
      the transcript in QuickJS differs from the one on Node:
      - {"console":"warn: Cannot read properties of null (reading 'x')"}
      + {"console":"warn: cannot read property 'x' of null"}
```

A scenario that fails or is skipped on Node does not run in the engine. When the engine cannot run on the machine, `wear test` says why and exits with 2:

```text message
--engine rhino runs the scenarios in a test of the Wear OS project: run "wear add wearos" first
```

```text message
The Wear OS shell of this project runs QuickJS (wearos.engine), so it has no Rhino: run --engine quickjs
```

A run in an engine shows the engine itself: its parser, its library and how it formats numbers, dates and text, with the stack size of the watchOS shell's engine thread for QuickJS. It does not show the watch's build of the engine, the shells' memory limits, or the native side.

## On a simulator or an emulator

`wear test --target watchos` and `wear test --target wearos` run each scenario on Node and then inside the app on a simulator or an emulator. The command builds and launches a development build of `platforms/<platform>` as `wear dev --target` does, so the project needs `wear add <platform>`, and the simulator or the emulator must be one `wear dev --target` can use. Each scenario reaches the app as one script through the development build's reload: the scenario's steps drive the app there, its answers answer the plugin calls, its clock is the app's clock, and the shell draws each screen with its native renderer and answers the render. A scenario passes on the device when its transcript there equals the one on Node, and a render the renderer refuses enters the transcript as the app's error. At the end the app loads its development build again: the reloads of the scenarios leave the snapshot the app saved for a relaunch where it is, and the reload at the end offers it.

```text
pass  app/app.scenario.js  Wear OS  a workout opens its detail screen
pass  app/app.scenario.js  Wear OS, device  a workout opens its detail screen
```

A run on a device shows the app's logic on the engine as the shell builds it for the device, through the shell's call path, with the native renderer drawing and answering each render. It does not show:

- touch, the crown, a hardware button, scrolling and animation: a step enters at the script's boundary, as everywhere else, and what the shell sends on its own (a tap, a phase, a plugin event, the place the app saved before the reload) does not reach the app during the run;
- the plugins' native handlers and the system's timers: the scenario's answers and clock stay in place;
- a relaunch of the process: `t.relaunch()` loads the scenario's script again in a new engine in the same process, with the run's state and the snapshot the app saved, and the shell offers it the request of `t.relaunch({ open })` from the shell's own holder before the app runs (with `late: true`, after the first render). `t.open(request)` also goes through that holder.

`wear test` does not set the time zone of the device. `--target` takes `watchos` or `wearos` and starts a simulator or an emulator.
