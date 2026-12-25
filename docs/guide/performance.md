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

| Id              | What                                                                                                                                                                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mem.footprint` | watchOS: `phys_footprint` of the process. Wear OS: proportional set size (PSS) of the process, as the app reads it and as `dumpsys meminfo` reports it. On watchOS it leaves out memory that was freed and then used again, until the system counts it (see Results)    |
| `mem.dirty`     | watchOS: the written pages of all memory regions of the process, in memory or compressed. It includes freed memory from the moment it is used again                                                                                                                     |
| `mem.reusable`  | watchOS: the freed pages that the process still maps (`task_vm_info.reusable`). A fall of it together with a rise of `mem.footprint` is a correction of the count                                                                                                       |
| `mem.engine`    | the bytes in use in the QuickJS heap (`JS_ComputeMemoryUsage`); on Wear OS no value when the engine thread gives no reading                                                                                                                                             |
| `mem.growth`    | The memory after render 600 minus the memory after render 200. The first 200 renders are a warm-up. On Wear OS it is `mem.footprint`, and both samples follow a collection of the Java heap. On watchOS it is `mem.dirty`, in the samples after round trips 200 and 600 |
| `cpu.active`    | processor time (user plus system) over the scripted sequence                                                                                                                                                                                                            |
| `cpu.idle`      | processor time over 5 minutes on the first screen with the display on and no input                                                                                                                                                                                      |
| `size.bundle`   | bytes of the release bundle of an app, as `wear sync` writes it for a platform (bundled, minified), and its gzip size                                                                                                                                                   |
| `size.app`      | the download size of the app for one device configuration                                                                                                                                                                                                               |

The memory is sampled 5 seconds after the first render and when the app leaves the front. The samples after render 200 and render 600 on Wear OS are the exception: the recorder first collects the Java heap (`gc`, `runFinalization`, `gc`) on the thread that applies the render, and logs the time it took as `mem.collect_ms`. On watchOS counting the written pages takes 40 to 70 ms; the recorder does it when the render is done and leaves it out of `cpu.total`. The measurement records processor time, not energy.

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
node packages/cli/scripts/measure-wearos.mjs <project> [--serial <id>] [--runs 10] [--taps 620] [--cycle a,b] [--idle 300] [--samples-at 200,600,1000] [--apk <file>] [--aab <file>] [--profile] [--no-size] [--out <file>]
node packages/cli/scripts/measure-watchos.mjs <project> --device <name or id> [--runs 10] [--sequence <seconds>] [--archive <dir>] [--skip-build] [--out <file>]
```

Each writes one JSON file per run, with the device class, the OS version, the build variant, the app and every metric, to `.measurements/` of the checkout, which git ignores, or to the path given as the out option. The raw captures it read go in a folder beside the file.

`measure-wearos.mjs` runs on an emulator or a watch over adb. It builds the measure variant, or installs the APK named by the apk option. An app that adb installs is not compiled until the system does it in the background; with the profile option the script installs the baseline profile that the app carries and compiles the app with it first. The JSON file records the compilation state as `compiled`. The screen has to stay on, so the script raises the screen timeout for the run and puts it back at the end; the watch does not need its charger. Then it:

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
| `size.bundle`, starter                          | 34,400 bytes            | 34,400 bytes            |
| `size.bundle`, `examples/workouts`              | 34,300 bytes            | 34,300 bytes            |
| `size.bundle`, `examples/tempo`                 | 85,200 bytes            | 85,200 bytes            |
| `size.app` of the starter                       | 5 MB                    | 1.8 MB                  |
| `cpu.idle` over 5 minutes                       | 1.5 s of processor time | 1.5 s of processor time |

The budget of `size.app` on Wear OS was 1.4 MB while the shell drew with Compose for Wear OS 1.4 and its first Material library. With Compose for Wear OS 1.7 and Material 3 the starter is 1,473,261 bytes for a 32-bit watch and 1,502,036 bytes for a 64-bit one, most of it the code of the Compose libraries. The budget is the larger value plus 20 %.

The limits of `size.bundle` are enforced by `packages/cli/src/bundle-size.spec.ts`, for the script that the shells load. The other budgets are targets for a physical watch, and no test enforces them.

`packages/cli/src/engine-heap.spec.ts` reads `mem.engine` of the same three apps in QuickJS built for macOS, with the bootstrap of each shell and without its native side. It opens a screen and goes back 300 times, and holds each app to a limit on the first screen and to no growth between the 100th and the 300th time. CI runs it. `WEAR_HEAP_REPORT=1` prints the bytes and the processor time for each render, which has no limit, since it depends on the machine.

## Results

The numbers below are for the starter app, built as the measure variant, which is shrunk with R8 under the keep rules of the release build ([Shipping](shipping.md)). The unshrunk column is the same app with code and resource shrinking off, measured the same way. The start rows are the median over ten starts from a stopped process, with the 95th percentile in brackets.

**Wear OS, emulator** (small round profile, Wear OS 5.1, API 35, arm64, QuickJS):

| Metric                                 | Measured                      | Unshrunk                      | Budget on a watch |
| -------------------------------------- | ----------------------------- | ----------------------------- | ----------------- |
| `start.cold`                           | 108 ms (168 ms)               | 187 ms (204 ms)               | 2.0 s             |
| `Fully drawn`, as the system logs it   | 155 ms (289 ms)               | 229 ms (312 ms)               |                   |
| `start.engine`                         | 58 ms (104 ms)                | 99 ms (117 ms)                |                   |
| `start.bundle`                         | 3 ms (10 ms)                  | 3 ms (34 ms)                  |                   |
| `start.firstRender`                    | 49 ms (58 ms)                 | 82 ms (88 ms)                 |                   |
| `render.apply`, 621 renders            | p50 7.9 ms, p95 16.0 ms       | p50 8.5 ms, p95 16.0 ms       | 60 ms             |
| `action.roundTrip`, 620 actions        | p50 8.4 ms, p95 16.6 ms       | p50 9.2 ms, p95 16.5 ms       | 100 ms            |
| `mem.footprint` after the first render | 25.9 MB PSS                   | 46.0 MB PSS                   | 90 MB             |
| `mem.footprint` after render 200       | 28.61 MB PSS (28.56 to 28.63) | 47.93 MB PSS (47.89 to 47.97) |                   |
| `mem.footprint` after render 600       | 29.17 MB PSS (29.01 to 29.71) | 48.86 MB PSS (48.79 to 48.93) |                   |
| `mem.growth`                           | 0.54 MB (0.39 to 1.15 MB)     | 0.96 MB (0.82 to 0.99 MB)     | 2 MB              |
| `mem.engine` after the first render    | 0.21 MB in the QuickJS heap   | 0.21 MB in the QuickJS heap   |                   |
| `cpu.active`, 620 taps                 | 10.1 s of processor time      | 10.9 s of processor time      |                   |
| `cpu.idle`, 5 minutes                  | 40 ms                         | 50 ms                         | 1.5 s             |
| `size.app`, for the emulator's device  | 1,250,673 bytes               | 6,041,096 bytes               | 1.8 MB            |

The rows for render 200, render 600 and `mem.growth` are the median of three runs per build, with the range in brackets; `mem.growth` is the median of the three growths, not the difference of the two medians above it. The recorder collects the Java heap before those two samples; the collection took 12 to 29 ms on the thread that applies the render. The other rows come from one run of 620 taps without a collection before the samples. `cpu.active` covers 620 taps and is not comparable with a sequence of 200 taps. `mem.growth` is within its budget in each of the three runs with a collection, for both builds.

Without a collection, `mem.growth` ranged from -1.34 to 3.52 MB (shrunk) and from -0.37 to 5.40 MB (unshrunk) in three runs, and the PSS of the Java heap read between 2.5 and 5.9 MB at the 16 points of a 2,000-tap run, so a footprint taken without a collection can differ by about 3 MB from one reading to the next. In two runs of 2,000 taps of the shrunk build, read every 50 to 200 taps, the footprint without the Java heap rose 3.2 to 3.5 MB in the first 50 taps and 1.7 to 1.9 MB up to tap 1,000, and did not rise after that (0.2 and -0.1 MB between tap 1,000 and tap 2,000). The QuickJS heap was 212 kB after the first render and 217 kB after render 200 and after render 600, in every run.

On QuickJS the first render is applied after the bundle is evaluated, so `start.firstRender` is not 0 ms. The shrunk build starts in 108 ms against 187 ms for the unshrunk build; `start.engine` was 58 and 99 ms, and `start.firstRender` 49 and 82 ms. The two builds apply renders and answer actions at about the same speed. The shrunk build's download is 1,250,673 bytes and includes the engine's native library.

On watchOS the recorder prints a sample after every 20 round trips, so a sequence of 600 or more round trips without leaving the app holds the two samples of `mem.growth`, and the script writes it to the JSON file. It also reports the first sample, the sample at the end of the sequence and the last progress sample; the difference of the first and the last covers as many round trips as were tapped, with the warm-up included.

At the first sample the shrunk app has 14.5 MB less of its APK mapped, 2.0 MB less native heap, 1.9 MB less Dalvik Other and 1.6 MB less Dalvik heap than the unshrunk app.

The emulator table was measured before the move to Material 3. Its device now downloads 1,502,036 bytes.

**Release bundle** (`size.bundle`, bytes, with the gzip size). The same script goes to each shell: starter 28,659 (10,292), `examples/workouts` 34,216 (12,371), `examples/tempo` 82,528 (27,367). `WEAR_SIZE_REPORT=1 npx vitest run --project cli packages/cli/src/bundle-size.spec.ts` prints the sizes of a checkout.

Emulator timings are not compared with the watch budgets, and no budget for a start time or a round trip is replaced by them.

**Wear OS, watch** (Wear OS 7.1, API 37, armeabi-v7a, compiled with the baseline profile of the app, on battery):

| Metric                                  | Measured                | Budget |
| --------------------------------------- | ----------------------- | ------ |
| `start.cold`                            | 274 ms (303 ms)         | 2.0 s  |
| `start.cold`, `examples/tempo`          | 329 ms (440 ms)         | 3.0 s  |
| `Fully drawn`, as the system logs it    | 393 ms (434 ms)         |        |
| `start.engine`                          | 141 ms (151 ms)         |        |
| `start.bundle`                          | 36 ms (56 ms)           |        |
| `start.firstRender`                     | 97 ms (101 ms)          |        |
| `render.apply`, 621 renders             | p50 7.6 ms, p95 16.0 ms | 60 ms  |
| `action.roundTrip`, 620 actions         | p50 9.0 ms, p95 18.8 ms | 100 ms |
| `mem.footprint` after the first render  | 27.3 MB PSS             | 90 MB  |
| `mem.growth`                            | -0.6 MB                 | 2 MB   |
| `mem.engine` at the end of the sequence | 0.20 MB                 | 8 MB   |
| `cpu.idle`, 5 minutes                   | 170 ms                  | 1.5 s  |
| `size.app`                              | 1,473,261 bytes         | 1.8 MB |

**watchOS, watch** (watchOS 27.3, arm64, the `Measure` configuration, worn and on battery):

| Metric                                 | Measured                      | Budget |
| -------------------------------------- | ----------------------------- | ------ |
| `start.cold`                           | 247 ms (315 ms)               | 1.0 s  |
| `start.cold`, `examples/tempo`         | 308 ms (461 ms)               | 1.5 s  |
| `start.engine`                         | 227 ms (284 ms)               |        |
| `start.bundle`                         | 17 ms (84 ms)                 |        |
| `render.apply`, 619 renders            | p50 0.6 ms, p95 3.4 ms        | 30 ms  |
| `action.roundTrip`, 618 actions        | p50 2.5 ms, p95 8.3 ms        | 100 ms |
| `mem.footprint` after the first render | 16.2 MB                       | 40 MB  |
| `mem.dirty` after the first render     | 17.9 MB                       |        |
| `mem.growth`                           | 0.3 MB and 0.4 MB in two runs | 1 MB   |
| `mem.engine` after the first render    | 0.24 MB                       | 8 MB   |
| `cpu.idle`, 5 minutes                  | 308 ms                        | 1.5 s  |
| `size.app`                             | 2.7 MB                        | 5 MB   |

The taps came from a UI test that runs on the watch and taps the two screens of the starter in turn. For `mem.growth` a copy of the starter sent the same actions itself, 620 in each run, one every 1.1 and every 0.7 seconds. The written pages rose slowly in both, and when the app left the screen they were back at the level of round trip 20 (20.4 to 20.5 MB).

The footprint of a watchOS app can rise once by 2 to 3 MB at a moment when the app allocates nothing. The step is a correction by the system. Memory that the app frees leaves the footprint at once; when the app uses the same memory again, the footprint stays as it was, and the system adds the pages later, when it needs memory, for example because another app comes up. Three runs on the watch show it, in kilobytes:

| Before and after Settings and Maps are opened             | `mem.footprint` | written pages | freed pages |
| --------------------------------------------------------- | --------------- | ------------- | ----------- |
| 5 MB freed and used again by the app itself, first screen | +7,120          | +16           | 7,728 to 0  |
| the starter, first screen                                 | +1,968          | +16           | 2,640 to 48 |
| the starter, both screens drawn 30 times                  | +2,480          | 0             | 3,392 to 0  |

In the first of them the footprint had stayed at 16.2 MB for 20 seconds after the memory was in use again. Until the correction a footprint reads 2 to 3 MB low, the value after the first render included. `mem.growth` is therefore taken from `mem.dirty`, which the correction does not change: in one of the two runs of `mem.growth` it came between round trips 80 and 100, with the footprint up by 2.2 MB and the written pages by 0.1 MB.

Earlier runs of 620 round trips, with the footprint alone, gave a growth of 3.1, 0.2 and -0.1 MB, and 3.4 MB in a run that notifications interrupted: the step fell between round trips 200 and 600 in the first and the last of them.

`size.app` is the watch app in an unsigned release archive, with the code for arm64 and arm64_32; the store delivers one of the two.

Both watches are recent models, not the oldest generation that the release supports, so the budgets are not lowered to these values.
