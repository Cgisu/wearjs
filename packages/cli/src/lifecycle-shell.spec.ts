import {
  renderModelSwift,
  wearAppSwift,
  wearRuntimeSwift,
  wearSnapshotSwift,
} from './platforms/watchos-swift'
import {
  mainActivityKt,
  renderModelKt,
  wearRuntimeKt,
  wearSnapshotKt,
} from './platforms/wearos-kotlin'
import { wearSnapshotTestKt } from './platforms/wearos-kotlin-tests'
import { wearDevChannelDebugKt } from './platforms/wearos-devchannel'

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
    expect(wearAppSwift).toContain('.task(id: scenePhase)')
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
    const report = between(runtime, 'func reportPhase(', '/// Must be called on jsQueue.')
    expect(report).toContain("__wearNativeEvent('Ui', 'lifecycle'")
    expect(report).toContain('if phase == "active" { self.snapshots.remove() }')
    expect(report).toContain('performExpiringActivity')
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
    const restore = init.indexOf('WearSnapshot.restoreScript(text)')
    const app = init.indexOf('loadBundledScript(name: "app"')
    expect(bootstrap).toBeGreaterThanOrEqual(0)
    expect(restore).toBeGreaterThan(bootstrap)
    expect(app).toBeGreaterThan(restore)
    expect(init).toContain('snapshots.take(')
  })

  it('does not restore on the debug script restart, and discards a saved snapshot', () => {
    const runtime = wearRuntimeSwift()
    const restart = between(runtime, 'func restartScript(', 'private func reportReloadFailure')
    expect(restart).toContain('snapshots.remove()')
    expect(restart).not.toContain('restoreScript')
    expect(restart).not.toContain('snapshots.take')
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
    expect(wearSnapshotSwift).toContain('JSON.parse(')
    expect(wearSnapshotSwift).toContain('catch (e) {}')
    expect(wearSnapshotSwift).toContain('\\\\u2028')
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
      'runtime.reportPhase("active")',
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
    expect(report).toContain("__wearNativeEvent('Ui', 'lifecycle'")
    expect(report).toContain('if (phase == "active") snapshots.remove()')
  })

  it('keeps the file where backups and transfers do not reach it', () => {
    expect(runtime).toContain('appContext.noBackupFilesDir')
  })

  it('defines __WEAR_RESTORE__ after bootstrap.js and before the app bundle', () => {
    const start = between(runtime, 'fun start(launchIntent', 'fun shutdown(')
    const bootstrap = start.indexOf('evaluateAsset("bootstrap.js")')
    const restore = start.indexOf('WearSnapshot.restoreScript(it)')
    const app = start.indexOf('evaluateAsset("app/app.js")')
    expect(bootstrap).toBeGreaterThanOrEqual(0)
    expect(restore).toBeGreaterThan(bootstrap)
    expect(app).toBeGreaterThan(restore)
    expect(start).toContain('snapshots.take(version, build)')
  })

  it('handles saveSnapshot and seedLevels, and seeds the level cache without drawing', () => {
    expect(runtime).toContain('"saveSnapshot" -> saveSnapshot(argsJson, complete)')
    expect(runtime).toContain('"seedLevels" -> seedLevels(argsJson, complete)')
    const model = renderModelKt('com.example.a')
    expect(between(model, 'fun seed(', 'fun update(')).toContain('levels.value = payloads')
  })

  it('does not restore on the debug script restart', () => {
    const channel = wearDevChannelDebugKt('com.example.a')
    const restart = between(channel, 'fun WearRuntime.restartScript(', 'RELOAD_FAILED =')
    expect(restart).toContain('snapshots.remove()')
    expect(restart).not.toContain('restoreScript')
    expect(restart).not.toContain('snapshots.take')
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
    ]) {
      expect(tests).toContain(`fun ${name}()`)
    }
    expect(tests).not.toContain('android.util.Log')
  })
})
