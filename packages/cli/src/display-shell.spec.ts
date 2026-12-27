import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { platformContext } from './commands/add'
import { initProject } from './commands/init'
import { getPlatformDefinition } from './platforms'
import {
  renderModelSwift,
  renderTreeViewSwift,
  wearAppSwiftFor,
  wearRuntimeSwift,
} from './platforms/watchos-swift'
import { wearDevChannelSwift } from './platforms/watchos-devchannel'
import { wearPolicySwift } from './platforms/watchos-policy'
import { mainActivityKt, renderTreeScreenKt, wearRuntimeKt } from './platforms/wearos-kotlin'
import { wearDevChannelDebugKt } from './platforms/wearos-devchannel'

/**
 * The always-on display in the watchOS and Wear OS shells: the screen dims while the app stays
 * in front, the script hears the Ui display event before the phase, and the
 * shell draws the latest render at the platform's update.
 */

const between = (text: string, from: string, to: string): string => {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + from.length)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return text.slice(start, end)
}

const projects: string[] = []
afterAll(() => {
  for (const dir of projects) fs.rmSync(dir, { recursive: true, force: true })
})

/** A generated file of a project whose wear.config.json has `display` (and `wearos`). */
const generated = (
  display: Record<string, unknown> | undefined,
  platform: 'watchos' | 'wearos',
  file: string,
  wearos?: Record<string, unknown>,
): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-display-'))
  projects.push(dir)
  initProject({ projectDir: dir, appName: 'Demo', appId: 'com.example.demo' })
  const configFile = path.join(dir, 'wear.config.json')
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8')) as Record<string, unknown>
  if (display !== undefined) config.display = display
  if (wearos !== undefined) config.wearos = wearos
  fs.writeFileSync(configFile, JSON.stringify(config))
  const definition = getPlatformDefinition(platform)
  const found = definition.generate(platformContext(dir, definition)).find(f => f.path === file)
  if (!found) throw new Error(`missing generated file ${file}`)
  return found.content.toString()
}

describe('the always-on setting', () => {
  it('keeps watchOS on unless display.alwaysOn is false, which the plist turns off', () => {
    expect(generated(undefined, 'watchos', 'project.yml')).not.toContain(
      'WKSupportsAlwaysOnDisplay',
    )
    expect(generated({ alwaysOn: true }, 'watchos', 'project.yml')).not.toContain(
      'WKSupportsAlwaysOnDisplay',
    )
    expect(generated({ alwaysOn: false }, 'watchos', 'project.yml')).toContain(
      '        WKSupportsAlwaysOnDisplay: false\n',
    )
    expect(generated(undefined, 'watchos', 'Sources/WearGenerated.swift')).toContain(
      'static let alwaysOn = true',
    )
    expect(generated({ alwaysOn: false }, 'watchos', 'Sources/WearGenerated.swift')).toContain(
      'static let alwaysOn = false',
    )
  })

  it('turns Wear OS on only with display.alwaysOn, with WAKE_LOCK in the manifest', () => {
    const manifest = 'app/src/main/AndroidManifest.xml'
    const constants = (display?: Record<string, unknown>) =>
      generated(display, 'wearos', 'app/src/main/java/wearjs/shell/WearGenerated.kt')
    const at35 = { targetSdkVersion: 35 }
    expect(generated(undefined, 'wearos', manifest, at35)).not.toContain('WAKE_LOCK')
    expect(generated({ alwaysOn: false }, 'wearos', manifest, at35)).not.toContain('WAKE_LOCK')
    expect(generated({ alwaysOn: true }, 'wearos', manifest, at35)).toContain(
      '<uses-permission android:name="android.permission.WAKE_LOCK" />',
    )
    expect(generated({ alwaysOn: true }, 'wearos', manifest)).toContain(
      'Always-on display (display.alwaysOn): the activity observes ambient mode.',
    )
    expect(constants()).toContain('const val ALWAYS_ON = false')
    expect(constants({ alwaysOn: true })).toContain('const val ALWAYS_ON = true')
    expect(generated(undefined, 'wearos', 'app/build.gradle')).toContain(
      "implementation 'androidx.wear:wear:1.4.0'",
    )
  })

  it('declares WAKE_LOCK from target API 36 without display.alwaysOn, which Wear OS 6 keeps visible', () => {
    const manifest = 'app/src/main/AndroidManifest.xml'
    for (const display of [undefined, { alwaysOn: false }]) {
      const text = generated(display, 'wearos', manifest)
      expect(text).toContain('<uses-permission android:name="android.permission.WAKE_LOCK" />')
      expect(text).toContain('from Wear OS 6, an app that targets API 36')
      expect(text.match(/WAKE_LOCK/g)).toHaveLength(1)
    }
    expect(generated(undefined, 'wearos', manifest, { targetSdkVersion: 37 })).toContain(
      'android.permission.WAKE_LOCK',
    )
    // The activity decides on the watch: the always-on display, or a Wear OS 6 watch at target 36.
    expect(mainActivityKt('com.example.a')).toContain(
      'if (wearObservesAmbient(WearGenerated.ALWAYS_ON, Build.VERSION.SDK_INT, applicationInfo.targetSdkVersion)) {',
    )
  })
})

describe('watchOS', () => {
  it('reports the phase and the reduced luminance from one view, the display state first', () => {
    const app = wearAppSwiftFor()
    expect(app).toContain('@Environment(\\.isLuminanceReduced) private var isLuminanceReduced')
    expect(app).toContain(
      'let state = WearScreenState(phase: Self.name(of: scenePhase), dimmed: isLuminanceReduced)',
    )
    expect(app).toContain('.task(id: state) {')
    const report = between(renderModelSwift, 'func report(_ state: WearScreenState)', '#if DEBUG')
    expect(report.indexOf('runtime?.reportDisplay(')).toBeLessThan(
      report.indexOf('reportPhase(next)'),
    )
    expect(report).toContain('WearGenerated.alwaysOn && state.dimmed')
    expect(report).toContain('WearDisplay.phase(scene: state.phase, dimmed: dimmed)')
    // The report is made at once: no wait before it.
    expect(app).toContain('.task(id: state) {\n        model.report(state)\n      }')
  })

  it('draws through a timeline view that is always present, and dims for the channel', () => {
    const view = between(
      renderTreeViewSwift,
      'struct RenderTreeView: View {',
      'MismatchScreen: View',
    )
    expect(view).toContain('TimelineView(WearDimmedSchedule(updates: model.dimmedUpdates)) { _ in')
    expect(view).toContain(
      '.environment(\\.isLuminanceReduced, isLuminanceReduced || model.forcedDimmed)',
    )
    expect(view).toContain('.redacted(reason: model.forcedDimmed ? .privacy : [])')
    // Each screen of the stack takes it too: the stack's screens read the system's value.
    expect(view.split('.modifier(ForcedDimming(model: model))')).toHaveLength(3)
    // The system sets its own value again below some views, so the channel's
    // value also travels in a key of the shell, and the drawing reads both.
    const forced = between(renderTreeViewSwift, 'struct ForcedDimming: ViewModifier {', '\n}\n')
    expect(forced).toContain('.environment(\\.wearForcedDimmed, model.forcedDimmed)')
    const dimmed = between(renderTreeViewSwift, 'struct WearDimmed: DynamicProperty {', '\n}\n')
    expect(dimmed).toContain('var wrappedValue: Bool { system || forced }')
    // Only the root and ForcedDimming read the system's value by itself.
    expect(
      renderTreeViewSwift.split(
        '@Environment(\\.isLuminanceReduced) private var isLuminanceReduced',
      ),
    ).toHaveLength(3)
  })

  it('draws a hidden node through a branch, so it leaves the accessibility tree', () => {
    const hint = between(renderTreeViewSwift, 'struct DimmedHint: ViewModifier {', '\n}\n')
    expect(hint).toContain('case "hide" where isLuminanceReduced:')
    expect(hint).toContain('.hidden()')
    expect(hint).not.toContain('.accessibilityHidden(isLuminanceReduced)')
  })

  it('tells the script the display event on the JS queue, and a reloaded script before its phase', () => {
    const runtime = wearRuntimeSwift()
    expect(between(runtime, 'func reportDisplay(', 'private func tellDisplay(')).toContain(
      'jsQueue.async { [weak self] in self?.tellDisplay(json) }',
    )
    expect(runtime).toContain(
      'callNow("__wearNativeEvent", [.string("Ui"), .string("display"), .string(json)])',
    )
    expect(between(runtime, 'func restartScript(', 'private func postErrorEvent')).toContain(
      '} else if let phase = phase {\n' +
        '        if let display = lastDisplay { tellDisplay(display) }\n' +
        '        tellPhase(phase)\n',
    )
    expect(wearPolicySwift).toContain('static func event(dimmed: Bool, updates: String) -> String')
    expect(wearDevChannelSwift).toContain('runtime?.forceDisplay(dimmed: state == "dimmed")')
  })
})

describe('Wear OS', () => {
  const activity = mainActivityKt('com.example.a')
  const runtime = wearRuntimeKt('com.example.a')

  it('observes ambient mode when always-on is on or Wear OS 6 keeps the app visible, and stays inactive while dimmed', () => {
    expect(activity).toContain(
      'if (wearObservesAmbient(WearGenerated.ALWAYS_ON, Build.VERSION.SDK_INT, applicationInfo.targetSdkVersion)) {\n' +
        '      ambientObserver = AmbientLifecycleObserver(this, mainExecutor, ambientCallbacks).also {\n' +
        '        lifecycle.addObserver(it)',
    )
    expect(between(activity, 'override fun onResume()', 'override fun onPause()')).toContain(
      'runtime.resumed(ambientObserver?.isAmbient)',
    )
    expect(between(activity, 'override fun onExitAmbient()', 'override fun onCreate')).toContain(
      'runtime.exitDimmed(resumed = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))',
    )
  })

  it('sends the display event before the phase, and holds renders until the ambient update', () => {
    const enter = between(runtime, 'fun enterDimmed(', 'fun updateDimmed(')
    expect(enter.indexOf('reportDisplay(details)')).toBeLessThan(
      enter.indexOf('reportPhase("inactive")'),
    )
    // The renders of onDim and onPause pass; the job after them on the JS thread holds the later ones.
    expect(enter.indexOf('model.passRenders()')).toBeLessThan(
      enter.indexOf('reportDisplay(details)'),
    )
    expect(enter).toContain('jsHandler.post { mainHandler.post { model.holdRenders(generation) } }')
    const exit = between(runtime, 'fun exitDimmed(', 'private fun reportDisplay(')
    expect(exit).toContain(
      'model.drawHeld()\n    reportDisplay(null)\n    if (resumed) reportPhase("active")',
    )
    // What update holds and draws is tested on the JVM (WearDisplayTest.kt).
    expect(between(runtime, 'fun shutdown(', '}')).toContain('model.forgetHeld()')
    expect(between(runtime, 'fun updateDimmed()', 'fun exitDimmed(')).toContain('model.drawHeld()')
  })

  it('tells a reloaded script the dimmed screen before its phase, and takes the channel instruction', () => {
    const channel = wearDevChannelDebugKt('com.example.a')
    expect(between(channel, 'fun WearRuntime.restartScript(', 'RELOAD_FAILED =')).toContain(
      'lastDisplay?.let { dimmed -> tellDisplay(dimmed) }\n        tellPhase(it)',
    )
    expect(between(channel, 'fun WearRuntime.restartScript(', 'RELOAD_FAILED =')).toContain(
      'model.forgetHeld()',
    )
    expect(channel).toContain('is DevItem.Display -> onDisplay?.invoke(item.dimmed)')
  })

  it('draws the time on every screen: scrolling away while on, staying while dimmed', () => {
    const screen = renderTreeScreenKt('com.example.a')
    const top = between(screen, 'fun RenderTreeScreen(', '/** The test tag of the time')
    // The time is the renderer's own: the app scaffold of Material 3 draws none,
    // since its scroll-away brings the time back once a list is idle.
    expect(screen).toContain('AppScaffold(timeText = {}) { RenderTreeContent(model) }')
    expect(screen).toContain('ScreenScaffold(\n')
    // Until the first render, over the list while on, and over everything while dimmed.
    expect(top).toContain('CircularProgressIndicator()\n      ScreenTime(TIME_TAG)')
    expect(top).toContain(
      'if (dimmed != null) {\n        ScreenTime(DIMMED_TIME_TAG)\n      } else if (open == null) {\n        ScreenTime(TIME_TAG, Modifier.scrollAwayWith(list))\n      }',
    )
    expect(between(screen, 'private fun MismatchScreen(', '\n}\n')).toContain(
      'ScreenTime(TIME_TAG, Modifier.scrollAwayWith(scroll))',
    )
    expect(screen.match(/ScreenTime\(/g)).toHaveLength(5)
    // Curved on a round screen; Material 3's TimeText curves on every screen,
    // so a square one draws the time as one straight line.
    expect(screen.match(/TimeText\(/g)).toHaveLength(1)
    expect(between(screen, 'private fun ScreenTime(', '\n}\n')).toContain(
      'if (LocalConfiguration.current.isScreenRound) {\n    TimeText(modifier = time, timeSource = source)\n  } else {\n    StraightTime(source.currentTime(), time)\n  }',
    )
    // The time follows the first item's top edge as the list's start measures it.
    const away = between(screen, 'private fun Modifier.scrollAwayWith(', '\n}\n')
    // A list away from its first item hides the time before the item's top is
    // asked for: a restored list has never placed that item.
    expect(away).toMatch(
      /items\.isEmpty\(\) \|\| listTop == null -> 0f\n(?:.*\n)*?\s*items\.none \{ it\.index == 0 \} -> band\n\s*firstTop == null -> 0f\n\s*else -> listTop \+ band - firstTop/,
    )
    const settle = between(screen, 'suspend fun settle(', '\n  }\n')
    expect(settle).toContain('else -> list + topPadding - first')
    // Measured again after each scroll: the first item grows back as it moves down.
    expect(settle).toContain('repeat(PASSES) {')
    expect(settle).toMatch(
      /listState\.scrollBy\(-above\)\n(?:.*\n)*?\s*\/\/ The item's new position/,
    )
    // The wearer's own scrolling ends that scroll; the screen is drawn then too.
    expect(settle).toMatch(
      /catch \(interrupted: CancellationException\) \{\n(?:\s*\/\/.*\n)*\s*currentCoroutineContext\(\)\.ensureActive\(\)\n\s*settled\.value = true\n\s*return/,
    )
    // What the time does on each screen is tested on the JVM (RenderTreeScreenshotTest.kt).
  })

  it('draws the scroll indicator curved on a round screen and straight on a square one', () => {
    const screen = renderTreeScreenKt('com.example.a')
    // Material 3's ScrollIndicator draws an arc on every screen.
    expect(screen.match(/\bScrollIndicator\(/g)).toHaveLength(1)
    expect(screen).toContain('{ ScreenScrollIndicator(listState) }')
    expect(between(screen, 'private fun ScreenScrollIndicator(', '\n}\n')).toContain(
      'if (LocalConfiguration.current.isScreenRound) {\n    ScrollIndicator(state)\n  } else {\n    StraightScrollIndicator(state)\n  }',
    )
    const straight = between(screen, 'private fun StraightScrollIndicator(', '\n}\n')
    // The thumb as the list gives it, in the curved indicator's colours and animation.
    expect(straight).toContain('val colors = ScrollIndicatorDefaults.colors()')
    expect(straight).toContain('thumb = scrollThumbSize(window).toFloat()')
    expect(straight).toContain('val at = scrollThumbPosition(window).toFloat()')
    expect(straight).toContain('ScrollIndicatorDefaults.PositionAnimationSpec')
    expect(straight).toContain('straightBar(length.toDouble(), gap.toDouble()')
    // At the end of the screen in each layout direction; the thumb starts at the top in both.
    expect(straight).toContain(
      'val onTheRight = LocalLayoutDirection.current == LayoutDirection.Ltr',
    )
    // The thumb's arithmetic is tested on the JVM (WearScrollIndicatorTest.kt).
  })
})
