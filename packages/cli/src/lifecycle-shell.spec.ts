import * as fs from 'fs'
import * as path from 'path'
import { RENDER_TREE_CASES } from './platforms/render-tree-cases'
import {
  renderModelSwift,
  renderTreeViewSwift,
  wearAppSwiftFor,
  wearRuntimeSwift,
  wearSnapshotSwift,
} from './platforms/watchos-swift'

/** The app file with the default capabilities. */
const wearAppSwift = wearAppSwiftFor()
import {
  mainActivityKt,
  renderModelKt,
  renderTreeScreenKt,
  wearRuntimeKt,
  wearSnapshotKt,
} from './platforms/wearos-kotlin'
import { wearSnapshotTestKt } from './platforms/wearos-kotlin-tests'
import { wearDevChannelDebugKt } from './platforms/wearos-devchannel'
import { wearDevChannelSwift } from './platforms/watchos-devchannel'
import { wearOpenSwift } from './platforms/watchos-swift'
import { wearOpenKt } from './platforms/wearos-kotlin'
import { wearOpenTestKt } from './platforms/wearos-kotlin-tests'
import { getPlatformDefinition } from './platforms'
import { workspacePlugins } from '../test/workspace-plugins'
import { makeBootstrapJs } from './platforms/shell-bootstrap'

const between = (text: string, from: string, to: string): string => {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + from.length)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(end).toBeGreaterThan(start)
  return text.slice(start, end)
}

describe('watchOS lifecycle', () => {
  it('reports the three phases from the scene phase', () => {
    expect(wearAppSwift).toContain('@Environment(\\.scenePhase) private var scenePhase')
    expect(wearAppSwift).toContain('.task(id: state)')
    expect(wearAppSwift).toContain('case .active: return "active"')
    expect(wearAppSwift).toContain('case .inactive: return "inactive"')
    expect(wearAppSwift).toContain('case .background: return "background"')
  })

  it('keeps a phase reported before the runtime exists and sends it on creation', () => {
    expect(renderModelSwift).toContain('func reportPhase(_ phase: String)')
    expect(renderModelSwift).toContain('if let phase = phase { runtime?.reportPhase(phase) }')
  })

  it('delivers a phase as a Ui lifecycle event in one job on the JS queue', () => {
    const runtime = wearRuntimeSwift()
    const report = between(runtime, 'func reportPhase(', '/// Must be called on jsQueue. Hands')
    expect(report).toContain('jsQueue.async { [weak self] in')
    expect(report).toContain(
      'self.tellPhase(phase)\n      if phase == "active" { self.snapshots.remove() }',
    )
    expect(report).toContain('performExpiringActivity')
    const tell = between(runtime, 'private func tellPhase(', 'private func sendPhase(')
    expect(tell).toContain('lastPhase = phase\n    sendPhase(phase)\n')
    expect(
      between(runtime, 'private func sendPhase(', '/// Must be called on jsQueue.\n'),
    ).toContain(
      'callNow("__wearNativeEvent", [.string("Ui"), .string("lifecycle"), .string("{\\"phase\\":\\"\\(phase)\\"}")])',
    )
  })

  it('tells a reloaded script the phase it told last, once the script has loaded', () => {
    const runtime = wearRuntimeSwift()
    const restart = between(runtime, 'func restartScript(', 'private func postErrorEvent')
    expect(restart).toContain('let phase = lastPhase\n')
    expect(restart).toContain(
      'if evaluateScript(source, filename: "app.js", context: "reload of build \\(build)") != nil {\n' +
        '        DispatchQueue.main.async { [weak self] in self?.model.showReloadFailure() }\n' +
        '      } else if let phase = phase {\n' +
        '        if let display = lastDisplay { tellDisplay(display) }\n' +
        '        tellPhase(phase)\n',
    )
    // Only the delivery of a phase writes it; the pause of the old script does not.
    expect(runtime.match(/lastPhase = /g)).toHaveLength(1)
  })

  it('saves, seeds and offers a snapshot through the Ui plugin', () => {
    const runtime = wearRuntimeSwift()
    expect(runtime).toContain('case "saveSnapshot":')
    expect(runtime).toContain('case "seedLevels":')
    expect(runtime).toContain('self.model.seed(seed.levels)')
    expect(renderModelSwift).toContain('func seed(_ payloads: [RenderPayload])')
  })

  it('defines __WEAR_RESTORE__ after bootstrap.js and before the app bundle', () => {
    const runtime = wearRuntimeSwift()
    const init = between(runtime, 'engine = wear_engine_new()', 'deinit {')
    const bootstrap = init.indexOf('loadBundledScript(name: "bootstrap"')
    const restore = init.indexOf('offerSnapshot()')
    const app = init.indexOf('loadBundledScript(name: "app"')
    expect(bootstrap).toBeGreaterThanOrEqual(0)
    expect(restore).toBeGreaterThan(bootstrap)
    expect(app).toBeGreaterThan(restore)
    const offer = between(runtime, 'private func offerSnapshot()', '/// Development builds only.')
    expect(offer.indexOf('snapshots.take(')).toBeGreaterThanOrEqual(0)
    expect(offer.indexOf('callNow("__wearRestore", [.string(restored.snapshot)])')).toBeGreaterThan(
      offer.indexOf('snapshots.take('),
    )
  })

  it('keeps the snapshot on the reload of a test run, which the instruction names', () => {
    const restart = between(
      wearRuntimeSwift(),
      'func restartScript(',
      'private func postErrorEvent',
    )
    expect(restart).toContain('if !keepSnapshot { offerSnapshot() }')
    expect(wearDevChannelSwift).toContain(
      'let keepSnapshot = item["keepSnapshot"] as? Bool ?? false',
    )
    expect(wearDevChannelSwift).toContain(
      'runtime?.restartScript(source, build: build, keepSnapshot: keepSnapshot)',
    )
  })

  it('pauses the old script on the debug script restart and offers its snapshot to the new one', () => {
    const runtime = wearRuntimeSwift()
    const restart = between(runtime, 'func restartScript(', 'private func postErrorEvent')
    // In front, the old script leaves it first: onPause runs and the snapshot is saved.
    const pause = restart.indexOf('if phase == "active" { sendPhase("inactive") }')
    expect(pause).toBeGreaterThanOrEqual(0)
    expect(pause).toBeLessThan(restart.indexOf('scriptGeneration += 1'))
    expect(pause).toBeLessThan(restart.indexOf('wear_engine_free(old)'))
    // Offered as at a launch: after bootstrap.js and the transport, before the new script.
    const offer = restart.indexOf('offerSnapshot()')
    expect(offer).toBeGreaterThan(restart.indexOf('WearDevChannel.bootstrapScript'))
    expect(offer).toBeLessThan(restart.indexOf('evaluateScript(source, filename: "app.js"'))
    expect(restart).not.toContain('snapshots.remove()')
    expect(restart).not.toContain('restoreScript')
  })

  it('stores one atomic file in the caches directory, outside backups, read once', () => {
    expect(wearSnapshotSwift).toContain('.cachesDirectory')
    expect(wearSnapshotSwift).toContain('options: .atomic')
    expect(wearSnapshotSwift).toContain('isExcludedFromBackup = true')
    const take = between(wearSnapshotSwift, 'func take(', 'func remove()')
    expect(take.indexOf('remove()')).toBeGreaterThan(take.indexOf('Data(contentsOf: url)'))
    expect(take.indexOf('remove()')).toBeLessThan(take.indexOf('WearSnapshot.accept'))
  })

  it('checks the age, the version and the build', () => {
    expect(wearSnapshotSwift).toContain('envelope.version == version, envelope.build == build')
    expect(wearSnapshotSwift).toContain('age >= 0 && age <= envelope.maxAgeSeconds')
    expect(wearSnapshotSwift).toContain('CFBundleShortVersionString')
    expect(wearSnapshotSwift).toContain('CFBundleVersion')
  })

  it('hands the snapshot over as a parsed string, never as code', () => {
    // The text goes to bootstrap.js as a string value, not inside script source,
    // so no quoting or line-separator escaping is involved.
    expect(wearSnapshotSwift).not.toContain('restoreScript')
    expect(wearRuntimeSwift()).not.toContain('restoreScript')
    expect(wearRuntimeSwift()).toContain('callNow("__wearRestore", [.string(restored.snapshot)])')
    const bootstrap = makeBootstrapJs('watchos')
    expect(bootstrap).toContain('global.__wearRestore = function (text) {')
    expect(bootstrap).toContain('global.__WEAR_RESTORE__ = JSON.parse(text)')
    expect(bootstrap).toContain('} catch (ignored) {}')
  })
})

describe('Wear OS lifecycle', () => {
  const activity = mainActivityKt('com.example.a')
  const runtime = wearRuntimeKt('com.example.a')

  it('reports the phases from the Activity lifecycle', () => {
    expect(between(activity, 'override fun onStart()', 'override fun onResume()')).toContain(
      'runtime.reportPhase("inactive")',
    )
    expect(between(activity, 'override fun onResume()', 'override fun onPause()')).toContain(
      'runtime.resumed(ambientObserver?.isAmbient)',
    )
    expect(between(runtime, 'fun resumed(', 'var systemDimmed')).toContain(
      'WearResumeStep.ACTIVE -> reportPhase("active")',
    )
    expect(between(activity, 'override fun onPause()', 'override fun onStop()')).toContain(
      'runtime.reportPhase("inactive")',
    )
    expect(between(activity, 'override fun onStop()', 'override fun onDestroy()')).toContain(
      'runtime.reportPhase("background")',
    )
  })

  it('drops the snapshot of an activity that finishes', () => {
    expect(activity).toContain('runtime.shutdown(discardSnapshot = isFinishing)')
  })

  it('delivers a phase as a Ui lifecycle event in one job on the engine thread', () => {
    const report = between(runtime, 'fun reportPhase(', 'The application id')
    expect(report).toContain(
      'jsHandler.post {\n      tellPhase(phase)\n      if (phase == "active") snapshots.remove()',
    )
    expect(between(runtime, 'internal fun tellPhase(', 'The application id')).toContain(
      'lastPhase = phase\n    callOnJsThread("__wearNativeEvent", wearLifecycleEvent(phase))',
    )
    expect(runtime).toContain(
      'listOf(WearArg.Str("Ui"), WearArg.Str("lifecycle"), WearArg.Str("{\\"phase\\":\\"$phase\\"}"))',
    )
  })

  it('tells a reloaded script the phase it told last, once the script has loaded', () => {
    const channel = wearDevChannelDebugKt('com.example.a')
    const restart = between(channel, 'fun WearRuntime.restartScript(', 'RELOAD_FAILED =')
    expect(restart).toContain('val error = reloadScript(\n      lastPhase,\n')
    expect(restart).toContain(
      'evaluate = { evaluateOnJsThread(source, "app.js", "reload of build " + build) },',
    )
    expect(restart).toContain('tellPhase(it)\n      },')
    const load = between(channel, 'internal fun reloadScript(', 'RELOAD_FAILED =')
    expect(load).toContain(
      'val error = evaluate()\n  if (error == null && lastPhase != null) tellPhase(lastPhase)',
    )
    // Only the delivery of a phase writes it; the pause of the old script does not.
    expect(runtime.match(/lastPhase = /g)).toHaveLength(1)
  })

  it('keeps the file where backups and transfers do not reach it', () => {
    expect(runtime).toContain('appContext.noBackupFilesDir')
  })

  it('defines __WEAR_RESTORE__ after bootstrap.js and before the app bundle', () => {
    const start = between(runtime, 'fun start()', 'internal fun offerSnapshot()')
    const bootstrap = start.indexOf('evaluateAsset("bootstrap.js")')
    const restore = start.indexOf('offerSnapshot()')
    const app = start.indexOf('evaluateAsset("app/app.js")')
    expect(bootstrap).toBeGreaterThanOrEqual(0)
    expect(restore).toBeGreaterThan(bootstrap)
    expect(app).toBeGreaterThan(restore)
    const offer = between(runtime, 'internal fun offerSnapshot()', 'fun shutdown(')
    expect(offer).toContain('snapshots.takeRestored(version, build)')
    expect(offer).toContain('callOnJsThread("__wearRestore", listOf(WearArg.Str(it.snapshot)))')
    // A string value parsed by bootstrap.js, never script text.
    expect(runtime).not.toContain('restoreScript')
    expect(wearSnapshotKt('com.example.a')).not.toContain('restoreScript')
    expect(makeBootstrapJs('wearos')).toContain('global.__WEAR_RESTORE__ = JSON.parse(text)')
  })

  it('handles saveSnapshot and seedLevels, and seeds the level cache without drawing', () => {
    expect(runtime).toContain('"saveSnapshot" -> saveSnapshot(argsJson, complete)')
    expect(runtime).toContain('"seedLevels" -> seedLevels(argsJson, complete)')
    const model = renderModelKt('com.example.a')
    expect(between(model, 'fun seed(', 'fun update(')).toContain('levels.value = payloads')
  })

  it('keeps the snapshot on the reload of a test run, which the instruction names', () => {
    const channel = wearDevChannelDebugKt('com.example.a')
    expect(channel).toContain(
      'else -> DevItem.Reload(bundle, item.optBoolean("keepSnapshot", false))',
    )
    expect(channel).toContain('is DevItem.Reload -> reload(item.bundle, item.keepSnapshot)')
    expect(channel).toContain('onReload?.invoke(response.body, bundle, keepSnapshot)')
    expect(channel).toContain(
      '{ source, build, keepSnapshot -> runtime.restartScript(source, build, created, keepSnapshot) },',
    )
  })

  it('pauses the old script on the debug script restart and offers its snapshot to the new one', () => {
    const channel = wearDevChannelDebugKt('com.example.a')
    const restart = between(channel, 'fun WearRuntime.restartScript(', 'internal fun reloadScript(')
    expect(restart).toContain(
      'leaveFront = { callOnJsThread("__wearNativeEvent", wearLifecycleEvent("inactive")) },',
    )
    expect(restart).toContain(
      'offerSnapshot = {\n        if (!keepSnapshot) offerSnapshot()\n        offerOpen()\n      },',
    )
    expect(restart).not.toContain('snapshots.remove()')
    expect(restart).not.toContain('restoreScript')
    // The order: leave the front when in front, replace, offer, evaluate, tell.
    const steps = between(channel, 'internal fun reloadScript(', 'RELOAD_FAILED =')
    const order = [
      'if (lastPhase == "active") leaveFront()',
      'replace()',
      'offerSnapshot()',
      'val error = evaluate()',
    ].map(step => steps.indexOf(step))
    expect(order.every(at => at > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('keeps the decisions free of Android classes and gives the file a log sink', () => {
    const source = wearSnapshotKt('com.example.a')
    expect(source).not.toMatch(/import android\./)
    expect(source).not.toContain('android.util.Log')
    expect(source).toContain('StandardCopyOption.ATOMIC_MOVE')
    expect(source).toContain('private val log: (String) -> Unit')
    expect(source).toContain('if (file.length() > WearSnapshot.MAX_FILE_BYTES) null')
    const take = between(source, 'fun take(', 'fun remove()')
    expect(take.indexOf('remove()')).toBeLessThan(take.indexOf('WearSnapshot.accept'))
  })

  it('tests age, version and build, malformed files and one use on the JVM', () => {
    const tests = wearSnapshotTestKt('com.example.a')
    for (const name of [
      'acceptsUpToTheEdgeOfTheWindowAndNotBeyond',
      'rejectsASnapshotFromTheFuture',
      'rejectsAnotherVersionOrBuild',
      'rejectsMalformedContent',
      'savesAndTakesOnceThenTheFileIsGone',
      'deletesAMalformedFileAndAnOversizedOne',
      'reportsAWriteThatFailsThroughTheSink',
      'scrollPositionsRoundTripBesideTheSnapshot',
      'aFileWrittenBeforePositionsWereKeptStillRestoresTheSnapshot',
      'malformedPositionsAreIgnoredWithoutLosingTheSnapshot',
      'positionsFollowTheAgeVersionBuildAndOneUseRules',
      'aSavedPositionIsTakenOnceAndOnlyWhileTheItemExists',
      'theStoreReportsRecordedPositionsAndKeepsUnappliedOnes',
    ]) {
      expect(tests).toContain(`fun ${name}()`)
    }
    expect(tests).not.toContain('android.util.Log')
  })
})

describe('scroll position across a relaunch', () => {
  describe('watchOS', () => {
    const runtime = wearRuntimeSwift()
    const views = renderTreeViewSwift

    it('records the rows on screen in a plain object, not in published state', () => {
      expect(renderModelSwift).toContain('let scroll = WearScrollTracker()')
      expect(renderModelSwift).not.toMatch(/@Published[^\n]*scroll/)
      expect(wearSnapshotSwift).toContain('final class WearScrollTracker {')
      expect(wearSnapshotSwift).not.toContain('ObservableObject')
      expect(wearSnapshotSwift).toContain('private let lock = NSLock()')
      const screen = between(
        views,
        'private struct ScreenScroll: View {',
        'private func rowContent',
      )
      expect(screen).toContain('.onAppear { track(index, visible: true) }')
      expect(screen).toContain('.onDisappear { track(index, visible: false) }')
      // The handlers read the model, the body does not depend on a position.
      expect(screen).not.toContain('@ObservedObject')
      expect(screen).not.toContain('@Published')
    })

    it('records only for the level on screen and forgets popped levels', () => {
      const track = between(views, 'private func track(', 'private func restoreScroll(')
      expect(track).toContain('guard model.isTopLevel(level) else { return }')
      expect(renderModelSwift).toContain('func isTopLevel(_ level: Int) -> Bool')
      expect(renderModelSwift).toContain('scroll.forget(levelsAbove: depth)')
      expect(renderModelSwift).toContain('scroll.forget(levelsAbove: newPath.count)')
    })

    it('writes the positions into the envelope when the snapshot is saved', () => {
      const save = between(runtime, 'private func saveSnapshot(', 'private func seedLevels(')
      expect(save).toContain('scroll: positions.map { $0?.row }')
      expect(wearSnapshotSwift).toContain('var scroll: [Int?]?')
      const encode = between(wearSnapshotSwift, 'static func encode(', 'static func accept(')
      expect(encode).toContain('scroll: cleanScroll(scroll)')
      // Beside the script's snapshot, not inside its text.
      expect(encode).not.toContain('snapshot + ')
    })

    it('reads positions under the same rules and drops malformed ones alone', () => {
      const accept = between(wearSnapshotSwift, 'static func accept(', 'static func appVersion(')
      expect(accept).toContain('envelope.version == version, envelope.build == build')
      expect(accept).toContain('age >= 0 && age <= envelope.maxAgeSeconds')
      expect(accept).toContain('cleanScroll(envelope.scroll)')
      expect(wearSnapshotSwift).toContain('scroll = Self.readScroll(c)')
      // Each entry on its own: a bad one is consumed as unknown and the next is read.
      const read = between(wearSnapshotSwift, 'func readScroll(', 'private struct Entry')
      expect(read).toContain('rows.append((try? list.decode(Entry.self))?.row)')
      expect(read).toContain('count > WearSnapshot.maxScrollLevels { return nil }')
      expect(wearSnapshotSwift).not.toContain('decodeIfPresent([Int?].self')
      expect(wearSnapshotSwift).toContain('$0 >= 0 ? $0 : nil')
      const take = between(wearSnapshotSwift, 'func take(', 'func remove()')
      expect(take.indexOf('remove()')).toBeLessThan(take.indexOf('WearSnapshot.accept'))
    })

    it('hands the positions to the model before the script runs, at a launch and a development reload', () => {
      const offer = between(runtime, 'private func offerSnapshot()', '/// Development builds only.')
      const restore = offer.indexOf('self.model.scroll.restore(positions)')
      expect(restore).toBeGreaterThan(offer.indexOf('snapshots.take('))
      expect(restore).toBeLessThan(offer.indexOf('callNow("__wearRestore"'))
      const init = between(runtime, 'engine = wear_engine_new()', 'deinit {')
      expect(init.indexOf('offerSnapshot()')).toBeLessThan(
        init.indexOf('loadBundledScript(name: "app"'),
      )
      const restart = between(runtime, 'func restartScript(', 'private func postErrorEvent')
      // The model forgets the old screens before the positions arrive: both on the main queue.
      expect(restart.indexOf('self?.model.resetForReload()')).toBeLessThan(
        restart.indexOf('offerSnapshot()'),
      )
    })

    it('scrolls once to the saved row after the level is drawn, and ignores a missing row', () => {
      const apply = between(views, 'private func restoreScroll(', 'private func rowContent')
      expect(apply).toContain(
        'guard model.isTopLevel(level), let saved = model.scroll.takeRestored(level: level)',
      )
      expect(apply).toContain('WearScrollTracker.target(row: saved, rowCount: rows.count)')
      // The saved position is a row index; the list scrolls to that row's identity.
      expect(apply).toContain('let identity = rows[row].identity')
      expect(apply).toContain('proxy.scrollTo(identity, anchor: .top)')
      expect(apply).not.toContain('proxy.scrollTo(row,')
      expect(views).toContain('ScrollViewReader { proxy in')
      expect(views).toContain('.onAppear { restoreScroll(proxy) }')
      expect(wearSnapshotSwift).toContain('row > 0 && row < rowCount ? row : nil')
      expect(wearSnapshotSwift).toContain('return restored.removeValue(forKey: level)')
      // The reader restores the position: no modifier binds it by id.
      expect(views).not.toContain('scrollPosition(')
      expect(views).not.toContain('onScrollGeometryChange')
    })

    it('keeps a restored position that has not been applied when saving again', () => {
      expect(wearSnapshotSwift).toContain('return Resolved(row: row, source: .restored)')
    })

    it('takes the top row from the rows geometry, in screen coordinates', () => {
      const screen = between(
        views,
        'private struct ScreenScroll: View {',
        'private func rowContent',
      )
      // Rows and the line under the navigation bar are measured in the same
      // space; a named space of the list is not visible from its rows.
      expect(screen).toContain('value: Double(geometry.frame(in: .global).minY)\n')
      expect(screen).toContain('- Double(insets(for: row).top)')
      expect(screen).toContain(
        'Double(geometry.frame(in: .global).minY) + Double(geometry.safeAreaInsets.top)',
      )
      expect(screen).not.toContain('.named(')
      expect(screen).not.toContain('.coordinateSpace(')
      expect(screen).toContain('.onPreferenceChange(WearRowTopKey.self)')
      expect(screen).toContain('model.scroll.reportTop(level: level, row: index, edge: edge)')
      expect(screen).toContain('model.scroll.reportAreaTop(level: level, edge: edge)')
      // The report goes to the plain tracker: no state of the view is written.
      expect(screen).not.toMatch(/@State[^\n]*(top|edge|geometry)/i)
      expect(wearSnapshotSwift).toContain(
        'tops.filter { $0.value >= line - edgeTolerance }.min { $0.key < $1.key }?.key',
      )
    })

    it('prefers fresh geometry, falls back to appearance, and names the source', () => {
      const resolved = between(wearSnapshotSwift, 'func resolved()', 'func positions()')
      const restored = resolved.indexOf('source: .restored')
      const geometry = resolved.indexOf('source: .geometry')
      const appearance = resolved.indexOf('source: .appearance')
      expect(restored).toBeGreaterThanOrEqual(0)
      expect(geometry).toBeGreaterThan(restored)
      expect(appearance).toBeGreaterThan(geometry)
      expect(resolved).toContain('stamp > (eventStamp[level] ?? 0)')
      expect(wearSnapshotSwift).toContain('enum Source: String {')
      expect(wearSnapshotSwift).toContain('case geometry, appearance, restored')
      // A row that left the screen no longer holds an edge.
      expect(between(wearSnapshotSwift, 'func disappeared(', 'func reportTop(')).toContain(
        'rowTops[level]?.removeValue(forKey: row)',
      )
      const tracker = between(
        wearSnapshotSwift,
        'final class WearScrollTracker',
        '/// The snapshot file',
      )
      expect(tracker).not.toContain('@Published')
      expect(tracker).not.toContain('ObservableObject')
    })

    it('logs what each level saves, in development builds only', () => {
      const runtime = wearRuntimeSwift()
      const save = between(runtime, 'private func saveSnapshot(', 'private func seedLevels(')
      const log = save.indexOf(
        'print("[wear] scroll save level=\\(level) row=\\(position.row) source=\\(position.source.rawValue) line=\\(line)")',
      )
      expect(log).toBeGreaterThan(save.indexOf('#if DEBUG'))
      expect(log).toBeLessThan(save.indexOf('#endif'))
      expect(save.split('#if DEBUG').length).toBe(2)
    })

    it('learns the line from a probe row held for 0.3 seconds, and chooses the nearest row', () => {
      const t = wearSnapshotSwift
      expect(t).toContain('static let holdSeconds = 0.3')
      expect(t).toContain(
        'init(now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime })',
      )
      // The probe is row 0, or the row a restore scroll targets.
      expect(t).toContain('row == (probeRow[level] ?? 0)')
      expect(t).toContain('func scrollIssued(level: Int, row: Int)')
      expect(views).toContain('model.scroll.scrollIssued(level: level, row: row)')
      // Checked when the value leaves and when positions are resolved; learned once.
      expect(t).toContain(
        'if time - current.since >= WearScrollTracker.holdSeconds { learn(level, current.value) }',
      )
      expect(between(t, 'func resolved()', 'func positions()')).toContain(
        'time - current.since >= WearScrollTracker.holdSeconds',
      )
      expect(between(t, 'private func learn(', 'func reportAreaTop(')).toContain(
        'guard learned[level] == nil else { return }',
      )
      // Own line, else the most recent one of the process, else the area; then appearance.
      const resolved = between(t, 'func resolved()', 'func positions()')
      expect(resolved).toContain('let line = learned[level] ?? lastLearned')
      expect(resolved.indexOf('nearestRow(to: line')).toBeLessThan(
        resolved.indexOf('firstRow(atOrBelow: area'),
      )
      expect(resolved.indexOf('firstRow(atOrBelow: area')).toBeLessThan(
        resolved.indexOf('source: .appearance'),
      )
      expect(t).toContain('return da != db ? da < db : a.key < b.key')
      // Popping a level keeps what the process learned.
      expect(between(t, 'func forget(', 'func restore(')).not.toContain('lastLearned')
      expect(views).toContain('geometry.frame(in: .global).minY')
    })

    it('keeps the screen hidden only until the scroll, with a time limit', () => {
      expect(views).toContain('.opacity(held ? 0 : 1)')
      expect(views).toContain('.task(id: held)')
    })
  })

  describe('Wear OS', () => {
    const runtime = wearRuntimeKt('com.example.a')
    const model = renderModelKt('com.example.a')
    const screen = renderTreeScreenKt('com.example.a')

    it('records the centre item and its offset outside composition', () => {
      expect(model).toContain('val scroll = WearScrollStore()')
      expect(screen).toContain(
        'snapshotFlow { ScrollPosition(listState.centerItemIndex, listState.centerItemScrollOffset) }',
      )
      expect(screen).toContain('.collect { model.scroll.record(level, it) }')
      expect(screen).toContain('LaunchedEffect(listState, level)')
      expect(between(model, 'fun update(', 'fun send(')).toContain('scroll.forget(next.level)')
      expect(model).toContain('val level: Int get() = maxOf(0, depth)')
    })

    it('writes the positions into the envelope when the snapshot is saved', () => {
      const save = between(runtime, 'private fun saveSnapshot(', 'Ui.seedLevels')
      expect(save).toContain('model.scroll.positions()')
      const source = wearSnapshotKt('com.example.a')
      expect(between(source, 'fun encode(', 'fun acceptRestored(')).toContain(
        '.put("scroll", positions)',
      )
    })

    it('hands the positions to the store before the script runs, at a launch and a development reload', () => {
      const offer = between(runtime, 'internal fun offerSnapshot()', 'fun shutdown(')
      const restore = offer.indexOf('model.scroll.restore(it.scroll)')
      expect(restore).toBeGreaterThan(offer.indexOf('snapshots.takeRestored'))
      expect(restore).toBeLessThan(offer.indexOf('callOnJsThread("__wearRestore"'))
      const start = between(runtime, 'fun start()', 'internal fun offerSnapshot()')
      expect(start.indexOf('offerSnapshot()')).toBeLessThan(
        start.indexOf('evaluateAsset("app/app.js")'),
      )
      const channel = wearDevChannelDebugKt('com.example.a')
      expect(between(channel, 'fun WearRuntime.restartScript(', 'RELOAD_FAILED =')).toContain(
        'offerSnapshot = {\n        if (!keepSnapshot) offerSnapshot()\n        offerOpen()\n      },',
      )
    })

    it('creates the list state of a level with its saved position, once, when the item exists', () => {
      expect(screen).toContain('model.scroll.take(level, listItemCount(screen))')
      expect(screen).toContain('ScalingLazyListState(saved.index, saved.offset)')
      expect(screen).toContain('lists.getOrPut(level)')
      const source = wearSnapshotKt('com.example.a')
      expect(source).toContain('val position = restored.remove(level) ?: return null')
      expect(source).toContain('if (position.index < itemCount) position else null')
      expect(source).not.toMatch(/import android\./)
    })
  })

  it('holds both shells to one table of malformed positions', () => {
    const swiftTests = fs.readFileSync(
      path.resolve(
        __dirname,
        '..',
        'host-tests',
        'watchos',
        'Tests',
        'WearShellHostTests',
        'WearSnapshotTests.swift',
      ),
      'utf8',
    )
    const kotlinTests = wearSnapshotTestKt('com.example.a')
    expect(
      between(swiftTests, 'func malformedPositionsAreIgnoredWithoutLosingTheSnapshot(', '@Test'),
    ).toContain('RenderTreeCases.scrollPositions')
    expect(
      between(kotlinTests, 'fun malformedPositionsAreIgnoredWithoutLosingTheSnapshot(', '@Test'),
    ).toContain('RenderTreeCases.scrollPositions')
    const cases = JSON.parse(RENDER_TREE_CASES.scrollPositions) as {
      name: string
      watchos: unknown
      wearos: unknown
      known: boolean[] | null
    }[]
    // At least one case keeps good entries beside a bad one.
    expect(cases.some(row => row.known?.includes(true) && row.known.includes(false))).toBe(true)
    for (const row of cases) {
      if (row.known === null) continue
      expect({ name: row.name, watchos: (row.watchos as unknown[]).length }).toEqual({
        name: row.name,
        watchos: row.known.length,
      })
      expect({ name: row.name, wearos: (row.wearos as unknown[]).length }).toEqual({
        name: row.name,
        wearos: row.known.length,
      })
    }
  })
})

describe('open requests', () => {
  const swift = wearRuntimeSwift()
  const kotlin = wearRuntimeKt('com.example.a')

  it('offers a held request after the snapshot and before the app script, as a string value', () => {
    const init = between(swift, 'engine = wear_engine_new()', 'deinit {')
    const order = [
      'loadBundledScript(name: "bootstrap"',
      'offerSnapshot()',
      'offerOpen()',
      'loadBundledScript(name: "app"',
    ].map(step => init.indexOf(step))
    expect(order.every(at => at > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    const offer = between(swift, 'private func offerOpen()', 'deinit {')
    expect(offer).toContain('WearOpen.shared.offer { [weak self] in')
    expect(offer).toContain('self?.emitPluginEvent("Ui", "open", dataJson: "{}")')
    expect(offer).toContain('callNow("__wearOpen", [.string(text)])')

    const start = between(kotlin, 'fun start()', 'internal fun offerSnapshot()')
    const steps = [
      'evaluateAsset("bootstrap.js")',
      'offerSnapshot()',
      'offerOpen()',
      'evaluateAsset("app/app.js")',
    ].map(step => start.indexOf(step))
    expect(steps.every(at => at > -1)).toBe(true)
    expect([...steps].sort((a, b) => a - b)).toEqual(steps)
    const offered = between(kotlin, 'internal fun offerOpen()', 'fun shutdown(')
    expect(offered).toContain('WearOpen.offer(this) {')
    expect(offered).toContain('emitPluginEvent("Ui", "open", "{}")')
    expect(offered).toContain('callOnJsThread("__wearOpen", listOf(WearArg.Str(it)))')
  })

  it('offers it on every reload, the reload of a test run too (a relaunch of a scenario)', () => {
    const restart = between(swift, 'func restartScript(', 'private func postErrorEvent')
    expect(restart).toContain('if !keepSnapshot { offerSnapshot() }')
    expect(restart).toContain('      offerOpen()\n')
    expect(restart).not.toContain('if !keepSnapshot { offerOpen() }')
    expect(restart.indexOf('offerOpen()')).toBeLessThan(
      restart.indexOf('evaluateScript(source, filename: "app.js"'),
    )
  })

  it('answers Ui.takeOpen with the held request once, and no data without one', () => {
    expect(swift).toContain(
      'case "takeOpen":\n        // The held open request, handed over once; no data when none is held.\n' +
        '        if let text = WearOpen.shared.take() {\n          complete(.json(text))\n' +
        '        } else {\n          complete(.ok)\n        }',
    )
    expect(kotlin).toContain(
      '"takeOpen" -> complete(WearOpen.take()?.let { WearResult.json(it) } ?: WearResult.ok)',
    )
    // Taken once: the holder is empty after the take.
    expect(between(wearOpenSwift, 'func take()', 'private func hold(')).toContain('held = nil')
    expect(between(wearOpenKt('com.example.a'), 'fun take()', 'private fun hold(')).toContain(
      'held = null',
    )
  })

  it('drops the restored scroll positions above the root when seedLevels says so', () => {
    expect(swift).toContain('let scroll: String?')
    expect(swift).toContain(
      'if seed.scroll == "drop" { self.model.scroll.dropRestored(levelsAbove: 0) }\n        self.model.seed(seed.levels)',
    )
    expect(wearSnapshotSwift).toContain('restored = restored.filter { $0.key <= depth }')
    expect(kotlin).toContain('drop = args.optString("scroll") == "drop"')
    expect(kotlin).toContain(
      'if (drop) model.scroll.dropRestored(0)\n        model.seed(levels.filterNotNull())',
    )
    expect(wearSnapshotKt('com.example.a')).toContain(
      'fun dropRestored(levelsAbove: Int) {\n    restored.keys.removeAll { it > levelsAbove }',
    )
  })

  it('reads the request of an intent once, with the secret, and holds it for the new runtime', () => {
    const holder = wearOpenKt('com.example.a')
    // WearOpenTest runs readRequest and takeStringExtras on the JVM.
    expect(between(holder, 'fun read(', 'fun readRequest(')).toContain(
      'readRequest(intent::getStringExtra, intent::removeExtra, fresh) { secret(context) }',
    )
    const read = between(holder, 'fun readRequest(', 'fun takeStringExtras(')
    const removed = read.indexOf(
      'takeStringExtras(listOf(EXTRA_REQUEST, EXTRA_SECRET), get, remove) ?: return',
    )
    expect(removed).toBeGreaterThan(-1)
    expect(holder).toContain('    for (name in names) remove(name)\n    return values')
    expect(removed).toBeLessThan(read.indexOf('if (!fresh) return'))
    expect(read.indexOf('secretMatches(secret(), presented)')).toBeLessThan(
      read.indexOf('submitRaw(text)'),
    )
    expect(kotlin).toContain(
      'WearOpen.claim(this)\n    onIntent { _, intent, fresh -> WearOpen.read(appContext, intent, fresh) }',
    )
    expect(between(kotlin, 'fun shutdown(', 'fun registerPlugin(')).toContain(
      'WearOpen.detach(this)',
    )
    expect(holder).toContain('const val SECRET_PREFERENCES = "wearjs.notifications"')
    expect(holder).toContain('const val SECRET_KEY = "choiceSecret"')
  })

  it('submits the request of a test run only while a development channel exists', () => {
    expect(swift).toContain(
      'case "devchannel.open":\n      // An open request of a test run on a device session, submitted as a\n' +
        "      // shell's source submits one; only while a development channel exists.\n" +
        '      if devChannel != nil { WearOpen.shared.submit(text: payload) }',
    )
    const debugOnly = between(swift, 'case "fetch":', 'default:')
    expect(debugOnly.indexOf('#if DEBUG')).toBeLessThan(
      debugOnly.indexOf('case "devchannel.open":'),
    )
    expect(kotlin).toContain(
      '"devchannel.open" -> if (devChannel != null) WearOpen.submitRaw(payload)',
    )
  })

  it('makes the Wear OS activity single top, so a start while it runs reaches it', () => {
    const files = getPlatformDefinition('wearos').generate({
      plugins: workspacePlugins(),
      projectDir: '/project',
      platformDir: '/project/platforms/wearos',
      config: { appId: 'com.example.a', appName: 'A', appDir: 'app' },
    })
    const manifest = files.find(file => file.path.endsWith('main/AndroidManifest.xml'))
    expect(manifest?.content.toString()).toContain('android:launchMode="singleTop"')
    expect(files.map(file => file.path)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/WearOpen\.kt$/),
        expect.stringMatching(/WearOpenTest\.kt$/),
      ]),
    )
  })

  it('tests the holder, its JSON and the secret on the JVM', () => {
    const tests = wearOpenTestKt('com.example.a')
    for (const name of [
      'writesTheRawRequest',
      'refusesAnUnknownSourceAndAnEmptyRoute',
      'offersTheHeldRequestOnceAndSignalsLaterOnes',
      'keepsTheNewestRequest',
      'aNewRuntimeTakesTheHolderFromAnOldOne',
      'keepsThePreferenceKeyOfTheFirstVersion',
    ]) {
      expect(tests).toContain(`fun ${name}()`)
    }
  })
})
