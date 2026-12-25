import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { BRIDGE_FAILURES, WEAR_VERSIONS, formatFailure } from '@wearjs/core'
import { buildDeviceBundle } from './commands/sync'
import { engineSources } from './native-build'
import { getPlatformDefinition } from './platforms'
import { capabilitySetting } from './platforms/shell-constants'
import { COMMANDS_DIR, CONSOLE_EVENTS_PREFIX, DEV_ENV } from './platforms/watchos-devchannel'
import { workspacePlugins } from '../test/workspace-plugins'

/**
 * The watchOS shell runtime executed on the Mac: the generated
 * `WearRuntime.swift`, its render model, the shim and the vendored QuickJS,
 * built for macOS against a `WatchKit` module that holds only the symbols the
 * sources use. A harness creates the render model and the runtime as the app
 * does, with `bootstrap.js` and `app/app.js` beside the executable, where
 * `Bundle.main` finds them, and prints each render payload the model receives
 * and each tap it sends; the runtime prints its own lines. The script is an
 * app bundled by the CLI's device bundle function.
 *
 * The build defines DEBUG, so the runtime prints the script's console lines
 * and its errors. Elsewhere than macOS, or without Xcode, the cases are
 * skipped.
 */

const root = path.resolve(__dirname, '../../..')

/** Why the native build cannot run here, or undefined when it can. */
const unavailable = (): string | undefined => {
  if (process.platform !== 'darwin') return 'needs macOS'
  for (const tool of ['clang', 'swiftc']) {
    if (spawnSync('xcrun', ['--find', tool], { stdio: 'ignore' }).status !== 0) {
      return `needs Xcode (xcrun --find ${tool} failed)`
    }
  }
  return undefined
}

const reason = unavailable()
const runIt = reason === undefined ? it : it.skip
const named = (title: string): string =>
  reason === undefined ? title : `${title} (skipped: ${reason})`

/** The `WatchKit` symbols the runtime and the development channel use, and nothing else. */
const WATCHKIT_STUB = String.raw`import Foundation

public enum WKHapticType: Int {
  case notification, directionUp, directionDown, success, failure, retry, start, stop, click
}

public final class WKInterfaceDevice {
  private static let device = WKInterfaceDevice()
  public static func current() -> WKInterfaceDevice { device }
  public let name = "Mac"
  public func play(_ type: WKHapticType) {}
}

public final class WKApplication {
  public static let didBecomeActiveNotification = Notification.Name("WKApplicationDidBecomeActiveNotification")
  public static let willResignActiveNotification = Notification.Name("WKApplicationWillResignActiveNotification")
}
`

/**
 * What the macOS SDK lacks or keeps elsewhere. Declarations of this module
 * take the place of the imported ones of the same name:
 * `performExpiringActivity` is unavailable on macOS, and the Storage plugin's
 * `UserDefaults.standard` is a defaults file in the temporary directory, as
 * the standard defaults of a bare executable would stay in the user's
 * preferences after the run.
 */
const HOST_SHIMS = String.raw`import Foundation

let hostDefaultsPath = ProcessInfo.processInfo.environment["WEAR_HOST_DEFAULTS"]!
let hostDefaults = UserDefaults(suiteName: hostDefaultsPath)!

extension UserDefaults {
  static var standard: UserDefaults { hostDefaults }
}

extension ProcessInfo {
  func performExpiringActivity(withReason reason: String, using block: @escaping @Sendable (Bool) -> Void) {
    block(false)
  }
}
`

/**
 * The harness: the render model and the runtime made as the app makes them.
 * The first payload's "Start" button is tapped through the model, as the view
 * taps it. Ends when a screen titled "done" arrives, two seconds after the
 * model records a protocol mismatch, or after the time limit given as its
 * first argument.
 *
 * With "reload" as its second argument it runs a development reload instead:
 * the first screen's "Open" button is tapped, and once a "detail" screen
 * arrives the script is replaced (restartScript, as the dev channel does) by
 * `app/next.js` when the run has one, else by the same bundle. After the new
 * script's first render the app leaves the front (inactive, then
 * background). The snapshot saved for a relaunch is then taken as a launch
 * takes it and printed, and the harness ends. With "reload-keep" the reload
 * is the one of a test run (keepSnapshot), and the snapshot is taken and
 * printed at the new script's first render.
 *
 * With "open" it runs open requests: one submitted to the holder (WearOpen)
 * before the runtime exists, which the runtime offers before the app script
 * runs, and, once its screen is drawn and the app has left the front and come
 * back, one submitted while the script runs,
 * which the script takes with Ui.takeOpen. The harness ends at the second
 * request's screen.
 *
 * Its third and fourth arguments, when given, are the engine limits of the
 * run (wear_set_limits): the time of one entry in milliseconds and the heap
 * in megabytes.
 */
const HARNESS = String.raw`import Combine
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

let limit = Double(CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "") ?? 60
let mode = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "tap"
// The engine limits of the run, set before the runtime creates its engine:
// the time of one entry in milliseconds and the heap in megabytes. 0 keeps
// the shim's default.
let evalLimitMs = UInt64(CommandLine.arguments.count > 3 ? CommandLine.arguments[3] : "") ?? 0
let memoryLimitMb = Int(CommandLine.arguments.count > 4 ? CommandLine.arguments[4] : "") ?? 0
wear_set_limits(evalLimitMs * 1_000_000, memoryLimitMb * 1024 * 1024)
let model = RenderModel()
var tapped = false
var reloadStage = 0

func json(_ value: [String: Any]) -> String {
  let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .withoutEscapingSlashes])
  return String(decoding: data, as: UTF8.self)
}

func finish(_ status: Int32) -> Never {
  // The development channel writes its lines from a queue of its own.
  usleep(200_000)
  hostDefaults.removePersistentDomain(forName: hostDefaultsPath)
  print("[host] exit \(status)")
  exit(status)
}

/// The steps of the reload mode, one per render; main thread.
func reloadStep(title: String, buttons: [[String: String]], renderId: Int) {
  switch reloadStage {
  case 0:
    guard let open = buttons.first(where: { $0["label"] == "Open" }), let handler = open["onTap"] else { return }
    reloadStage = 1
    model.send(handlerId: handler, renderId: renderId)
  case 1:
    guard title.hasPrefix("detail") else { return }
    reloadStage = 2
    let url = Bundle.main.url(forResource: "next", withExtension: "js", subdirectory: "app")
      ?? Bundle.main.url(forResource: "app", withExtension: "js", subdirectory: "app")!
    let source = try! String(contentsOf: url, encoding: .utf8)
    print("[host reload]")
    WearRuntime.shared!.restartScript(source, build: "2", keepSnapshot: mode == "reload-keep")
  case 2:
    reloadStage = 3
    if mode == "reload-keep" {
      // The snapshot the old script saved when the reload paused it.
      let restored = WearSnapshotFile.standard().take(
        now: Date(), version: WearSnapshot.appVersion(), build: WearSnapshot.appBuild())
      print("[host snapshot] \(restored?.snapshot ?? "null")")
      finish(0)
    }
    // Each report returns once the JS thread has handled it (performExpiringActivity, HostShims.swift).
    model.reportPhase("inactive")
    model.reportPhase("background")
    let file = WearSnapshotFile.standard()
    print("[host snapshot file] \(file.url.path)")
    let restored = file.take(now: Date(), version: WearSnapshot.appVersion(), build: WearSnapshot.appBuild())
    print("[host snapshot] \(restored?.snapshot ?? "null")")
    finish(0)
  default:
    break
  }
}

/// The dim mode: the reports the app's view makes (WearScreen), in turn: the
/// phase before the reduced luminance, the screen on again, the reduced
/// luminance while the scene phase stays active, a move to the background
/// while dimmed (a workout), and on again. Main thread.
func dimSteps() {
  let steps: [(String, Bool)] = [
    ("inactive", false), ("inactive", true), ("active", false),
    ("active", true), ("background", true), ("active", false),
  ]
  for (phase, dimmed) in steps {
    model.report(WearScreenState(phase: phase, dimmed: dimmed))
    print("[host dim] \(phase) \(dimmed) \(model.dimmedUpdates)")
  }
  DispatchQueue.main.asyncAfter(deadline: .now() + 1) { finish(0) }
}

var dimStarted = false

/// The dim-channel mode: the development channel's display instruction, as
/// the Mac writes it into the app's commands folder (console transport): the
/// screen dims, then comes on again. Main thread.
func dimByChannel() {
  let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("${COMMANDS_DIR}", isDirectory: true)
  try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  let write = { (name: String, state: String) in
    try? Data("[{\"channel\":\"display\",\"state\":\"\(state)\"}]".utf8)
      .write(to: folder.appendingPathComponent(name))
  }
  write("0001.json", "dimmed")
  DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
    print("[host channel] dimmed \(model.forcedDimmed)")
    write("0002.json", "on")
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
      print("[host channel] dimmed \(model.forcedDimmed)")
      finish(0)
    }
  }
}

let renders = model.$payload.sink { payload in
  guard let payload = payload else { return }
  if mode == "dim" {
    if !dimStarted {
      dimStarted = true
      DispatchQueue.main.async { dimSteps() }
    }
    return
  }
  if mode == "dim-channel" {
    if !dimStarted {
      dimStarted = true
      DispatchQueue.main.async { dimByChannel() }
    }
    return
  }
  var buttons: [[String: String]] = []
  for entry in payload.screen.body {
    if case let .button(label, onTap, _, _, _, _) = entry.node {
      buttons.append(["label": label, "onTap": onTap])
    }
  }
  let summary: [String: Any] = [
    "renderId": payload.renderId, "depth": payload.depth,
    "title": payload.screen.title ?? "", "buttons": buttons,
  ]
  print("[host render] \(json(summary))")
  if mode == "open" {
    let title = payload.screen.title ?? ""
    DispatchQueue.main.async {
      if title == "detail launch" {
        // The app leaves the front and comes back: the launch is over, so the
        // next request is one while the app runs.
        model.reportPhase("inactive")
        model.reportPhase("active")
        WearOpen.shared.submit(source: "test", route: "detail", params: ["from": "running"], detail: ["n": 2])
      } else if title == "detail running" {
        finish(0)
      }
    }
    return
  }
  if mode.hasPrefix("reload") {
    let title = payload.screen.title ?? ""
    let renderId = payload.renderId
    DispatchQueue.main.async { reloadStep(title: title, buttons: buttons, renderId: renderId) }
    return
  }
  if !tapped, let start = buttons.first(where: { $0["label"] == "Start" }), let handler = start["onTap"] {
    tapped = true
    print("[host tap] \(json(["handlerId": handler, "renderId": payload.renderId]))")
    model.send(handlerId: handler, renderId: payload.renderId)
  }
  if payload.screen.title == "done" {
    DispatchQueue.main.async {
      // Leaving the front prints the measure build's summaries and takes its second sample.
      model.reportPhase("background")
      finish(0)
    }
  }
}

let mismatches = model.$incompatibleProtocol.sink { name in
  guard let name = name else { return }
  print("[host incompatible] \(json(["protocol": name, "text": model.mismatchText]))")
  DispatchQueue.main.asyncAfter(deadline: .now() + 2) { finish(0) }
}

DispatchQueue.main.asyncAfter(deadline: .now() + limit) {
  print("[host] timeout")
  finish(3)
}

// WearJsThread.sync with a job whose autorelease pool takes a tenth of a
// second to empty: the thread still holds the job when the caller is woken.
final class HostSlowToRelease: NSObject {
  deinit { usleep(100_000) }
}
do {
  let thread = WearJsThread(name: "host-sync")
  var ran = 0
  for _ in 0..<3 {
    thread.sync {
      _ = Unmanaged.passRetained(HostSlowToRelease()).autorelease()
      ran += 1
    }
  }
  print("[host sync] \(ran)")
}

// The recorder alone, on a clock that advances 2 ms per read: every 20th action
// round trip prints the summaries so far and one sample, and a round trip
// that is not 20th prints none.
do {
  var ticks: UInt64 = 0
  var written: [String] = []
  // What the recorder leaves for after the render, run between two round trips.
  var waiting: [() -> Void] = []
  let recorder = WearMeasure(
    clock: { ticks += 2_000_000; return ticks }, processStart: 0,
    write: { written.append($0) },
    sample: { done in done(WearMeasure.Sample(footprintKilobytes: 11, dirtyKilobytes: 12, reusableKilobytes: 13, engineKilobytes: 22, cpuMilliseconds: 33)) },
    afterRender: { work in waiting.append(work) })
  for round in 1...41 {
    recorder.observe(.renderApply, .begin, UInt64(round))
    recorder.observe(.renderApply, .end, UInt64(round))
    recorder.observe(.actionRoundTrip, .begin, UInt64(1000 + round))
    recorder.observe(.actionRoundTrip, .end, UInt64(1000 + round))
    if round == 20 { print("[host measure] during render 20 lines \(written.count)") }
    for work in waiting { work() }
    waiting = []
    if round == 19 || round == 20 || round == 21 || round == 40 { print("[host measure] round \(round) lines \(written.count)") }
  }
  for line in written { print("[host measure] \(line)") }
}

// The written pages follow memory that is freed and then used again. The pages
// are freed the way the allocator does it, and used again without telling the system.
do {
  let length = 8 << 20
  let area = mmap(nil, length, PROT_READ | PROT_WRITE, MAP_ANON | MAP_PRIVATE, -1, 0)!
  let before = WearMeasure.dirtyKilobytes()
  memset(area, 1, length)
  let written = WearMeasure.dirtyKilobytes()
  let freed = madvise(area, length, MADV_FREE_REUSABLE)
  let after = WearMeasure.dirtyKilobytes()
  memset(area, 2, length)
  let again = WearMeasure.dirtyKilobytes()
  munmap(area, length)
  print("[host pages] \(freed) \(written - before) \(after - before) \(again - before)")
}

// The intervals the shell marks, in the order they are begun and ended.
WearPerf.observer = { interval, event, _ in print("[host perf] \(interval.rawValue) \(event)") }
WearPerf.launch()
if mode == "open" {
  WearOpen.shared.submit(source: "test", route: "detail", params: ["from": "launch"], detail: ["n": 1])
}
model.startRuntimeIfNeeded()
model.reportPhase("active")
dispatchMain()
`

/** Text that must arrive unchanged: a quote, a backslash, U+2028, an emoji and a newline. */
const TEXT = 'quote " backslash \\ separator \u2028 emoji \u{1F600} newline \n end'

/** A string literal of `text` that holds ASCII only. */
const asciiLiteral = (text: string): string =>
  JSON.stringify(text).replace(
    /[^\x20-\x7e]/g,
    char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )

/** The app the harness runs. Each case reports one RESULT line through the console. */
const APP = String.raw`
import { createBridgePlugin, getBridgeInfo } from '@wearjs/core'
import { defineApp, WButton, WScreen } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'
import { PhoneLink } from '@wearjs/plugin-phone-link'

const TEXT = ${asciiLiteral(TEXT)}

const report = (name, value) => console.log('RESULT ' + JSON.stringify({ name, value }))
const settle = promise =>
  promise.then(
    value => ({ value: value === undefined ? null : value }),
    error => ({ error: { code: error.code, message: error.message } }),
  )

async function cases() {
  console.debug('level debug', 1)
  console.info('level info')
  console.warn('level warn')
  console.error('level error')
  report('bridgeInfo', getBridgeInfo())

  const storage = []
  await Storage.set({ key: 'plain', value: 'a value' })
  storage.push(await Storage.get({ key: 'plain' }))
  await Storage.set({ key: 'other', value: 'kept until clear' })
  await Storage.remove({ key: 'plain' })
  storage.push(await Storage.get({ key: 'plain' }))
  storage.push(await Storage.get({ key: 'other' }))
  await Storage.clear()
  storage.push(await Storage.get({ key: 'other' }))
  report('storage', storage)

  report('disabled', await settle(PhoneLink.isReachable()))
  report('notImplemented', await settle(createBridgePlugin('Nowhere').call('ping')))

  await Storage.set({ key: 'text', value: TEXT })
  const text = (await Storage.get({ key: 'text' })).value
  report('text', { same: text === TEXT, value: text })

  let answered = 0
  for (let i = 0; i < 300; i++) {
    if ((await Storage.get({ key: 'text' })).value === TEXT) answered++
  }
  report('manyCalls', answered)
  await Storage.clear()

  setTimeout(() => {
    report('timerFired', true)
    app.setState({ phase: 'timer' })
    Promise.reject(new Error('left without a handler'))
    setTimeout(() => app.setState({ phase: 'done' }), 10)
  }, 10)
}

const app = defineApp({
  state: { phase: 'start' },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: state.phase,
        body: [
          WButton({
            label: 'Start',
            onTap: () => {
              app.setState({ phase: 'tapped' })
              cases().catch(error => report('failed', String(error)))
            },
          }),
        ],
      }),
  },
})
app.start()
`

/**
 * An app whose tap starts a promise chain that queues its next link without
 * end (the callback does not return the promise), and arms a timer for the
 * next entry, which reports the links run so far, queues a job that reports
 * them again, and renders the screen titled "done".
 */
const CHAIN_APP = String.raw`
import { defineApp, WButton, WScreen } from '@wearjs/ui'

let links = 0
function again() {
  links++
  Promise.resolve().then(again)
}
const report = (name, value) => console.log('RESULT ' + JSON.stringify({ name, value }))

const app = defineApp({
  state: { phase: 'start' },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: state.phase,
        body: [
          WButton({
            label: 'Start',
            onTap: () => {
              again()
              setTimeout(() => {
                report('nextEntry', links)
                Promise.resolve().then(() => report('nextEntryJob', links))
                app.setState({ phase: 'done' })
              }, 0)
            },
          }),
        ],
      }),
  },
})
app.start()
`

/**
 * An app whose tap fills about 16 MB of the engine's heap with arrays and
 * reports how many it made, or the error that stopped it, and then renders the
 * screen titled "done".
 */
const MEMORY_APP = String.raw`
import { defineApp, WButton, WScreen } from '@wearjs/ui'

const report = (name, value) => console.log('RESULT ' + JSON.stringify({ name, value }))

const app = defineApp({
  state: { phase: 'start' },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: state.phase,
        body: [
          WButton({
            label: 'Start',
            onTap: () => {
              try {
                const kept = []
                for (let i = 0; i < 16; i++) kept.push(new Array(65536).fill(i))
                report('allocation', kept.length)
              } catch (error) {
                report('allocation', String(error))
              }
              app.setState({ phase: 'done' })
            },
          }),
        ],
      }),
  },
})
app.start()
`

/**
 * An app that runs out of the engine's heap inside promise jobs, in three
 * entries of their own. A chain of promises in which each one waits for the
 * next fills the heap; the engine may throw null instead of its error there,
 * when it cannot allocate the error object. A job that fills it with arrays
 * rejects its promise with the engine's error. A job that rejects with null,
 * with the heap free again, is the script's own value. Then the screen is
 * titled "done".
 */
const MEMORY_JOBS_APP = String.raw`
import { defineApp, WButton, WScreen } from '@wearjs/ui'

let links = 0
function again() {
  links++
  return Promise.resolve().then(again)
}
const report = (name, value) => console.log('RESULT ' + JSON.stringify({ name, value }))

const app = defineApp({
  state: { phase: 'start' },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: state.phase,
        body: [
          WButton({
            label: 'Start',
            onTap: () => {
              again()
              setTimeout(() => {
                report('chain', links > 100)
                Promise.resolve().then(() => {
                  const kept = []
                  for (let i = 0; i < 16; i++) kept.push(new Array(65536).fill(i))
                })
                setTimeout(() => {
                  Promise.reject(null)
                  setTimeout(() => app.setState({ phase: 'done' }), 0)
                }, 0)
              }, 0)
            },
          }),
        ],
      }),
  },
})
app.start()
`

/**
 * An app that sends a render of another schema version through the bridge,
 * then makes a Storage call and reports whether it is answered within half a
 * second. Timers and the console are not bridge requests, so the report
 * still arrives.
 */
const MISMATCH_APP = String.raw`
import { getBridge } from '@wearjs/core'
import { SCHEMA_VERSION } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'

const report = (name, value) => console.log('RESULT ' + JSON.stringify({ name, value }))
const within = (promise, ms) =>
  Promise.race([
    promise.then(() => 'answered', error => 'rejected ' + error.code),
    new Promise(resolve => setTimeout(() => resolve('unanswered'), ms)),
  ])

const render = {
  version: SCHEMA_VERSION + 1,
  screen: { type: 'screen', title: 'other schema', body: [] },
  canGoBack: false,
  renderId: 1,
  depth: 0,
}
within(getBridge().call('Ui', 'render', render), 500)
  .then(outcome => {
    report('render', outcome)
    return within(Storage.get({ key: 'after' }), 500)
  })
  .then(outcome => report('afterMismatch', outcome))
`

/** The app of the dim mode: each app hook reports its phase, onDim also how often the screen is drawn. */
const DIM_APP = String.raw`
import { defineApp, WScreen, WText } from '@wearjs/ui'

const report = (name, value) => console.log('RESULT ' + JSON.stringify({ name, value }))

defineApp({
  state: {},
  onDim: ({ phase }, details) => report('dim', phase + ' ' + details.updates),
  onWake: ({ phase }) => report('wake', phase),
  onPause: ({ phase }) => report('pause', phase),
  onResume: ({ phase }) => report('resume', phase),
  screens: { home: () => WScreen({ title: 'dim', body: [WText('dim')] }) },
}).start()
`

/**
 * The app of the reload mode: it keeps a snapshot for a relaunch, reports
 * when it starts and each onPause, and has a second screen that its "Open"
 * button pushes, titled with its parameter and the state. `SCREEN` names that
 * screen: a build that renames it can no longer restore a stack that holds it.
 */
const reloadApp = (screen: string): string => String.raw`
import { defineApp, WButton, WScreen, WText } from '@wearjs/ui'

const report = (name, value) => console.log('RESULT ' + JSON.stringify({ name, value }))
const SCREEN = '${screen}'

const app = defineApp({
  state: { opened: 0 },
  restore: true,
  onPause: ({ phase }) => report('pause', phase),
  screens: {
    home: ({ navigate, set, state }) =>
      WScreen({
        title: 'home',
        body: [
          WButton({
            label: 'Open',
            onTap: () => {
              set({ opened: state.opened + 1 })
              navigate(SCREEN, { from: 'home' })
            },
          }),
        ],
      }),
    [SCREEN]: ({ params, state }) =>
      WScreen({ title: 'detail ' + params.from + ' ' + state.opened, body: [WText('second level')] }),
  },
})
report('started', SCREEN)
app.start()
`

/**
 * The app of the open mode: a screen that accepts open requests, titled with
 * the request's param, and a report of each request the app takes.
 */
const OPEN_APP = String.raw`
import { defineApp, WScreen, WText } from '@wearjs/ui'

const report = (name, value) => console.log('RESULT ' + JSON.stringify({ name, value }))

defineApp({
  state: {},
  onOpen: request => {
    report('open', request.source + ' ' + request.route + ' ' + request.launch + ' ' + JSON.stringify(request.detail))
  },
  screens: {
    home: () => WScreen({ title: 'home', body: [WText('home')] }),
    detail: {
      render: ({ params }) => WScreen({ title: 'detail ' + params.from, body: [WText('detail')] }),
      open: raw => (typeof raw.from === 'string' ? { from: raw.from } : undefined),
    },
  },
}).start()
`

/** Copies a package's sources into the project's node_modules, as typescript-entry.spec.ts does. */
const stagePackage = (project: string, name: string, from: string): void => {
  const target = path.join(project, 'node_modules', '@wearjs', name)
  fs.cpSync(path.join(root, 'packages', from, 'src'), target, {
    recursive: true,
    filter: source => !/\.(spec|type-test)\.ts$/.test(source),
  })
  fs.writeFileSync(
    path.join(target, 'package.json'),
    JSON.stringify({ name: `@wearjs/${name}`, version: '0.0.0', main: 'index.ts' }),
  )
}

/**
 * The generated watchOS sources the harness is built from, with the plugin
 * registry and the registration file of each plugin it lists
 * (`Wear<Name>Plugin.swift`).
 */
const isPluginFile = (name: string): boolean => /^Wear[A-Za-z0-9]+Plugin\.swift$/.test(name)

const SWIFT_SOURCES = [
  'WearRuntime.swift',
  'WearPlugins.swift',
  'RenderModel.swift',
  'RenderTree.swift',
  'WearPolicy.swift',
  'WearBridgeTypes.swift',
  'WearGenerated.swift',
  'WearSnapshot.swift',
  'WearOpen.swift',
  'WearPerf.swift',
  'WearMeasure.swift',
  'WearDevChannel.swift',
  'WearShellFingerprint.swift',
  'AppPlugins.swift',
]

const xcrun = (args: string[], cwd: string): void => {
  const run = spawnSync('xcrun', args, { cwd, encoding: 'utf8', timeout: 240_000 })
  if (run.status !== 0) {
    throw new Error(`xcrun ${args.slice(0, 3).join(' ')} failed:\n${run.stderr}${run.stdout}`)
  }
}

interface Run {
  lines: string[]
  status: number | null
}

/** The engine limits of a run; the shim's defaults where absent. */
interface HostLimits {
  evalMs?: number
  memoryMb?: number
}

describe('watchos runtime executed on the host', () => {
  let dir = ''
  let host: Run = { lines: [], status: null }
  let lowered: Run = { lines: [], status: null }
  let mismatch: Run = { lines: [], status: null }
  let opened: Run = { lines: [], status: null }
  let reload: Run = { lines: [], status: null }
  let dim: Run = { lines: [], status: null }
  let dimChannel: Run = { lines: [], status: null }
  let reloadRenamed: Run = { lines: [], status: null }
  let brokenReload: Run = { lines: [], status: null }
  let brokenLaunch: Run = { lines: [], status: null }
  let bridgeMismatch: Run = { lines: [], status: null }
  let reloadKept: Run = { lines: [], status: null }
  let memoryDefault: Run = { lines: [], status: null }
  let memoryLowered: Run = { lines: [], status: null }
  let memoryJobs: Run = { lines: [], status: null }
  let thrownSymbol: Run = { lines: [], status: null }
  let thrownObject: Run = { lines: [], status: null }
  let limitMessage = ''

  beforeAll(() => {
    if (reason !== undefined) return
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-runtime-host-')))
    const src = path.join(dir, 'src')
    const quickjs = path.join(dir, 'quickjs')
    const stub = path.join(dir, 'stub')
    const objects = path.join(dir, 'objects')
    const shims = path.join(dir, 'shims')
    for (const folder of [src, quickjs, stub, objects, shims, path.join(dir, 'home')]) {
      fs.mkdirSync(folder, { recursive: true })
    }

    const files = getPlatformDefinition('watchos').generate({
      plugins: workspacePlugins(),
      projectDir: '/p',
      platformDir: '/p/platforms/watchos',
      config: { appId: 'com.example.a', appName: 'A', appDir: 'app' },
    })
    let bootstrap = ''
    const swiftSources = [...SWIFT_SOURCES]
    for (const file of files) {
      const name = path.basename(file.path)
      if (file.path.startsWith('Vendor/quickjs/')) {
        fs.writeFileSync(path.join(quickjs, name), file.content)
      } else if (isPluginFile(name)) {
        fs.writeFileSync(path.join(src, name), file.content)
        swiftSources.push(name)
      } else if (
        SWIFT_SOURCES.includes(name) ||
        ['WearShim.c', 'WearShim.h', 'WearBridging.h', 'WearQuickJS.c'].includes(name)
      ) {
        fs.writeFileSync(path.join(src, name), file.content)
        if (name === 'WearShim.c') {
          limitMessage = /#define WEAR_EVAL_LIMIT_MESSAGE "([^"]+)"/.exec(
            file.content.toString(),
          )![1]
        }
      } else if (file.path === 'Resources/bootstrap.js') {
        bootstrap = file.content.toString()
      }
    }

    // The apps, bundled from the package sources by the CLI's device bundle function.
    const project = path.join(dir, 'project')
    fs.mkdirSync(project)
    stagePackage(project, 'core', 'core')
    stagePackage(project, 'wearx', 'wearx')
    stagePackage(project, 'ui', 'ui')
    stagePackage(project, 'plugin-storage', 'plugins/storage')
    stagePackage(project, 'plugin-phone-link', 'plugins/phone-link')
    const bundle = (name: string, source: string): string => {
      const entry = path.join(project, name)
      fs.writeFileSync(entry, source)
      return buildDeviceBundle(project, { entry })
    }

    // WatchKit: a static library and its module.
    fs.writeFileSync(path.join(stub, 'WatchKit.swift'), WATCHKIT_STUB)
    xcrun(
      [
        '-sdk',
        'macosx',
        'swiftc',
        '-parse-as-library',
        '-module-name',
        'WatchKit',
        '-emit-module',
        '-emit-module-path',
        path.join(stub, 'WatchKit.swiftmodule'),
        '-emit-library',
        '-static',
        'WatchKit.swift',
        '-o',
        path.join(stub, 'libWatchKit.a'),
      ],
      stub,
    )

    // The engine, unoptimised, as a debug build compiles it (quickjs.c through
    // the wrapper WearQuickJS.c), and the shim. A run lowers its limits at run
    // time (wear_set_limits).
    const version = fs.readFileSync(path.join(quickjs, 'VERSION'), 'utf8').trim()
    const cFlags = [
      '-O0',
      '-w',
      `-DCONFIG_VERSION="${version}"`,
      '-D_GNU_SOURCE',
      '-DWEAR_MEASURE',
      '-I',
      quickjs,
    ]
    xcrun(['clang', '-c', ...cFlags, ...engineSources(quickjs, src)], objects)
    const shimObject = path.join(shims, 'WearShim.o')
    xcrun(['clang', '-c', ...cFlags, path.join(src, 'WearShim.c'), '-o', shimObject], dir)

    // The runtime, the harness and its shims, as a DEBUG build: one object.
    fs.writeFileSync(path.join(src, 'HostShims.swift'), HOST_SHIMS)
    fs.writeFileSync(path.join(src, 'main.swift'), HARNESS)
    const swiftObject = path.join(dir, 'RuntimeHost.o')
    xcrun(
      [
        '-sdk',
        'macosx',
        'swiftc',
        '-c',
        '-wmo',
        '-Onone',
        '-D',
        'DEBUG',
        '-D',
        'WEAR_MEASURE',
        '-module-name',
        'RuntimeHost',
        '-import-objc-header',
        path.join(src, 'WearBridging.h'),
        '-I',
        src,
        '-I',
        stub,
        ...[...swiftSources, 'HostShims.swift', 'main.swift'].map(name => path.join(src, name)),
        '-o',
        swiftObject,
      ],
      dir,
    )
    const engineObjects = fs.readdirSync(objects).map(name => path.join(objects, name))

    /**
     * Links the harness into `folder`, beside bootstrap.js and app/app.js (and
     * app/next.js, the bundle a reload loads, when given), and runs it in
     * `mode` ("tap" or "reload") with the engine `limits` (the shim's
     * defaults where none is given).
     */
    const runHost = (
      folder: string,
      limits: HostLimits,
      appBundle: string,
      limit: number,
      mode = 'tap',
      nextBundle?: string,
      channelEnv: Record<string, string> = {},
    ): Run => {
      fs.mkdirSync(path.join(folder, 'app'), { recursive: true })
      fs.writeFileSync(path.join(folder, 'bootstrap.js'), bootstrap)
      fs.writeFileSync(path.join(folder, 'app', 'app.js'), appBundle)
      if (nextBundle !== undefined)
        fs.writeFileSync(path.join(folder, 'app', 'next.js'), nextBundle)
      const binary = path.join(folder, 'wear-runtime-host')
      xcrun(
        [
          '-sdk',
          'macosx',
          'swiftc',
          swiftObject,
          shimObject,
          ...engineObjects,
          '-L',
          stub,
          '-lWatchKit',
          '-o',
          binary,
        ],
        dir,
      )
      const run = spawnSync(
        binary,
        [String(limit), mode, String(limits.evalMs ?? 0), String(limits.memoryMb ?? 0)],
        {
          cwd: dir,
          encoding: 'utf8',
          timeout: (limit + 30) * 1000,
          // Without WEAR_DEV_* variables (channelEnv) the development channel
          // stays off. The home folder, where the snapshot file goes, is in the
          // temporary directory.
          env: {
            PATH: process.env.PATH ?? '/usr/bin:/bin',
            HOME: path.join(dir, 'home'),
            CFFIXED_USER_HOME: path.join(dir, 'home'),
            TMPDIR: path.join(dir, 'home'),
            WEAR_HOST_DEFAULTS: path.join(dir, 'defaults.plist'),
            ...channelEnv,
          },
        },
      )
      return { lines: `${run.stdout}${run.stderr}`.split('\n'), status: run.status }
    }

    host = runHost(path.join(dir, 'run'), {}, bundle('app.js', APP), 60)
    lowered = runHost(path.join(dir, 'lowered'), { evalMs: 200 }, bundle('chain.js', CHAIN_APP), 30)
    memoryDefault = runHost(path.join(dir, 'memory'), {}, bundle('memory.js', MEMORY_APP), 30)
    memoryLowered = runHost(
      path.join(dir, 'memory-lowered'),
      { memoryMb: 8 },
      bundle('memory.js', MEMORY_APP),
      30,
    )
    memoryJobs = runHost(
      path.join(dir, 'memory-jobs'),
      { memoryMb: 8 },
      bundle('memory-jobs.js', MEMORY_JOBS_APP),
      30,
    )
    mismatch = runHost(path.join(dir, 'mismatch'), {}, bundle('mismatch.js', MISMATCH_APP), 30)
    opened = runHost(path.join(dir, 'open'), {}, bundle('open.js', OPEN_APP), 30, 'open')
    dim = runHost(path.join(dir, 'dim'), {}, bundle('dim.js', DIM_APP), 30, 'dim')
    dimChannel = runHost(
      path.join(dir, 'dim-channel'),
      {},
      bundle('dim.js', DIM_APP),
      30,
      'dim-channel',
      undefined,
      { [DEV_ENV.transport]: 'console', [DEV_ENV.client]: 'host' },
    )
    reload = runHost(
      path.join(dir, 'reload'),
      {},
      bundle('reload.js', reloadApp('detail')),
      30,
      'reload',
    )
    reloadRenamed = runHost(
      path.join(dir, 'reload-renamed'),
      {},
      bundle('reload.js', reloadApp('detail')),
      30,
      'reload',
      bundle('renamed.js', reloadApp('renamed')),
    )
    reloadKept = runHost(
      path.join(dir, 'reload-kept'),
      {},
      bundle('reload.js', reloadApp('detail')),
      30,
      'reload-keep',
    )
    // With the development channel on its console transport, whose events
    // are lines on standard output.
    const consoleChannel = { [DEV_ENV.transport]: 'console', [DEV_ENV.client]: 'host' }
    brokenReload = runHost(
      path.join(dir, 'broken-reload'),
      {},
      bundle(
        'timer.js',
        `${reloadApp('detail')}\nsetTimeout(() => { throw new Error('thrown by a timer') }, 0)\n`,
      ),
      30,
      'reload',
      "throw new Error('broken build')\n",
      consoleChannel,
    )
    brokenLaunch = runHost(
      path.join(dir, 'broken-launch'),
      {},
      "throw new Error('broken at load')\n",
      4,
      'tap',
      undefined,
      consoleChannel,
    )
    // Values thrown at load that have no text: a symbol, and an object whose
    // conversion to text throws.
    thrownSymbol = runHost(
      path.join(dir, 'thrown-symbol'),
      {},
      "throw Symbol('x')\n",
      4,
      'tap',
      undefined,
      consoleChannel,
    )
    thrownObject = runHost(
      path.join(dir, 'thrown-object'),
      {},
      "throw { toString: function () { throw new Error('no text') } }\n",
      4,
      'tap',
      undefined,
      consoleChannel,
    )
    // A script of another bridge protocol: the shell's bridge object is made
    // to declare another version, so the first use of the bridge tells the
    // shell and throws.
    bridgeMismatch = runHost(
      path.join(dir, 'bridge-mismatch'),
      {},
      bundle(
        'bridge-mismatch.js',
        "import { getBridge } from '@wearjs/core'\nglobalThis.WearWatchosBridge.version = 1\ngetBridge()\n",
      ),
      10,
      'tap',
      undefined,
      consoleChannel,
    )
  }, 300_000)

  afterAll(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  })

  /** The JSON after `prefix` on each line that starts with it. */
  const linesOf = <T>(prefix: string): T[] =>
    host.lines
      .filter(line => line.startsWith(prefix))
      .map(line => JSON.parse(line.slice(prefix.length)) as T)

  interface Payload {
    renderId: number
    depth: number
    title: string
    buttons: { label: string; onTap: string }[]
  }
  const renders = (): Payload[] => linesOf<Payload>('[host render] ')
  const result = (name: string, run: Run = host): unknown =>
    run.lines
      .filter(line => line.startsWith('[wear js] RESULT '))
      .map(
        line =>
          JSON.parse(line.slice('[wear js] RESULT '.length)) as { name: string; value: unknown },
      )
      .find(entry => entry.name === name)?.value
  const indexOf = (match: (line: string) => boolean): number => host.lines.findIndex(match)

  runIt(named('runs the app to its last screen and exits'), () => {
    expect({ status: host.status, last: host.lines.filter(Boolean).pop() }).toEqual({
      status: 0,
      last: '[host] exit 0',
    })
    expect(renders().map(payload => payload.title)).toEqual(['start', 'tapped', 'timer', 'done'])
  })

  runIt(named('marks the start, each render and the action that the first render answers'), () => {
    const marks = host.lines
      .filter(line => line.startsWith('[host perf] '))
      .map(line => line.slice('[host perf] '.length))
    // The start sequence: each interval begins and ends once. The app renders
    // while its bundle is evaluated, so whether the first render is applied
    // before or after the bundle's end is not fixed.
    const start = marks.filter(mark => mark.startsWith('start.'))
    expect([...start].sort()).toEqual(
      [
        'start.bundle begin',
        'start.bundle end',
        'start.cold begin',
        'start.cold end',
        'start.engine begin',
        'start.engine end',
        'start.firstRender begin',
        'start.firstRender end',
      ].sort(),
    )
    const at = (mark: string): number => start.indexOf(mark)
    expect(start[0]).toBe('start.cold begin')
    expect(at('start.engine end')).toBeLessThan(at('start.bundle begin'))
    expect(at('start.bundle end')).toBeLessThan(at('start.firstRender begin'))
    expect(at('start.firstRender begin')).toBeLessThan(at('start.firstRender end'))
    const rendered = renders().length
    // Every render is marked from its arrival to its application, and ended.
    expect(marks.filter(mark => mark === 'render.apply begin')).toHaveLength(rendered)
    expect(marks.filter(mark => mark === 'render.apply end')).toHaveLength(rendered)
    // The tap on "Start" is an action, and the render it causes ends it.
    expect(marks.filter(mark => mark.startsWith('action.roundTrip'))).toEqual([
      'action.roundTrip begin',
      'action.roundTrip end',
    ])
    // The markers carry names and ids only: nothing the script printed.
    expect(marks.every(mark => /^[a-zA-Z.]+ (begin|end|abandon)$/.test(mark))).toBe(true)
  })

  runIt(named('prints the progress of the recorder at every 20th round trip'), () => {
    const lines = host.lines
      .filter(line => line.startsWith('[host measure] '))
      .map(line => line.slice('[host measure] '.length))
    // Nothing before the 20th round trip, one report of 7 lines at it and at the 40th.
    // The sample of the process waits until the render is applied.
    expect(lines).toContain('during render 20 lines 2')
    expect(lines.filter(line => line.startsWith('round '))).toEqual([
      'round 19 lines 0',
      'round 20 lines 7',
      'round 21 lines 7',
      'round 40 lines 14',
    ])
    const reports = lines.filter(line => !/^(round|during) /.test(line))
    expect(reports).toEqual([
      expect.stringMatching(/^render\.apply_ms p50=\d+\.\d p95=\d+\.\d n=20 at=progress$/),
      expect.stringMatching(
        /^action\.roundTrip_ms p50=\d+\.\d p95=\d+\.\d n=20 none=0 at=progress$/,
      ),
      'mem.footprint_kb=11 at=progress',
      'mem.dirty_kb=12 at=progress',
      'mem.reusable_kb=13 at=progress',
      'mem.engine_kb=22 at=progress',
      'cpu.total_ms=33 at=progress',
      expect.stringMatching(/^render\.apply_ms p50=\d+\.\d p95=\d+\.\d n=40 at=progress$/),
      expect.stringMatching(
        /^action\.roundTrip_ms p50=\d+\.\d p95=\d+\.\d n=40 none=0 at=progress$/,
      ),
      'mem.footprint_kb=11 at=progress',
      'mem.dirty_kb=12 at=progress',
      'mem.reusable_kb=13 at=progress',
      'mem.engine_kb=22 at=progress',
      'cpu.total_ms=33 at=progress',
    ])
  })

  runIt(named('counts freed memory as written again once it is used again'), () => {
    const line = host.lines.find(entry => entry.startsWith('[host pages] ')) ?? ''
    const [status, written, freed, again] = line.split(' ').slice(2).map(Number)
    // 8 MB of the process, give or take what the other threads write meanwhile.
    expect(status).toBe(0)
    expect(written).toBeGreaterThan(7000)
    expect(freed).toBeLessThan(1500)
    expect(again).toBeGreaterThan(7000)
  })

  runIt(
    named('prints the lines of the measure build: the start, the summaries, one sample'),
    () => {
      const lines = host.lines
        .filter(line => line.startsWith('[wear perf] '))
        .map(line => line.slice('[wear perf] '.length))
      const number = (pattern: RegExp): number => {
        const found = lines.map(line => pattern.exec(line)).find(Boolean)
        if (!found) throw new Error(`no line matches ${pattern}: ${lines.join(' | ')}`)
        return Number(found[1])
      }
      const start = number(/^start\.cold_ms=(\d+)$/)
      // The engine is up before the first render; the other parts can overlap it.
      expect(number(/^start\.engine_ms=(\d+)$/)).toBeLessThanOrEqual(start)
      expect(number(/^start\.bundle_ms=(\d+)$/)).toBeGreaterThanOrEqual(0)
      expect(number(/^start\.firstRender_ms=(\d+)$/)).toBeGreaterThanOrEqual(0)
      expect(lines).toContainEqual(
        expect.stringMatching(
          new RegExp(`^render\\.apply_ms p50=\\d+\\.\\d p95=\\d+\\.\\d n=${renders().length}$`),
        ),
      )
      expect(lines).toContainEqual(
        expect.stringMatching(/^action\.roundTrip_ms p50=\d+\.\d p95=\d+\.\d n=1 none=0$/),
      )
      // The engine holds its objects, and the process its footprint and its processor time.
      expect(number(/^mem\.engine_kb=(\d+) at=end$/)).toBeGreaterThan(0)
      expect(number(/^mem\.footprint_kb=(\d+) at=end$/)).toBeGreaterThan(0)
      expect(number(/^mem\.dirty_kb=(\d+) at=end$/)).toBeGreaterThan(0)
      expect(number(/^mem\.reusable_kb=(\d+) at=end$/)).toBeGreaterThanOrEqual(0)
      expect(number(/^cpu\.total_ms=(\d+) at=end$/)).toBeGreaterThan(0)
      // Only numbers and the names of the metrics: nothing the script printed.
      expect(lines.every(line => /^[a-zA-Z.]+_(ms|kb)[ =\w.]*$/.test(line))).toBe(true)
    },
  )

  // A debug build stops the process when a block handed to the JS thread's
  // `sync` is still held after `sync` has returned. The harness calls it with
  // a job the thread lets go of late, before anything else runs.
  runIt(named("sync has let go of the caller's block when it returns"), () => {
    expect(host.lines).toContain('[host sync] 3')
  })

  runIt(named('prints each console method with the level the developer tools give it'), () => {
    expect(host.lines.filter(line => /^\[wear js\] (\w+: )?level /.test(line))).toEqual([
      '[wear js] debug: level debug 1',
      '[wear js] level info',
      '[wear js] warn: level warn',
      '[wear js] error: level error',
    ])
  })

  runIt(named('reports the bridge versions of the script and of the shell'), () => {
    expect(result('bridgeInfo')).toEqual({
      version: WEAR_VERSIONS.bridge,
      shellVersion: WEAR_VERSIONS.bridge,
    })
  })

  runIt(named('answers Storage calls through the native handler'), () => {
    expect(result('storage')).toEqual([
      { value: 'a value' },
      { value: null },
      { value: 'kept until clear' },
      { value: null },
    ])
  })

  runIt(named('rejects with the code and the message of the failure tables'), () => {
    const { disabled, notImplemented } = BRIDGE_FAILURES.specs
    expect(result('disabled')).toEqual({
      error: {
        code: disabled.code,
        message: formatFailure(disabled.message, {
          plugin: 'PhoneLink',
          setting: capabilitySetting('phoneLink'),
        }),
      },
    })
    expect(result('notImplemented')).toEqual({
      error: {
        code: notImplemented.code,
        message: formatFailure(notImplemented.message, {
          plugin: 'Nowhere',
          method: 'ping',
          platform: 'watchos',
        }),
      },
    })
  })

  runIt(named('passes text through the bridge unchanged'), () => {
    expect(result('text')).toEqual({ same: true, value: TEXT })
  })

  runIt(named('answers 300 awaited calls in a row'), () => {
    expect(result('manyCalls')).toBe(300)
  })

  runIt(named('fires a timer whose render arrives'), () => {
    expect(result('timerFired')).toBe(true)
    expect(renders().some(payload => payload.title === 'timer')).toBe(true)
  })

  runIt(named('runs the handler of a tap sent with the render id of its payload'), () => {
    const [first, second] = renders()
    const button = first.buttons.find(node => node.label === 'Start')
    expect(linesOf('[host tap] ')).toEqual([{ handlerId: button?.onTap, renderId: first.renderId }])
    expect(second.title).toBe('tapped')
    expect(second.renderId).toBeGreaterThan(first.renderId)
  })

  runIt(named('reports an unhandled rejection and goes on'), () => {
    const errors = host.lines.filter(line => line.startsWith('[wear js error]'))
    expect(errors).toEqual([
      '[wear js error] Unhandled promise rejection: Error: left without a handler',
    ])
    const reported = indexOf(line => line.startsWith('[wear js error]'))
    const done = indexOf(
      line => line.startsWith('[host render] ') && line.includes('"title":"done"'),
    )
    expect(reported).toBeGreaterThan(-1)
    expect(done).toBeGreaterThan(reported)
  })

  runIt(
    named('stops a self-queueing promise chain at the lowered limit and drops its queued job'),
    () => {
      expect(lowered.status).toBe(0)
      const errors = lowered.lines.filter(line => line.startsWith('[wear js error]'))
      // Only the tap's entry ends at the limit: the job the chain left queued
      // is dropped with it, so the next entry runs alone.
      expect(errors).toEqual([`[wear js error] ${limitMessage}`])
      const tap = lowered.lines.findIndex(line => line.startsWith('[host tap] '))
      const firstError = lowered.lines.findIndex(line => line.startsWith('[wear js error]'))
      const next = lowered.lines.findIndex(line => line.includes('"name":"nextEntry"'))
      expect(tap).toBeLessThan(firstError)
      expect(firstError).toBeLessThan(next)
      const links = result('nextEntry', lowered)
      expect(links).toBeGreaterThan(1)
      // No link ran in the next entry's drain, before the job it queued.
      expect(result('nextEntryJob', lowered)).toBe(links)
      expect(
        lowered.lines
          .filter(line => line.startsWith('[host render] '))
          .map(
            line => (JSON.parse(line.slice('[host render] '.length)) as { title: string }).title,
          ),
      ).toEqual(['start', 'done'])
    },
  )

  runIt(named('keeps the default heap of 64 MB when no limit is set'), () => {
    expect(memoryDefault.status).toBe(0)
    expect(result('allocation', memoryDefault)).toBe(16)
    expect(memoryDefault.lines.filter(line => line.startsWith('[wear js error]'))).toEqual([])
  })

  runIt(named('stops an allocation at a heap limit set at run time, and goes on'), () => {
    expect(memoryLowered.status).toBe(0)
    expect(result('allocation', memoryLowered)).toBe('InternalError: out of memory')
    expect(
      memoryLowered.lines
        .filter(line => line.startsWith('[host render] '))
        .map(line => (JSON.parse(line.slice('[host render] '.length)) as { title: string }).title),
    ).toEqual(['start', 'done'])
  })

  runIt(
    named('names the memory limit when a promise job runs out of the heap, and goes on'),
    () => {
      expect(memoryJobs.status).toBe(0)
      const memory =
        '[wear js error] Unhandled promise rejection: script failed: out of memory or uncatchable error'
      // The chain and the job each report once, in their own entry; a null the
      // script rejects with, with the heap free, stays null.
      expect(memoryJobs.lines.filter(line => line.startsWith('[wear js error]'))).toEqual([
        memory,
        memory,
        '[wear js error] Unhandled promise rejection: null',
      ])
      expect(result('chain', memoryJobs)).toBe(true)
      expect(
        memoryJobs.lines
          .filter(line => line.startsWith('[host render] '))
          .map(
            line => (JSON.parse(line.slice('[host render] '.length)) as { title: string }).title,
          ),
      ).toEqual(['start', 'done'])
    },
  )

  runIt(
    named('reports a render of another schema version and serves no later bridge request'),
    () => {
      expect(mismatch.status).toBe(0)
      const schema = WEAR_VERSIONS.schema
      const sentence =
        `wear.js version mismatch: schema protocol, script ${schema + 1}, shell ${schema}. ` +
        'Install one version of every @wearjs package, run "wear sync" and build the app again.'
      // Recorded once, with the sentence a debug build shows, and logged once.
      expect(
        mismatch.lines
          .filter(line => line.startsWith('[host incompatible] '))
          .map(line => JSON.parse(line.slice('[host incompatible] '.length))),
      ).toEqual([{ protocol: 'schema', text: sentence }])
      expect(mismatch.lines.filter(line => line.includes('wear.js version mismatch'))).toEqual([
        `[wear] ${sentence}`,
        expect.stringContaining('[host incompatible] '),
      ])
      // The render that reported it is answered; the payload is not drawn.
      expect(result('render', mismatch)).toBe('answered')
      expect(mismatch.lines.filter(line => line.startsWith('[host render] '))).toEqual([])
      // The next bridge request is dropped.
      expect(result('afterMismatch', mismatch)).toBe('unanswered')
    },
  )

  /** What a reload run printed: the render titles with their depth, the reload, and each RESULT. */
  const reloadEvents = (run: Run): string[] =>
    run.lines.flatMap(line => {
      if (line === '[host reload]') return [line]
      if (line.startsWith('[host render] ')) {
        const render = JSON.parse(line.slice('[host render] '.length)) as {
          title: string
          depth: number
        }
        return [`render ${render.title} @${render.depth}`]
      }
      if (line.startsWith('[wear js] RESULT ')) {
        const entry = JSON.parse(line.slice('[wear js] RESULT '.length)) as {
          name: string
          value: unknown
        }
        return [`${entry.name} ${String(entry.value)}`]
      }
      return []
    })

  /** The stack of the snapshot the run's last script saved when the app left the front. */
  const savedStack = (run: Run): unknown => {
    const snapshot = run.lines.find(line => line.startsWith('[host snapshot] '))
    expect(snapshot).toBeDefined()
    return (
      JSON.parse(snapshot!.slice('[host snapshot] '.length)) as {
        stack: { screenId: string; params: unknown }[]
      } | null
    )?.stack
  }

  runIt(named('a reload keeps the screen and the state of an app with restore'), () => {
    expect({ status: reload.status, last: reload.lines.filter(Boolean).pop() }).toEqual({
      status: 0,
      last: '[host] exit 0',
    })
    expect(reloadEvents(reload)).toEqual([
      'started detail',
      'render home @0',
      'render detail home 1 @1',
      '[host reload]',
      // The old script leaves the front first, and saves its snapshot.
      'pause inactive',
      // The new script starts on the screen the old one showed, with its state.
      'started detail',
      'render detail home 1 @1',
      // Told the phase after it loaded, its first move away from the front
      // runs its onPause, which saves the snapshot.
      'pause inactive',
    ])
    // The file was in the caches folder of the harness's home, in the temporary directory.
    const file = reload.lines.find(line => line.startsWith('[host snapshot file] '))
    expect(file).toBeDefined()
    expect(fs.realpathSync(path.dirname(file!.slice('[host snapshot file] '.length)))).toBe(
      path.join(dir, 'home', 'Library', 'Caches', 'wear'),
    )
    expect(savedStack(reload)).toEqual([
      { screenId: 'home', params: {} },
      { screenId: 'detail', params: { from: 'home' } },
    ])
  })

  /** The error events the development channel wrote, as context and message. */
  const errorEvents = (run: Run): { context: unknown; message: unknown }[] =>
    run.lines
      .filter(line => line.startsWith(CONSOLE_EVENTS_PREFIX))
      .flatMap(
        line => JSON.parse(line.slice(CONSOLE_EVENTS_PREFIX.length)) as Record<string, unknown>[],
      )
      .filter(event => event.type === 'error')
      .map(event => ({ context: event.context, message: event.message }))

  runIt(named('a reload whose script throws sends one error event, of the reload'), () => {
    expect(brokenReload.status).toBe(0)
    expect(errorEvents(brokenReload)).toEqual([
      { context: 'reload of build 2', message: expect.stringContaining('broken build') as unknown },
    ])
    expect(reloadEvents(brokenReload)).toContain('render Reload failed @0')
  })

  runIt(
    named("a protocol mismatch sends the shell's event and not the error that follows it"),
    () => {
      expect(bridgeMismatch.lines).toContainEqual(
        expect.stringContaining('[host incompatible] {"protocol":"bridge"'),
      )
      expect(errorEvents(bridgeMismatch)).toEqual([
        {
          context: 'incompatible bridge protocol',
          message: expect.stringContaining('bridge protocol') as unknown,
        },
      ])
    },
  )

  runIt(named('an error of the script while it loads is sent as an error event'), () => {
    expect(errorEvents(brokenLaunch)).toEqual([
      {
        context: 'uncaught error in app.js',
        message: expect.stringContaining('broken at load') as unknown,
      },
    ])
  })

  runIt(
    named('a thrown value without text is reported as such, not as running out of memory'),
    () => {
      for (const run of [thrownSymbol, thrownObject]) {
        expect(errorEvents(run)).toEqual([
          {
            context: 'uncaught error in app.js',
            message: 'uncaught exception (the value cannot be shown)',
          },
        ])
      }
    },
  )

  runIt(named("a timer callback's error is reported as the runtime reports a handler's"), () => {
    expect(brokenReload.lines).toContainEqual(
      expect.stringContaining('[wear] timer callback: Error: thrown by a timer'),
    )
    expect(brokenReload.lines).not.toContainEqual(expect.stringContaining('timer error:'))
  })

  runIt(
    named('the reload of a test run leaves the saved snapshot in place and offers none'),
    () => {
      expect(reloadKept.status).toBe(0)
      expect(reloadEvents(reloadKept)).toEqual([
        'started detail',
        'render home @0',
        'render detail home 1 @1',
        '[host reload]',
        // The old script leaves the front and saves its snapshot.
        'pause inactive',
        // The new script is offered nothing and starts at home.
        'started detail',
        'render home @0',
      ])
      // The snapshot of the old script is still there for a later reload or launch.
      expect(savedStack(reloadKept)).toEqual([
        { screenId: 'home', params: {} },
        { screenId: 'detail', params: { from: 'home' } },
      ])
    },
  )

  runIt(
    named(
      'tells the dimmed screen in the order the system reports it, never active, with the cadence',
    ),
    () => {
      expect({ status: dim.status, last: dim.lines.filter(Boolean).pop() }).toEqual({
        status: 0,
        last: '[host] exit 0',
      })
      expect(reloadEvents(dim)).toEqual([
        // The phase first, then the reduced luminance: onPause, then onDim.
        'pause inactive',
        'dim inactive minute',
        'wake active',
        'resume active',
        // The reduced luminance while the scene phase stays active: inactive.
        'dim active minute',
        'pause inactive',
        // The background while dimmed (a workout): drawn each second, onDim again.
        'dim inactive second',
        'wake active',
        'resume active',
      ])
      expect(dim.lines.filter(line => line.startsWith('[host dim] '))).toEqual([
        '[host dim] inactive false minute',
        '[host dim] inactive true minute',
        '[host dim] active false minute',
        '[host dim] active true minute',
        '[host dim] background true second',
        '[host dim] active false minute',
      ])
    },
  )

  runIt(
    named("the development channel's display instruction dims the screen and turns it on"),
    () => {
      expect({ status: dimChannel.status, last: dimChannel.lines.filter(Boolean).pop() }).toEqual({
        status: 0,
        last: '[host] exit 0',
      })
      expect(reloadEvents(dimChannel)).toEqual([
        'dim active minute',
        'pause inactive',
        'wake active',
        'resume active',
      ])
      expect(dimChannel.lines.filter(line => line.startsWith('[host channel] '))).toEqual([
        '[host channel] dimmed true',
        '[host channel] dimmed false',
      ])
    },
  )

  runIt(
    named('offers a request held before the app runs, and hands over one that arrives later'),
    () => {
      expect(opened.status).toBe(0)
      expect(reloadEvents(opened)).toEqual([
        // Offered before app.js: the first render is the request's screen, above home.
        'open test detail true {"n":1}',
        'render detail launch @1',
        // Submitted while the script runs: the Ui event open, then Ui.takeOpen.
        'open test detail false {"n":2}',
        'render detail running @1',
      ])
    },
  )

  runIt(named('a reload into a build without the saved screen starts at home'), () => {
    expect(reloadRenamed.status).toBe(0)
    expect(reloadEvents(reloadRenamed)).toEqual([
      'started detail',
      'render home @0',
      'render detail home 1 @1',
      '[host reload]',
      'pause inactive',
      // The stack names a screen this build does not have: the snapshot is dropped.
      'started renamed',
      'render home @0',
      'pause inactive',
    ])
    expect(savedStack(reloadRenamed)).toEqual([{ screenId: 'home', params: {} }])
  })
})
