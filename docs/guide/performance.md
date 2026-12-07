# Performance

This page covers what the shells measure, how to build and run the measurement, the budgets for 1.0, and reference numbers. The budgets are targets for a physical watch.

## What is measured

Each metric has an id, a start, and an end. "Applied" means the render payload has been handed to the view model on the main thread.

| Id                  | Start                          | End                                                                              |
| ------------------- | ------------------------------ | -------------------------------------------------------------------------------- |
| `start.cold`        | the process starts             | the first render is applied                                                      |
| `start.engine`      | the process starts             | `bootstrap.js` is evaluated (the engine is created and the host is installed)    |
| `start.bundle`      | `bootstrap.js` is evaluated    | the app bundle is evaluated (top level run, queued jobs drained)                 |
| `start.firstRender` | the app bundle is evaluated    | the first render is applied                                                      |
| `render.apply`      | the shell receives `Ui.render` | the payload is decoded and applied                                               |
| `action.roundTrip`  | the shell sends an action      | the next render is applied; counted as none when no render follows within 500 ms |

An app renders while its bundle is evaluated, so the first render can be applied before the bundle's evaluation ends. `start.firstRender` is 0 then, and the three parts of the start overlap.

The shells see a render from the moment `Ui.render` reaches them. The time the script spends building a payload is not visible to them and is not part of a release bundle, so `render.apply` covers the shell's side of a render and `action.roundTrip` covers a whole round trip. The development bundle reports the build time of each payload to the inspector ([Developer tools](developer-tools.md)); those numbers describe an unoptimised engine and are not compared with these.

| Id              | What                                                                                                                                                                                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mem.footprint` | watchOS: `phys_footprint` of the process. Wear OS: proportional set size (PSS) of the process, as the app reads it and as `dumpsys meminfo` reports it                                                                                                                                                                    |
| `mem.engine`    | watchOS, and Wear OS with QuickJS (the default): the bytes in use in the QuickJS heap (`JS_ComputeMemoryUsage`), and on Wear OS no value when the engine thread gives no reading. Wear OS with Rhino (`wearos.engine`): Java heap in use after a collection, which is the whole app heap, as Rhino has no heap of its own |
| `mem.growth`    | `mem.footprint` after render 600 minus the value after render 200 of one screen. The first 200 renders are a warm-up. On Wear OS both samples follow a collection of the Java heap. On watchOS the recorder takes no sample at those renders: it reports the first sample and the sample at the end of the sequence       |
| `cpu.active`    | processor time (user plus system) over the scripted sequence                                                                                                                                                                                                                                                              |
| `cpu.idle`      | processor time over 5 minutes on the first screen with the display on and no input                                                                                                                                                                                                                                        |
| `size.bundle`   | bytes of the release bundle of an app, as `wear sync` writes it for a platform (bundled, lowered to ES5 for a Rhino shell only, minified), and its gzip size                                                                                                                                                              |
| `size.app`      | the download size of the app for one device configuration                                                                                                                                                                                                                                                                 |

The memory is sampled 5 seconds after the first render and when the app leaves the front. The samples after render 200 and render 600 on Wear OS are the exception: the recorder first collects the Java heap (`gc`, `runFinalization`, `gc`) on the thread that applies the render, and logs the time it took as `mem.collect_ms`. The measurement records processor time, not energy.

## What every build marks

A build of any variant carries markers that record names and times only, never script text or payload content.

- **watchOS.** `OSSignposter` intervals of the subsystem `wearjs.shell`, category `perf`, named after the ids above. Instruments shows them.
- **Wear OS.** The activity reports itself fully drawn when the first render is applied. The system logs the time from the launch, for example `ActivityTaskManager: Fully drawn com.example.app/wearjs.shell.MainActivity: +<n>ms`.

The Wear OS shell acknowledges a render after the payload is applied on the main thread, as the watchOS shell does.

## The measure build

`wear build <platform> --measure` builds the production bundle with a recorder. It is never a store artifact, and it cannot be combined with `--release` or `--dev`.

- **watchOS.** The `Measure` configuration of the generated project: the Release settings and the compilation condition `WEAR_MEASURE`. The Release check that refuses a development bundle applies to it. With `--device` it builds for a watch with the project's team, as `wear build watchos --device` does.
- **Wear OS.** The `measure` build type: the release build with the recorder, shrunk under the same rules and signed with the debug key so that it installs without the release keystore, and not debuggable. `./gradlew :app:assembleMeasure` builds it, and the APK is `platforms/wearos/app/build/outputs/apk/measure/app-measure.apk`.

Debug and release builds do not contain the recorder. On watchOS the file is empty outside `WEAR_MEASURE`; on Wear OS the debug and release source sets hold a stand-in with the same calls that does nothing.

The recorder takes no input and prints no text from the script. It prints one line per value, to standard output on watchOS and to logcat with the tag `wear.perf` on Wear OS:

```
[wear perf] start.cold_ms=812
[wear perf] render.apply_ms p50=1.3 p95=2.8 n=120
[wear perf] action.roundTrip_ms p50=7.8 p95=16.7 n=200 none=0
[wear perf] mem.footprint_kb=45472 at=first
```

## The scripts

The scripts are in a checkout of wear.js, in `packages/cli/scripts/`, and need the built packages (`pnpm build`).

```text
node packages/cli/scripts/measure-wearos.mjs <project> [--serial <id>] [--runs 10] [--taps 620] [--cycle a,b] [--idle 300] [--samples-at 200,600,1000] [--apk <file>] [--aab <file>] [--no-size] [--out <file>]
node packages/cli/scripts/measure-watchos.mjs <project> --device <name or id> [--runs 10] [--sequence <seconds>] [--archive <dir>] [--skip-build] [--out <file>]
```

Each writes one JSON file per run, with the device class, the OS version, the build variant, the app and every metric, to `.measurements/` of the checkout, which git ignores, or to the path given as the out option. The raw captures it read go in a folder beside the file.

`measure-wearos.mjs` runs on an emulator or a watch over adb. It builds the measure variant, or installs the APK named by the apk option, and then:

1. starts the app ten times from a stopped process and reads the system's `Fully drawn` time, the time `am start -W` reports, and the recorder's start lines;
2. drives a sequence of taps with `adb shell input tap`, at coordinates read from the screen with `uiautomator dump`, over the labels of the cycle option (by default the two screens of the starter), 620 taps in all, and the recorder samples `mem.footprint` after render 200 and after render 600;
3. reads `dumpsys meminfo` and `/proc/<pid>/stat` around the sequence, and the recorder's summaries when the app leaves the front. With the samples-at option the taps run in parts, and `dumpsys meminfo` is read after the taps it names, for a sequence longer than 620 taps; the rows of each reading are in the JSON file under `mem.samples`;
4. waits out the idle window, 300 seconds by default;
5. reads the download size of the app bundle of the measure variant for the attached device with `bundletool`. Without `bundletool` the size is skipped.

`measure-watchos.mjs` builds the `Measure` configuration for the watch, installs it with `devicectl`, and starts it ten times with the console attached, which streams the app's standard output. A sequence of taps cannot be sent to a watch from a script. With the sequence option the script launches the app once more and waits for the summaries, which the app prints when it leaves the front: the tester taps the controls on the watch and presses the Digital Crown. The recorder also prints its summaries and a sample again every 20 round trips, with `at=progress` at the end of each line, and the script prints `round trips so far: <n>` as they arrive. When the console ends or the time runs out before the summaries of the app, the script takes the sequence from the last progress lines and records how the sequence ended (`end`, `console closed` or `timeout`) and the number of round trips. The size is read from the release archive that `wear build watchos --release` writes, when it exists.

## Budgets for 1.0

The budgets apply to the measure variant on a physical watch of the oldest hardware generation the release supports, for the starter unless stated. A budget is revised after a measurement: one that the measurement improves on becomes the measured value plus 20 %, at most the target.

| Metric                                          | watchOS                 | Wear OS                 |
| ----------------------------------------------- | ----------------------- | ----------------------- |
| `start.cold`                                    | 1.0 s                   | 2.0 s                   |
| `start.cold`, `examples/tempo`                  | 1.5 s                   | 3.0 s                   |
| `render.apply`, p95, a screen of about 20 nodes | 30 ms                   | 60 ms                   |
| `action.roundTrip`, p95                         | 100 ms                  | 100 ms                  |
| `mem.footprint` after the first render          | 40 MB                   | 90 MB PSS               |
| `mem.engine` after the first render             | 8 MB                    | 8 MB                    |
| `mem.growth`                                    | 1 MB                    | 2 MB                    |
| `size.bundle`, starter                          | 27,900 bytes            | 27,900 bytes            |
| `size.bundle`, `examples/workouts`              | 34,200 bytes            | 34,200 bytes            |
| `size.bundle`, `examples/tempo`                 | 91,900 bytes            | 91,900 bytes            |
| `size.app` of the starter                       | 5 MB                    | 1.4 MB                  |
| `cpu.idle` over 5 minutes                       | 1.5 s of processor time | 1.5 s of processor time |

The limits of `size.bundle` are enforced by `packages/cli/src/bundle-size.spec.ts`, for the script that each shell loads: stage 1 on watchOS and on Wear OS with QuickJS. A Rhino shell loads the ES5 form, with limits of 37,300 bytes for the starter, 50,700 bytes for `examples/workouts` and 120 kB for `examples/tempo`. The other budgets are targets for a physical watch, and no test enforces them.

## Results

The numbers below are for the starter app, built as the measure variant, which is shrunk with R8 under the keep rules of the release build ([Shipping](shipping.md)). The unshrunk column is the same app with code and resource shrinking off, measured the same way. The start rows are the median over ten starts from a stopped process, with the 95th percentile in brackets.

**Wear OS, emulator** (small round profile, Wear OS 5.1, API 35, arm64, Rhino):

| Metric                                 | Measured                | Unshrunk                | Budget on a watch |
| -------------------------------------- | ----------------------- | ----------------------- | ----------------- |
| `start.cold`                           | 143 ms (308 ms)         | 223 ms (271 ms)         | 2.0 s             |
| `Fully drawn`, as the system logs it   | 183 ms (362 ms)         | 267 ms (328 ms)         |                   |
| `start.engine`                         | 76 ms (112 ms)          | 139 ms (156 ms)         |                   |
| `start.bundle`                         | 68 ms (196 ms)          | 86 ms (132 ms)          |                   |
| `start.firstRender`                    | 0 ms (10 ms)            | 0 ms (2 ms)             |                   |
| `render.apply`, 201 renders            | p50 7.2 ms, p95 15.1 ms | p50 7.0 ms, p95 14.3 ms | 60 ms             |
| `action.roundTrip`, 200 actions        | p50 8.5 ms, p95 16.4 ms | p50 9.2 ms, p95 16.5 ms | 100 ms            |
| `mem.footprint` after the first render | 25.1 MB PSS             | 45.7 MB PSS             | 90 MB             |
| `mem.footprint` after render 200       | 29.4 MB PSS             | 49.1 MB PSS             |                   |
| `mem.footprint` after render 600       | 30.1 MB PSS             | 50.0 MB PSS             |                   |
| `mem.growth`                           | 0.75 MB (0.04–1.39 MB)  | 0.94 MB (0.91–1.29 MB)  | 2 MB              |
| `mem.engine` after the first render    | 3.9 MB Java heap in use | 4.9 MB Java heap in use |                   |
| `cpu.active`, 200 taps                 | 4.1 s of processor time | 4.4 s of processor time |                   |
| `cpu.idle`, 5 minutes                  | 20 ms                   | 40 ms                   | 1.5 s             |
| `size.app`, for the emulator's device  | 1,158,349 bytes         | 6,267,864 bytes         | 1.4 MB            |

The rows for render 200, render 600 and `mem.growth` are the median of three runs per build, with the range in brackets; the other rows come from one run. `mem.growth` is within its budget in every run of both builds. It varies from run to run by up to 1.4 MB in the shrunk build and 0.4 MB in the unshrunk build, so one run does not show a trend. In the first 200 renders the footprint rose about 4 MB (shrunk) and 3 MB (unshrunk) from the first render. The Java heap in use after a collection, which holds the engine and the shell, is 0.5 MB (shrunk) and 0.6 MB (unshrunk) higher after 620 taps than after the first render.

On watchOS the recorder takes no sample at render 200 or render 600, because the renders come from a person tapping. The watchOS script reports the first sample, the sample at the end of the sequence and the last progress sample, and `mem.growth` there is the end sample minus the first, over as many renders as were tapped.

At the first sample the shrunk app has 15 MB less of its APK mapped and 2.7 MB less native heap, 2.1 MB less Dalvik Other and 1.0 MB less Dalvik heap than the unshrunk app.

**Release bundle** (`size.bundle`, bytes, with the gzip size). Stage 1, which the watchOS shell and the Wear OS shell with QuickJS load: starter 23,242 (8,375), `examples/workouts` 28,497 (10,361), `examples/tempo` 76,533 (24,733). The ES5 form, which a Rhino shell loads: starter 31,069 (10,227), `examples/workouts` 42,234 (13,626), `examples/tempo` 107,620 (30,079).

Emulator timings are not compared with the watch budgets, and no budget for a start time or a round trip is replaced by them.
