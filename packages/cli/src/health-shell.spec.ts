import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { addPlatform } from './commands/add'
import { initProject } from './commands/init'
import { syncProject } from './commands/sync'
import { CONFIG_FILE, loadConfig, validateConfig, writeConfig } from './config'
import { CONFIG_SPEC, configJsonSchema } from './config-spec'
import { getPlatformDefinition } from './platforms'
import { healthManifestPermissions } from './platforms/wearos'
import {
  installWorkspacePlugins,
  workspacePlugins,
  workspacePluginsOf,
} from '../test/workspace-plugins'

const base = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
const SHARE = 'A reads your heart rate and energy during a workout.'
const UPDATE = 'A saves your finished workouts to Health.'
const withHealth = {
  ...base,
  capabilities: { health: true },
  watchos: { healthShareUsageDescription: SHARE, healthUpdateUsageDescription: UPDATE },
}

type Files = ReturnType<ReturnType<typeof getPlatformDefinition>['generate']>

const generate = (platform: 'watchos' | 'wearos', config: object): Files =>
  getPlatformDefinition(platform).generate({
    plugins: workspacePlugins(),
    projectDir: '/p',
    platformDir: `/p/platforms/${platform}`,
    config: config as never,
  })

const find = (files: Files, suffix: string) => files.find(f => f.path.endsWith(suffix))
const text = (files: Files, suffix: string): string => {
  const file = find(files, suffix)
  if (!file) throw new Error(`missing ${suffix}`)
  return file.content.toString()
}

const KOTLIN = 'wearjs/shell/'
const MANIFEST = 'AndroidManifest.xml'
const GRADLE = 'app/build.gradle'

/**
 * The entry of the generated table of plugins the project could enable
 * (`WearGenerated.disabledPlugins` on watchOS, `WearGenerated.DISABLED_PLUGINS`
 * on Wear OS): the plugin and the setting its DISABLED message quotes.
 */
const disabledEntry = (platform: 'watchos' | 'wearos', plugin: string, key: string): string =>
  `${JSON.stringify(plugin)}${platform === 'watchos' ? ':' : ' to'} ${JSON.stringify(`"capabilities": { "${key}": true }`)},`

/** The runtime line that answers a call to a plugin of that table with DISABLED. */
const DISABLED_LOOKUP = {
  watchos: 'if let setting = WearGenerated.disabledPlugins[plugin] {',
  wearos: 'val setting = WearGenerated.DISABLED_PLUGINS[plugin]',
} as const

describe('health usage descriptions', () => {
  it('are strings in the configuration spec and the JSON Schema', () => {
    const fields = CONFIG_SPEC.watchos.fields
    expect(fields.healthShareUsageDescription.type).toBe('string')
    expect(fields.healthUpdateUsageDescription.type).toBe('string')
    const schema = configJsonSchema() as any
    expect(schema.properties.watchos.properties.healthShareUsageDescription).toMatchObject({
      type: 'string',
    })
  })

  it('are required when the capability is on, with a message naming the key', () => {
    expect(() => validateConfig({ ...base, capabilities: { health: true } })).toThrow(
      'capabilities.health is true, so watchos.healthShareUsageDescription is required',
    )
    expect(() =>
      validateConfig({
        ...base,
        capabilities: { health: true },
        watchos: { healthShareUsageDescription: SHARE },
      }),
    ).toThrow('watchos.healthUpdateUsageDescription is required')
    expect(() =>
      validateConfig({
        ...base,
        capabilities: { health: true },
        watchos: { healthShareUsageDescription: SHARE, healthUpdateUsageDescription: '  ' },
      }),
    ).toThrow('watchos.healthUpdateUsageDescription must be a non-empty string')
    expect(() => validateConfig(withHealth)).not.toThrow()
  })

  it('are not needed while the capability is off, and must be strings when given', () => {
    expect(() => validateConfig(base)).not.toThrow()
    expect(() => validateConfig({ ...base, capabilities: { health: false } })).not.toThrow()
    expect(() => validateConfig({ ...base, watchos: { healthShareUsageDescription: 3 } })).toThrow(
      'watchos.healthShareUsageDescription must be a non-empty string',
    )
  })

  it('stop the generator when the capability is on and one is missing', () => {
    expect(() => generate('watchos', { ...base, capabilities: { health: true } })).toThrow(
      'watchos.healthShareUsageDescription is required',
    )
  })
})

describe('health capability off', () => {
  it.each([[undefined], [{ health: false }]])('generates nothing health-related (%p)', caps => {
    const config = caps === undefined ? base : { ...base, capabilities: caps }
    const watch = generate('watchos', config)
    const wear = generate('wearos', config)
    const yml = text(watch, 'project.yml')
    for (const key of [
      'healthkit',
      'entitlements',
      'NSHealthShareUsageDescription',
      'NSHealthUpdateUsageDescription',
      'WKBackgroundModes',
      'UIBackgroundModes',
      'workout-processing',
    ]) {
      expect(yml).not.toContain(key)
    }
    expect(find(watch, 'WearHealth.swift')).toBeUndefined()
    expect(find(watch, 'WearHealthModel.swift')).toBeUndefined()
    const app = text(watch, 'WearApp.swift')
    expect(app).not.toContain('WearAppEvents.onWorkoutRecovery {')
    expect(app).not.toContain('WearHealthSource')
    for (const file of watch.filter(f => f.path.endsWith('.swift'))) {
      expect(file.content.toString()).not.toContain('HealthKit')
    }

    const manifest = text(wear, MANIFEST)
    for (const key of [
      'BODY_SENSORS',
      'READ_HEART_RATE',
      'ACTIVITY_RECOGNITION',
      'FOREGROUND_SERVICE',
      '<service',
      'foregroundServiceType',
      'POST_NOTIFICATIONS',
      'POST_PROMOTED_NOTIFICATIONS',
    ]) {
      expect(manifest).not.toContain(key)
    }
    const gradle = text(wear, GRADLE)
    expect(gradle).not.toContain('health-services-client')
    expect(gradle).not.toContain('com.google.guava')
    expect(gradle).not.toContain('wear-ongoing')
    expect(gradle).not.toContain('skip-metadata-version-check')
    expect(find(wear, 'WearHealth.kt')).toBeUndefined()
    expect(find(wear, 'WearHealthModel.kt')).toBeUndefined()
    expect(find(wear, 'WearHealthModelTest.kt')).toBeUndefined()
    expect(text(wear, 'WearRuntime.kt')).not.toContain('WearHealthSource')
  })

  it('keeps the disabled answer for a call to the plugin', () => {
    for (const platform of ['watchos', 'wearos'] as const) {
      const files = generate(platform, base)
      expect(
        text(files, platform === 'watchos' ? 'WearGenerated.swift' : 'WearGenerated.kt'),
      ).toContain(disabledEntry(platform, 'Health', 'health'))
      expect(
        text(files, platform === 'watchos' ? 'WearRuntime.swift' : 'WearRuntime.kt'),
      ).toContain(DISABLED_LOOKUP[platform])
    }
  })
})

describe('health capability on, watchOS', () => {
  const files = generate('watchos', withHealth)
  const yml = text(files, 'project.yml')

  it('declares the HealthKit entitlement on the watch target only', () => {
    expect(yml).toContain('path: Watch.entitlements')
    expect(yml).toContain('com.apple.developer.healthkit: true')
    expect(yml).toContain('com.apple.developer.healthkit.access: []')
    expect(yml.match(/entitlements:/g)).toHaveLength(1)
    const container = yml.slice(yml.indexOf('AContainer:\n  type'))
    expect(container).not.toContain('healthkit')
  })

  it('writes both usage descriptions from the configuration and the background mode', () => {
    expect(yml).toContain(`NSHealthShareUsageDescription: ${JSON.stringify(SHARE)}`)
    expect(yml).toContain(`NSHealthUpdateUsageDescription: ${JSON.stringify(UPDATE)}`)
    expect(yml).toMatch(
      /WKBackgroundModes:\n\s+- workout-processing\n\s+UIBackgroundModes:\n\s+- audio\n/,
    )
    expect(find(files, '.gitignore')!.content.toString()).toContain('Watch.entitlements')
  })

  it('generates the HealthKit sources and no synthetic source', () => {
    const source = text(files, 'Sources/WearHealth.swift')
    expect(source).toContain('HKWorkoutSession(healthStore: store, configuration: configuration)')
    expect(source).toContain('session.associatedWorkoutBuilder()')
    expect(source).toContain('HKLiveWorkoutDataSource(')
    expect(source).toContain('HKAnchoredObjectQuery(')
    expect(source).toContain('requestAuthorization(toShare: [HKObjectType.workoutType()]')
    expect(source).toContain('recoverActiveWorkoutSession')
    expect(source).toContain('builder.finishWorkout')
    expect(source).toContain('builder.discardWorkout()')
    expect(source).toContain('import HealthKit')
    const runtime = text(files, 'WearRuntime.swift')
    expect(text(files, 'Sources/WearHealthPlugin.swift')).toContain('WearHealthSource.shared')
    expect(runtime).not.toContain('Health')
    expect(runtime).not.toContain('streamHeartRate')
    expect(runtime).not.toContain('Demo heart-rate source')
    expect(runtime).not.toContain('Int.random')
    expect(text(files, 'WearGenerated.swift')).not.toContain('"Health"')
    // HealthKit appears in no other source.
    for (const file of files.filter(f => f.path.endsWith('.swift'))) {
      if (file.path.endsWith('WearHealth.swift')) continue
      expect(file.content.toString()).not.toMatch(/import HealthKit/)
    }
  })

  it('saves the workout by default and maps the metrics to the documented types', () => {
    const model = text(files, 'Sources/WearHealthModel.swift')
    expect(model).toContain('(args["save"] as? Bool) ?? true')
    const source = text(files, 'Sources/WearHealth.swift')
    expect(source).toContain('HKQuantityType(.heartRate)')
    expect(source).toContain('HKQuantityType(.stepCount)')
    expect(source).toContain('HKQuantityType(.activeEnergyBurned)')
    expect(source).toContain('HKUnit.count().unitDivided(by: .minute())')
    expect(source).toContain('.kilocalorie()')
  })

  // The system's pause control on the workout display, and pressing the
  // Digital Crown and the side button together, arrive as a pause-or-resume
  // request that the app answers.
  it('pauses or resumes the session when the system asks for it', () => {
    const source = text(files, 'Sources/WearHealth.swift')
    const handler = source.slice(source.indexOf('didGenerate event: HKWorkoutEvent'))
    expect(handler).toContain('guard event.type == .pauseOrResumeRequest else { return }')
    expect(handler).toContain('guard workoutSession === self.session else { return }')
    expect(handler).toContain('case .running: workoutSession.pause()')
    expect(handler).toContain('case .paused: workoutSession.resume()')
  })

  it('pauses and resumes on the calls of the app and answers when the session reports the state', () => {
    const source = text(files, 'Sources/WearHealth.swift')
    expect(source).toContain('case "pauseWorkout": self.pauseWorkout(complete)')
    expect(source).toContain('case "resumeWorkout": self.resumeWorkout(complete)')
    expect(source).toContain('case "getWorkout": self.getWorkout(complete)')
    const pause = source.slice(source.indexOf('private func pauseWorkout('))
    expect(pause.slice(0, pause.indexOf('\n  }\n'))).toContain(
      '      pauseAnswers.append(complete)\n      session?.pause()',
    )
    const resume = source.slice(source.indexOf('private func resumeWorkout('))
    expect(resume.slice(0, resume.indexOf('\n  }\n'))).toContain(
      '      resumeAnswers.append(complete)\n      session?.resume()',
    )
    // The state comes from the delegate, whoever changed it: the app, or the
    // system's pause control.
    const changed = source.slice(source.indexOf('didChangeTo toState: HKWorkoutSessionState'))
    expect(changed).toContain('case .paused, .running:')
    expect(changed).toContain('self.report(paused: toState == .paused)')
    // A workout that ends fails the calls still waiting.
    const abandon = source.slice(source.indexOf('private func abandon()'))
    expect(abandon.slice(0, abandon.indexOf('\n  }\n'))).toContain(
      'failChanges("the workout ended")',
    )
  })

  it('answers getWorkout after the recovery requests in flight, with a recovered session as it is', () => {
    const source = text(files, 'Sources/WearHealth.swift')
    const recover = source.slice(source.indexOf('func recoverActiveWorkout()'))
    const body = recover.slice(0, recover.indexOf('\n  }\n'))
    // Counted on the plugin's queue before the request is sent, so a call of
    // the script, which comes after registration, waits for it.
    expect(body).toContain(
      '    queue.async {\n      self.recoveries += 1\n      self.store.recoverActiveWorkoutSession',
    )
    expect(body).toContain('self.recoveries -= 1')
    expect(body).toContain('self.answerWorkoutQueries()')
    expect(source).toContain('if recoveries > 0 {\n      workoutQueries.append(complete)')
    expect(source).toContain('state.recovered(activity, paused: session.state == .paused)')
    // Every workout event carries the state the app knows, paused included.
    expect(source).not.toContain('WearHealthModel.workout(active: true')
    expect(text(files, 'Sources/WearHealthModel.swift')).toContain(
      '["active": true, "activity": (activity ?? .other).rawValue, "paused": paused]',
    )
  })

  it('reads daily totals with one statistics query per type and rejects as documented', () => {
    const source = text(files, 'Sources/WearHealth.swift')
    const model = text(files, 'Sources/WearHealthModel.swift')
    expect(source).toContain('HKQuantityType(.distanceWalkingRunning)')
    expect(source).toContain('HKQuantityType(.basalEnergyBurned)')
    expect(source).toContain('HKStatisticsQuery(')
    expect(source).toContain('.cumulativeSum')
    expect(source).toContain('Calendar.current.startOfDay(for: now)')
    expect(source).toContain('group.notify(queue: queue)')
    expect(source).toContain('.errorNoData')
    expect(source).toContain('.errorAuthorizationNotDetermined')
    expect(source).toContain(
      'Health.getDailyTotals failed: call requestPermissions with { daily: [...] } first',
    )
    expect(source).toContain('args["daily"]')
    expect(model).toContain('"daily": daily.map { $0.rawValue }')
    expect(model).toContain('(value * 10).rounded() / 10')
  })

  it('reads the heart rate live or from the newest stored sample', () => {
    const source = text(files, 'Sources/WearHealth.swift')
    expect(source).toContain('case "readHeartRate"')
    expect(source).toContain('HKSampleQuery(sampleType: type, predicate: nil, limit: 1')
    expect(source).toContain('HKSampleSortIdentifierEndDate')
    expect(source).toContain('"measured"')
    expect(source).toContain('"stored"')
    expect(text(files, 'Sources/WearHealthModel.swift')).toContain('maxAgeMs')
  })

  it('updates the daily totals only while the app is in front', () => {
    const source = text(files, 'Sources/WearHealth.swift')
    expect(source).toContain('HKObserverQuery(sampleType: type')
    expect(source).toContain('emit("dailyTotals", totals)')
    expect(source).toContain('WKApplication.didBecomeActiveNotification')
    expect(source).toContain('WKApplication.willResignActiveNotification')
    expect(source).toContain('if value { startObservers() } else { stopObservers() }')
  })

  it('recovers a workout through the hook its launch adds to the app delegate', () => {
    const app = text(files, 'WearApp.swift')
    expect(app).toContain('@WKApplicationDelegateAdaptor(WearAppDelegate.self)')
    expect(app).toContain('func handleActiveWorkoutRecovery()')
    expect(app).not.toContain('WearHealthSource')
    expect(text(files, 'WearPlugins.swift')).toContain('  WearHealthPlugin.launch()\n')
    expect(text(files, 'Sources/WearHealthPlugin.swift')).toContain(
      'WearAppEvents.onWorkoutRecovery { WearHealthSource.shared.recoverActiveWorkout() }',
    )
  })

  // A workout session outlives the process, and the system calls the recovery
  // hook on some of the starts that follow only. On a start without it the
  // plugin has to ask for the session itself: otherwise the app can neither
  // end that workout nor begin another.
  it('asks for a workout that is still active at every start, after the handler is registered', () => {
    const plugin = text(files, 'Sources/WearHealthPlugin.swift')
    const register = plugin.slice(plugin.indexOf('static func register('))
    expect(register).toContain('    source.recoverActiveWorkout()\n  }')
    expect(register.indexOf('runtime.registerPlugin("Health")')).toBeLessThan(
      register.indexOf('source.recoverActiveWorkout()'),
    )
    // A session that both requests return is taken once.
    expect(text(files, 'Sources/WearHealthModel.swift')).toContain(
      'mutating func recovered(_ activity: WearHealthActivity, paused: Bool = false) -> Bool {\n    guard phase == .idle else { return false }',
    )
  })

  it('registers from its own file, answers through the call and sends events through the runtime', () => {
    const plugin = text(files, 'Sources/WearHealthPlugin.swift')
    expect(text(files, 'WearPlugins.swift')).toContain('  WearHealthPlugin.register(runtime)\n')
    expect(plugin).toContain('runtime.registerPlugin("Health")')
    expect(plugin).toContain('runtime?.emitPluginEvent("Health", event, dataJson:')
    expect(plugin).toContain(
      'source.handle(method: method, argsJson: argsJson, complete: complete)',
    )
  })
})

describe('health capability on, Wear OS', () => {
  const files = generate('wearos', withHealth)
  const manifest = text(files, MANIFEST)
  const gradle = text(files, GRADLE)

  it('declares the permissions for the default target API', () => {
    // API 36: READ_HEART_RATE, and BODY_SENSORS for the watches up to API 35.
    expect(manifest).toContain('android.permission.BODY_SENSORS" android:maxSdkVersion="35" />')
    expect(manifest).toContain('android.permission.health.READ_HEART_RATE" />')
    expect(manifest).not.toContain('BODY_SENSORS_BACKGROUND')
    expect(manifest).not.toContain('READ_HEALTH_DATA_IN_BACKGROUND')
    for (const name of [
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_HEALTH',
      'ACTIVITY_RECOGNITION',
    ]) {
      expect(manifest).toContain(`android.permission.${name}"`)
    }
  })

  it('follows the target API level', () => {
    const at = (targetSdkVersion: number) =>
      text(generate('wearos', { ...withHealth, wearos: { targetSdkVersion } }), MANIFEST)
    expect(at(35)).not.toContain('maxSdkVersion')
    expect(at(35)).toContain('android.permission.BODY_SENSORS" />')
    expect(at(35)).not.toContain('READ_HEART_RATE')
    expect(at(36)).toContain('android.permission.BODY_SENSORS" android:maxSdkVersion="35" />')
    expect(at(36)).toContain('android.permission.health.READ_HEART_RATE" />')
    const [health] = workspacePluginsOf('@wearjs/plugin-health')
    expect(healthManifestPermissions(health, 34).map(p => p.name)).not.toContain(
      'android.permission.health.READ_HEART_RATE',
    )
    expect(
      healthManifestPermissions(health, 36).find(p => p.name.endsWith('BODY_SENSORS')),
    ).toEqual({
      name: 'android.permission.BODY_SENSORS',
      maxSdkVersion: 35,
    })
  })

  it('declares the workout service as a private foreground service of the health type', () => {
    expect(manifest).toContain('android:name="wearjs.shell.WearWorkoutService"')
    expect(manifest).toContain('android:foregroundServiceType="health"')
    expect(manifest).toMatch(/WearWorkoutService"\s+android:exported="false"/)
    // The workout takes no location data, so the location type is not declared.
    expect(manifest).not.toContain('location')
  })

  it('depends on Health Services with exact versions, and needs no compiler flag for it', () => {
    expect(gradle).toContain("implementation 'androidx.health:health-services-client:1.1.0'")
    expect(gradle).toContain("implementation 'com.google.guava:guava:31.1-android'")
    // 1.1.0 is built with Kotlin 2.1, which the project's Kotlin 2.1 compiler reads.
    expect(gradle).not.toContain('skip-metadata-version-check')
    expect(gradle).not.toContain('freeCompilerArgs')
  })

  it('gives the Gradle daemon the heap that dexing those libraries needs', () => {
    expect(text(files, 'gradle.properties')).toContain('org.gradle.jvmargs=-Xmx2048m')
  })

  it('generates the sources and the JVM test, and no synthetic source', () => {
    for (const name of ['WearHealth.kt', 'WearHealthModel.kt', 'WearHealthModelTest.kt']) {
      expect(find(files, name)).toBeDefined()
    }
    expect(find(files, 'WearHealth.kt')!.path).toContain(KOTLIN)
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('WearHealthSource')
    expect(runtime).not.toContain('streamHeartRate')
    expect(runtime).not.toContain('healthStreaming')
    expect(text(files, 'WearGenerated.kt')).not.toContain('"Health"')
    const source = text(files, 'WearHealth.kt')
    expect(source).toContain('measureClient')
    expect(source).toContain('exerciseClient')
    expect(source).toContain('getCapabilitiesAsync()')
    expect(source).toContain('ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH')
    expect(source).toContain('startExerciseAsync(config)')
    expect(source).toContain('DataType.STEPS_TOTAL')
    expect(source).toContain('DataType.CALORIES_TOTAL')
    expect(text(files, 'WearHealthModel.kt')).toContain(
      '"android.permission.health.READ_HEART_RATE"',
    )
  })

  it('shows the workout as a Live Update on Wear OS 7 and an ongoing activity below that', () => {
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS" />')
    expect(manifest).toContain('android.permission.POST_PROMOTED_NOTIFICATIONS" />')
    expect(gradle).toContain("implementation 'androidx.wear:wear-ongoing:1.1.0'")
    expect(gradle).toContain("implementation 'androidx.core:core:1.19.1'")
    expect(text(files, 'res/drawable/wearjs_workout.xml')).toContain('<vector')
    // The plugin works without the sessions plugin: nothing of it is generated.
    expect(files.filter(file => /Session|wearjs_session/.test(file.path))).toEqual([])
    const source = text(files, 'WearHealth.kt')
    expect(source).not.toContain('wearjs_session')
    expect(source).toContain('NotificationManagerCompat.from(this).canPostPromotedNotifications()')
    expect(source).toContain('.setRequestPromotedOngoing(true)')
    expect(source).toContain('.setStaticIcon(R.drawable.wearjs_workout)')
    expect(source).toContain('ongoing.setTouchIntent(open)')
    // The active time comes from Health Services and stands still in a pause.
    expect(source).toContain('update.activeDurationCheckpoint')
    expect(source).toContain('Status.StopwatchPart(zero, paused)')
    expect(source).toContain('if (!time.differsFrom(shown)) return')
    expect(text(files, 'WearWorkoutNotificationTest.kt')).toContain('usesLiveUpdate(37, true)')
  })

  it('asks for the notification permission once the workout runs, and shows the notification once allowed', () => {
    const source = text(files, 'WearHealth.kt')
    // After the answer to startWorkout: a refusal changes nothing for the workout.
    expect(source).toMatch(
      /answer\?\.invoke\(WearResult\.ok\)\n\s*\/\/[^\n]*\n\s*if \(inFront\) askForNotifications\(\)/,
    )
    expect(source.match(/askForNotifications\(\)/g)).toHaveLength(1)
    expect(source).toContain('if (inFront) WearWorkoutService.showOnceAllowed()')
    expect(text(files, 'WearHealthPlugin.kt')).toContain(
      'WearPermissions.askForNotifications(runtime)',
    )
  })

  it('starts the service again for a recovered workout that has none', () => {
    const source = text(files, 'WearHealth.kt')
    const recover = source.slice(source.indexOf('private fun recoverOwnedExercise()'))
    expect(recover.slice(0, recover.indexOf('\n  }\n'))).toContain(
      'if (!WearWorkoutService.running && HealthPermissionSet.mayRunHealthService(',
    )
  })

  it('reads the result of a Health Services future of Void as nullable', () => {
    // The result is always null; a lambda parameter of the inferred type Void
    // gets Kotlin's null check, which ended the process when a workout started.
    const source = text(files, 'WearHealth.kt')
    const calls = [...source.matchAll(/(\w+Async)\([^)]*\)\.whenDone\(executor, \{([^\n]*)/g)]
    const voidCalls = calls.filter(([, method]) =>
      /^(start|end|pause|resume|prepare|flush|markLap)Exercise|^markLapAsync/.test(method),
    )
    expect(voidCalls.map(([, method]) => method).sort()).toEqual([
      'endExerciseAsync',
      'pauseExerciseAsync',
      'resumeExerciseAsync',
      'startExerciseAsync',
    ])
    for (const [, method, rest] of voidCalls) {
      expect(`${method}: ${rest.trim()}`).toBe(`${method}: _: Void? ->`)
    }
  })

  it('pauses and resumes the exercise and takes the state from its updates', () => {
    const source = text(files, 'WearHealth.kt')
    expect(source).toContain('"pauseWorkout" -> pauseWorkout(complete)')
    expect(source).toContain('"resumeWorkout" -> resumeWorkout(complete)')
    expect(source).toContain('"getWorkout" -> getWorkout(complete)')
    expect(source).toContain('client.exerciseClient.pauseExerciseAsync()')
    expect(source).toContain('client.exerciseClient.resumeExerciseAsync()')
    // Paused is a paused state of an update, running the active one; the
    // states on the way change nothing.
    expect(source).toContain('exerciseState.isPaused -> true')
    expect(source).toContain('exerciseState == ExerciseState.ACTIVE -> false')
    expect(source).toContain('settledPaused(exerciseState)?.let { report(it) }')
    // Nothing but the app pauses the exercise: auto-pause stays off.
    expect(source).toContain('isAutoPauseAndResumeEnabled = false')
    const ended = source.slice(source.indexOf('private fun workoutEnded()'))
    expect(ended.slice(0, ended.indexOf('\n  }\n'))).toContain('failChanges("the workout ended")')
  })

  it('answers getWorkout after the lookup and the first update of a recovered exercise', () => {
    const source = text(files, 'WearHealth.kt')
    expect(source).toContain('if (lookingUp || state.awaitingFirstReport) {')
    const recover = source.slice(source.indexOf('private fun recoverOwnedExercise()'))
    const body = recover.slice(0, recover.indexOf('\n  }\n'))
    expect(body).toContain('exercise.setUpdateCallback(updateCallback)')
    expect(body).toContain('lookingUp = false')
    // The app is told of a recovered exercise with its first update, which
    // says whether it is paused.
    expect(body).not.toContain('emit("workout"')
    expect(text(files, 'WearHealthModel.kt')).toContain('awaitingFirstReport = true')
  })

  it('reads daily totals through a passive listener that only lives while the app is in front', () => {
    const source = text(files, 'WearHealth.kt')
    expect(source).toContain('passiveMonitoringClient')
    expect(source).toContain('PassiveListenerConfig.builder().setDataTypes(types).build()')
    expect(source).toContain('supportedDataTypesPassiveMonitoring')
    expect(source).toContain('clearPassiveListenerCallbackAsync()')
    expect(source).toContain('DataType.STEPS_DAILY')
    expect(source).toContain('DataType.DISTANCE_DAILY')
    expect(source).toContain('DataType.CALORIES_DAILY')
    expect(source).toContain('wearjs/daily-totals.json')
    expect(source).toContain('StandardCopyOption.ATOMIC_MOVE')
    expect(source).toContain('emit("dailyTotals"')
    expect(source).toContain(
      'Health.getDailyTotals failed: call requestPermissions with { daily: [...] } first',
    )
    expect(source).not.toContain('setPassiveListenerServiceAsync')
  })

  it('reads one heart-rate value with the app in front and unregisters on every path', () => {
    const source = text(files, 'WearHealth.kt')
    expect(source).toContain('supportedDataTypesMeasure')
    expect(source).toContain('DataTypeAvailability.AVAILABLE')
    expect(source).toContain('READ_TIMEOUT_MS')
    expect(source).toContain('unregisterMeasureCallbackAsync(DataType.HEART_RATE_BPM, callback)')
    expect(source).toContain(
      'Health.readHeartRate failed: the app must be in front to read the sensor',
    )
    expect(text(files, 'WearHealthModel.kt')).toContain('class DailyTotalsCache')
  })

  it('tests the daily cache on the JVM: day rollover, yesterday, rounding, absent metrics', () => {
    const test = text(files, 'WearHealthModelTest.kt')
    expect(test).toContain('aValueForYesterdayIsNeverReportedAsTodays')
    expect(test).toContain('whenTheDayRollsOverTheOldValuesDrop')
    expect(test).toContain('todaysTotalsHaveRoundedValuesAndLeaveOutMetricsWithoutOne')
  })

  it('takes a log sink in the source and keeps android.util.Log out of the model', () => {
    expect(text(files, 'WearHealth.kt')).not.toContain('android.util.Log')
    expect(text(files, 'WearHealthModel.kt')).not.toContain('android.util.Log')
    expect(text(files, 'WearHealthPlugin.kt')).toContain('runtime::log')
    expect(text(files, 'WearRuntime.kt')).toContain('android.util.Log.w("wear", message)')
  })

  it('registers the handler from its own file, tells it the phase and detaches it', () => {
    const plugin = text(files, 'WearHealthPlugin.kt')
    expect(text(files, 'WearPlugins.kt')).toContain(
      'wearjs.shell.WearHealthPlugin.register(runtime)',
    )
    expect(plugin).toContain('WearHealthSource(')
    expect(plugin).toContain('runtime.registerPlugin("Health")')
    expect(plugin).toContain('runtime.onPhase(source::onPhase)')
    expect(plugin).toContain('runtime.onShutdown(source::detach)')
    // The prompt goes through the activity's launcher; without an activity the call fails.
    expect(plugin).toContain('runtime::requestPermissions')
    const runtime = text(files, 'WearRuntime.kt')
    expect(runtime).not.toContain('healthSource')
    expect(runtime).not.toContain('registerPlugin("Health")')
  })

  it('asks for runtime permissions from the activity', () => {
    const activity = text(files, 'MainActivity.kt')
    expect(activity).toContain('ActivityResultContracts.RequestMultiplePermissions()')
    expect(activity).toContain('runtime.permissionPrompt')
  })

  it('opens one permission request at a time and answers each with its own result', () => {
    const activity = text(files, 'MainActivity.kt')
    // A launch while a request is open comes back at once, unanswered by the user.
    expect(activity.match(/permissionLauncher\.launch\(/g)).toHaveLength(1)
    expect(activity).toContain('if (permissionRequests.size == 1) askNextPermissions()')
    // The next request opens before the answer runs, which may ask again.
    expect(activity).toContain(
      'val answered = permissionRequests.removeFirstOrNull()\n      askNextPermissions()\n      answered?.second?.invoke()',
    )
  })

  it('tests the model on the JVM: permissions by API level and the workout phases', () => {
    const test = text(files, 'WearHealthModelTest.kt')
    expect(test).toContain('heartRateUsesTheLegacyPermissionUnlessDeviceAndTargetAreApi36')
    expect(test).toContain('workoutRunsThroughItsPhases')
    expect(test).toContain('samplesCarryTheUnitOfTheirMetric')
    expect(test).toContain('pausedIsAStateOfAnActiveWorkoutOnly')
    expect(test).toContain('aPauseIsAskedOnceAndAnsweredByTheReportOfThePausedState')
    expect(test).toContain('aRecoveredExerciseIsToldWithItsFirstReport')
  })
})

/** Why Swift cannot be built for the Mac here, or undefined when it can. */
const swiftUnavailable = (): string | undefined => {
  if (process.platform !== 'darwin') return 'needs macOS'
  if (spawnSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' }).status !== 0) {
    return 'needs Xcode (xcrun --find swiftc failed)'
  }
  return undefined
}

/**
 * The generated watchOS model driven through the workout phases. It imports
 * Foundation only, so it builds for the Mac; each line is a step and what the
 * model answered.
 */
const SWIFT_MODEL_STEPS = String.raw`import Foundation

func show(_ change: WearHealthWorkoutState.Change) -> String {
  switch change {
  case .done: return "done"
  case .ask: return "ask"
  case .wait: return "wait"
  case .noWorkout: return "noWorkout"
  case .refused(let reason): return "refused: \(reason)"
  }
}

func json(_ state: WearHealthWorkoutState) -> String {
  WearHealthModel.json(WearHealthModel.workout(state))
}

var state = WearHealthWorkoutState()
print("pause without a workout: \(show(state.requestPause(true)))")
print("resume without a workout: \(show(state.requestPause(false)))")
print("start: \(state.requestStart(.running) ?? "nil")")
print("pause while starting: \(show(state.requestPause(true)))")
print("paused reported while starting: \(state.reported(paused: true))")
print("started: \(state.started())")
print("state: \(json(state))")
print("pause: \(show(state.requestPause(true)))")
print("pause again: \(show(state.requestPause(true)))")
print("resume while pausing: \(show(state.requestPause(false)))")
print("running reported: \(state.reported(paused: false))")
print("paused reported: \(state.reported(paused: true))")
print("paused reported again: \(state.reported(paused: true))")
print("state: \(json(state))")
print("pause when paused: \(show(state.requestPause(true)))")
print("resume: \(show(state.requestPause(false)))")
print("pause while resuming: \(show(state.requestPause(true)))")
print("running reported: \(state.reported(paused: false))")
print("resume when running: \(show(state.requestPause(false)))")
print("pause: \(show(state.requestPause(true)))")
state.changeFailed()
print("pause after a failed change: \(show(state.requestPause(true)))")
print("paused reported: \(state.reported(paused: true))")
print("end: \(state.requestEnd() ?? "nil")")
print("pause while ending: \(show(state.requestPause(true)))")
print("running reported while ending: \(state.reported(paused: false))")
print("state: \(json(state))")
print("ended: \(state.ended())")
print("state: \(json(state))")
print("recovered paused: \(state.recovered(.walking, paused: true))")
print("state: \(json(state))")
print("recovered again: \(state.recovered(.running))")
print("pause when paused: \(show(state.requestPause(true)))")
print("resume: \(show(state.requestPause(false)))")
print("running reported: \(state.reported(paused: false))")
print("state: \(json(state))")
`

const swiftReason = swiftUnavailable()
const runSwift = swiftReason === undefined ? it : it.skip

describe('the watchOS health model on the Mac', () => {
  runSwift(
    swiftReason === undefined
      ? 'keeps paused a state of an active workout'
      : `keeps paused a state of an active workout (skipped: ${swiftReason})`,
    () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-health-model-'))
      try {
        const model = text(generate('watchos', withHealth), 'Sources/WearHealthModel.swift')
        fs.writeFileSync(path.join(dir, 'WearHealthModel.swift'), model)
        fs.writeFileSync(path.join(dir, 'main.swift'), SWIFT_MODEL_STEPS)
        const binary = path.join(dir, 'steps')
        const build = spawnSync(
          'xcrun',
          [
            '-sdk',
            'macosx',
            'swiftc',
            path.join(dir, 'WearHealthModel.swift'),
            path.join(dir, 'main.swift'),
            '-o',
            binary,
          ],
          { encoding: 'utf8', timeout: 240_000 },
        )
        if (build.status !== 0) throw new Error(`swiftc failed:\n${build.stderr}${build.stdout}`)
        const run = spawnSync(binary, [], { encoding: 'utf8', timeout: 60_000 })
        expect(run.status).toBe(0)
        expect(run.stdout.trim().split('\n')).toEqual([
          'pause without a workout: noWorkout',
          'resume without a workout: noWorkout',
          'start: nil',
          'pause while starting: refused: the workout is still starting',
          'paused reported while starting: false',
          'started: true',
          'state: {"active":true,"activity":"running","paused":false}',
          'pause: ask',
          'pause again: wait',
          'resume while pausing: refused: the workout is pausing',
          'running reported: false',
          'paused reported: true',
          'paused reported again: false',
          'state: {"active":true,"activity":"running","paused":true}',
          'pause when paused: done',
          'resume: ask',
          'pause while resuming: refused: the workout is resuming',
          'running reported: true',
          'resume when running: done',
          'pause: ask',
          'pause after a failed change: ask',
          'paused reported: true',
          'end: nil',
          'pause while ending: refused: the workout is already ending',
          'running reported while ending: false',
          'state: {"active":true,"activity":"running","paused":true}',
          'ended: true',
          'state: {"active":false}',
          'recovered paused: true',
          'state: {"active":true,"activity":"walking","paused":true}',
          'recovered again: false',
          'pause when paused: done',
          'resume: ask',
          'running reported: true',
          'state: {"active":true,"activity":"walking","paused":false}',
        ])
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    },
    300_000,
  )
})

describe('health capability through add and sync', () => {
  const makeProject = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-health-'))
    initProject({ projectDir: dir, appName: 'Health App', appId: 'com.example.healthapp' })
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
    installWorkspacePlugins(dir)
    return dir
  }
  const read = (dir: string, file: string): string =>
    fs.readFileSync(path.join(dir, 'platforms', file), 'utf8')
  const exists = (dir: string, file: string): boolean =>
    fs.existsSync(path.join(dir, 'platforms', file))

  it('adds the sources when the flag is turned on and removes them when it is turned off', () => {
    const dir = makeProject()
    try {
      addPlatform(dir, 'watchos')
      addPlatform(dir, 'wearos')
      const kotlin = 'wearos/app/src/main/java/wearjs/shell/WearHealth.kt'
      expect(exists(dir, 'watchos/Sources/WearHealth.swift')).toBe(false)
      expect(exists(dir, kotlin)).toBe(false)

      const config = loadConfig(dir)
      writeConfig(dir, {
        ...config,
        capabilities: { health: true },
        watchos: { healthShareUsageDescription: SHARE, healthUpdateUsageDescription: UPDATE },
      })
      syncProject(dir)
      expect(exists(dir, 'watchos/Sources/WearHealth.swift')).toBe(true)
      expect(exists(dir, kotlin)).toBe(true)
      expect(read(dir, 'watchos/project.yml')).toContain('com.apple.developer.healthkit')

      writeConfig(dir, { ...config, capabilities: { health: false } })
      syncProject(dir)
      expect(exists(dir, 'watchos/Sources/WearHealth.swift')).toBe(false)
      expect(exists(dir, 'watchos/Sources/WearHealthModel.swift')).toBe(false)
      expect(exists(dir, kotlin)).toBe(false)
      expect(read(dir, 'watchos/project.yml')).not.toContain('healthkit')
      expect(fs.existsSync(path.join(dir, CONFIG_FILE))).toBe(true)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
