import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  checkNativeSites,
  checkTable,
  extractSites,
  normalizeTemplate,
  pluginSources,
  runtimeSources,
  type ContractSource,
} from '../../../test-support/failure-contract'
import { WearError } from './errors'
import { BRIDGE_FAILURES, defineFailures, failureAnswer, formatFailure } from './failures'

const TABLE = defineFailures('Motion', {
  noSensor: {
    code: 'UNAVAILABLE',
    message: 'Motion.startUpdates failed: this watch has no {sensor} sensor',
    sites: ['watchos', 'wearos', 'dev'],
  },
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Motion.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  daily: {
    code: 'PERMISSION_DENIED',
    message: 'Motion.daily failed: call requestPermissions with { daily: [...] } first',
    sites: ['wearos'],
  },
  plain: {
    code: 'NATIVE_ERROR',
    message: 'something went wrong',
    sites: ['dev'],
  },
})

describe('defineFailures', () => {
  it('builds the WearError of an entry, named after the call its message starts with', () => {
    const error = TABLE.error('noSensor', { sensor: 'altitude' })
    expect(error).toBeInstanceOf(WearError)
    expect(error).toMatchObject({
      code: 'UNAVAILABLE',
      message: 'Motion.startUpdates failed: this watch has no altitude sensor',
      plugin: 'Motion',
      method: 'startUpdates',
    })
  })

  it('takes the method from the parameters when they give one', () => {
    expect(TABLE.error('unsupportedMethod', { method: 'pause' })).toMatchObject({
      message: 'Motion.pause is not supported',
      plugin: 'Motion',
      method: 'pause',
    })
  })

  it('leaves the method out when neither the parameters nor the message name one', () => {
    const error = TABLE.error('plain')
    expect(error.plugin).toBe('Motion')
    expect('method' in error).toBe(false)
  })

  it('keeps message text in braces that is not a placeholder', () => {
    expect(TABLE.error('daily').message).toBe(
      'Motion.daily failed: call requestPermissions with { daily: [...] } first',
    )
  })

  it('throws for a missing parameter and an unknown entry', () => {
    expect(() => TABLE.error('noSensor')).toThrow(TypeError)
    expect(() => TABLE.error('nope' as 'plain')).toThrow('Motion has no failure "nope"')
  })

  it('leaves a missing parameter as it is in a release bundle', () => {
    const g = globalThis as { __WEAR_DEV__?: unknown }
    g.__WEAR_DEV__ = false
    try {
      expect(formatFailure('no {sensor} sensor')).toBe('no {sensor} sensor')
    } finally {
      delete g.__WEAR_DEV__
    }
    expect(() => formatFailure('no {sensor} sensor')).toThrow(TypeError)
  })

  it('names the plugin from the parameters for the runtime failures', () => {
    expect(
      BRIDGE_FAILURES.error('disabled', {
        plugin: 'Health',
        setting: '"capabilities": { "health": true }',
      }),
    ).toMatchObject({
      code: 'DISABLED',
      plugin: 'Health',
      message:
        'Health is disabled: set "capabilities": { "health": true } in wear.config.json and run wear sync',
    })
    expect(
      BRIDGE_FAILURES.error('notImplemented', {
        plugin: 'Greeter',
        method: 'greet',
        platform: 'wearos',
      }),
    ).toMatchObject({
      code: 'NOT_IMPLEMENTED',
      plugin: 'Greeter',
      method: 'greet',
      message: 'Greeter.greet is not implemented on wearos',
    })
  })
})

describe('the failure contract helper', () => {
  it('reads Swift sites: case codes, system codes, interpolations and escapes', () => {
    const swift = `
      // complete(.fail(.cancelled, "in a comment"))
      let text = "a string with .fail(.cancelled, \\"x\\") inside"
      complete(.fail(.unavailable, "Motion.startUpdates failed: this watch has no \\(kind.wire) sensor"))
      complete(.fail(
        .notImplemented,
        "Motion.\\(method) is not supported"
      ))
      return WearFailure(WearErrorCode.of(error), "Motion.read failed: \\(error.localizedDescription)")
      complete(.fail(.permissionDenied, "SecureStorage.get: key \\"\\(key)\\" is \\(value ?? "none")"))
      complete(.fail(.nativeError, prefix + ": broken"))
      self.fail()
    `
    const result = extractSites(swift, 'swift', 'Fixture.swift')
    expect(result.occurrences).toBe(5)
    expect(result.sites.map(site => [site.code, site.message])).toEqual([
      ['UNAVAILABLE', 'Motion.startUpdates failed: this watch has no … sensor'],
      ['NOT_IMPLEMENTED', 'Motion.… is not supported'],
      ['system', 'Motion.read failed: …'],
      ['PERMISSION_DENIED', 'SecureStorage.get: key "…" is …'],
    ])
    expect(result.unreadable).toEqual([{ file: 'Fixture.swift', line: 11 }])
  })

  it('reads Kotlin sites: enum codes, system codes, templates and nested strings', () => {
    const kotlin = `
      /* complete(WearResult.fail(WearErrorCode.CANCELLED, "in a comment")) */
      complete(WearResult.fail(WearErrorCode.UNAVAILABLE, "Motion.startUpdates failed: this watch has no \${kind.wire} sensor"))
      complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Motion.$method is not supported"))
      val failure = WearFailure(wearErrorCodeOf(e), "PhoneLink.send failed: \${e.message ?: "the message was not sent"}")
      val c = '"'
      complete(WearResult.fail(WearErrorCode.INVALID_ARGUMENT, MESSAGE))
    `
    const result = extractSites(kotlin, 'kotlin', 'Fixture.kt')
    expect(result.occurrences).toBe(4)
    expect(result.sites.map(site => [site.code, site.message])).toEqual([
      ['UNAVAILABLE', 'Motion.startUpdates failed: this watch has no … sensor'],
      ['NOT_IMPLEMENTED', 'Motion.… is not supported'],
      ['system', 'PhoneLink.send failed: …'],
    ])
    expect(result.unreadable).toEqual([{ file: 'Fixture.kt', line: 7 }])
  })

  it('normalises table messages as it normalises native literals', () => {
    expect(normalizeTemplate('Motion.{method} failed: {reason}')).toBe('Motion.… failed: …')
    expect(normalizeTemplate('call requestPermissions with { daily: [...] } first')).toBe(
      'call requestPermissions with { daily: [...] } first',
    )
  })

  it('accepts sources that match the table and lists every problem of those that do not', () => {
    const files: Record<string, string> = {
      'a.swift': `
        complete(.fail(.unavailable, "Motion.startUpdates failed: this watch has no \\(kind) sensor"))
        complete(.fail(.notImplemented, "Motion.\\(method) is not supported"))
      `,
      'b.kt': `
        complete(WearResult.fail(WearErrorCode.UNAVAILABLE, "Motion.startUpdates failed: this watch has no $kind sensor"))
        complete(WearResult.fail(WearErrorCode.NOT_IMPLEMENTED, "Motion.$method is not supported"))
        complete(WearResult.fail(wearErrorCodeOf(e), "Motion.daily failed: call requestPermissions with { daily: [...] } first"))
        complete(WearResult.fail(WearErrorCode.NATIVE_ERROR, "Health.read failed"))
      `,
    }
    const sources: ContractSource[] = [
      { platform: 'watchos', file: 'a.swift', scope: 'plugin' },
      { platform: 'wearos', file: 'b.kt', scope: 'shared' },
    ]
    const read = (file: string) => files[file]
    expect(checkNativeSites(TABLE, sources, { read })).toEqual([])

    files['a.swift'] = `
      complete(.fail(.cancelled, "Motion.startUpdates failed: this watch has no \\(kind) sensor"))
      complete(.fail(.nativeError, "Motion.stopUpdates failed: unknown"))
      complete(.fail(.nativeError, message))
    `
    expect(checkNativeSites(TABLE, sources, { read })).toEqual([
      'a.swift:4: a failure without a code and one message literal',
      'a.swift:2: "Motion.startUpdates failed: this watch has no … sensor" has CANCELLED; Motion.noSensor says UNAVAILABLE',
      'a.swift:3: "Motion.stopUpdates failed: unknown" matches 0 entries of Motion for watchos',
      'Motion.unsupportedMethod names watchos and has no site there: Motion.{method} is not supported',
    ])
  })

  it('reads the phone side of a plugin as platforms of its own', () => {
    const LINK = defineFailures('Link', {
      watchUnreachable: {
        code: 'UNAVAILABLE',
        message: 'Link.send failed: the watch is not reachable',
        sites: ['ios', 'android'],
      },
      phoneUnreachable: {
        code: 'UNAVAILABLE',
        message: 'Link.send failed: the phone is not reachable',
        sites: ['watchos'],
      },
    })
    const files: Record<string, string> = {
      'Phone.swift': `finish(LinkError.fail(.unavailable, "Link.send failed: the watch is not reachable"))`,
      'Phone.kt': `done(LinkError.fail(WearErrorCode.UNAVAILABLE, "Link.send failed: the watch is not reachable"))`,
      'Watch.swift': `complete(.fail(.unavailable, "Link.send failed: the phone is not reachable"))`,
    }
    const read = (file: string) => files[file]
    const sources: ContractSource[] = [
      { platform: 'ios', file: 'Phone.swift', scope: 'plugin' },
      { platform: 'android', file: 'Phone.kt', scope: 'plugin' },
      { platform: 'watchos', file: 'Watch.swift', scope: 'plugin' },
    ]
    expect(checkNativeSites(LINK, sources, { read })).toEqual([])

    files['Phone.kt'] =
      `done(LinkError.fail(WearErrorCode.NATIVE_ERROR, "Link.send failed: the watch is not reachable"))`
    files['Watch.swift'] = `
      complete(.fail(.unavailable, "Link.send failed: the phone is not reachable"))
      complete(.fail(.unavailable, "Link.send failed: the watch is not reachable"))
    `
    expect(checkNativeSites(LINK, sources.slice(1), { read })).toEqual([
      'Phone.kt:1: "Link.send failed: the watch is not reachable" has NATIVE_ERROR; Link.watchUnreachable says UNAVAILABLE',
      'Watch.swift:3: "Link.send failed: the watch is not reachable" matches 0 entries of Link for watchos',
      'Link.watchUnreachable names ios and has no site there: Link.send failed: the watch is not reachable',
    ])
  })

  it('reads a plugin from its watch and phone folders, tests left out', () => {
    const plugins = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-failure-sites-'))
    try {
      const files = [
        'link/native/watchos/WearLink.swift',
        'link/native/wearos/WearLink.kt',
        'link/native/wearos/tests/WearLinkTest.kt',
        'link/native/ios/WearLink.swift',
        'link/native/android/WearLink.kt',
        'link/native/android/tests/WearLinkTest.kt',
        'link/native/android/res/values/wear.xml',
      ]
      for (const file of files) {
        fs.mkdirSync(path.dirname(path.join(plugins, file)), { recursive: true })
        fs.writeFileSync(path.join(plugins, file), '')
      }
      const root = path.join(plugins, 'no-shell')
      expect(
        pluginSources('link', root, plugins).map(source => [
          source.platform,
          path.relative(plugins, source.file),
          source.scope,
        ]),
      ).toEqual([
        ['watchos', 'link/native/watchos/WearLink.swift', 'plugin'],
        ['wearos', 'link/native/wearos/WearLink.kt', 'plugin'],
        ['ios', 'link/native/ios/WearLink.swift', 'plugin'],
        ['android', 'link/native/android/WearLink.kt', 'plugin'],
      ])
    } finally {
      fs.rmSync(plugins, { recursive: true, force: true })
    }
  })

  it('finds two entries that read the same', () => {
    const twins = defineFailures('X', {
      one: { code: 'NATIVE_ERROR', message: 'X.{method} failed: {reason}', sites: ['wearos'] },
      two: { code: 'NATIVE_ERROR', message: 'X.{name} failed: {why}', sites: ['wearos'] },
    })
    expect(checkTable(twins)).toEqual(['X: entries one and two read the same: X.… failed: …'])
    expect(checkTable(BRIDGE_FAILURES)).toEqual([])
  })
})

describe('BRIDGE_FAILURES', () => {
  it('lists the runtime failures with the codes the shells answer with', () => {
    const codes = Object.fromEntries(
      Object.entries(BRIDGE_FAILURES.specs).map(([id, spec]) => [id, spec.code]),
    )
    expect(codes).toEqual({
      disabled: 'DISABLED',
      notImplemented: 'NOT_IMPLEMENTED',
      unsupportedMethod: 'NOT_IMPLEMENTED',
      invalidRenderPayload: 'INVALID_ARGUMENT',
      invalidRenderPayloadReason: 'INVALID_ARGUMENT',
      invalidSnapshot: 'INVALID_ARGUMENT',
      invalidLevels: 'INVALID_ARGUMENT',
      snapshotNotWritten: 'NATIVE_ERROR',
    })
  })

  it('matches the failure sites of the shell runtimes', () => {
    const owns = (message: string) =>
      message.startsWith('Ui.') || !/^[A-Z][A-Za-z0-9]*\./.test(message)
    expect(
      checkNativeSites(BRIDGE_FAILURES, runtimeSources(), { owns }).map(problem =>
        problem.replace(path.join(__dirname, '..', '..', '..'), ''),
      ),
    ).toEqual([])
  })
})

describe('failureAnswer', () => {
  const SENSOR = defineFailures('Sensor', {
    noSensor: {
      code: 'UNAVAILABLE',
      message: 'Sensor.read failed: this watch has no {kind} sensor',
      sites: ['wearos', 'dev'],
    },
    anyMethod: {
      code: 'NOT_IMPLEMENTED',
      message: 'Sensor.{method} is not supported',
      sites: ['watchos', 'wearos'],
    },
    checked: {
      code: 'INVALID_ARGUMENT',
      message: 'Sensor.read failed: the interval must be positive',
      sites: ['js'],
    },
    preview: {
      code: 'UNAVAILABLE',
      message: 'Sensor.read failed: no sensor in the preview',
      sites: ['dev'],
    },
    phone: {
      code: 'UNAVAILABLE',
      message: 'Sensor.read failed: the watch is not reachable',
      sites: ['ios', 'android'],
    },
  })
  const call = (method: string, platform: 'watchos' | 'wearos' | 'dev', params = {}) => ({
    plugin: 'Sensor',
    method,
    platform,
    params,
  })

  it('gives the error a shell of the platform answers with', () => {
    const answer = failureAnswer(SENSOR, 'noSensor', call('read', 'wearos', { kind: 'heart-rate' }))
    expect('error' in answer && answer.error).toMatchObject({
      code: 'UNAVAILABLE',
      message: 'Sensor.read failed: this watch has no heart-rate sensor',
      plugin: 'Sensor',
      method: 'read',
    })
    const any = failureAnswer(SENSOR, 'anyMethod', call('stop', 'watchos'))
    expect('error' in any && any.error.message).toBe('Sensor.stop is not supported')
  })

  it('refuses a failure no shell of the platform raises, with the reason', () => {
    expect(failureAnswer(SENSOR, 'noSensor', call('read', 'watchos', { kind: 'x' }))).toEqual({
      refused: 'Sensor.noSensor is not raised on watchOS.',
    })
    expect(failureAnswer(SENSOR, 'checked', call('read', 'wearos'))).toEqual({
      refused:
        "Sensor.checked is raised by the plugin's JavaScript, not by a shell, so it cannot answer a call.",
    })
    expect(failureAnswer(SENSOR, 'preview', call('read', 'dev'))).toEqual({
      refused:
        "Sensor.preview is raised by the plugin's JavaScript, not by a shell, so it cannot answer a call.",
    })
    expect(failureAnswer(SENSOR, 'phone', call('read', 'dev'))).toEqual({
      refused:
        "Sensor.phone is raised by the phone side of Sensor, not by a watch's shell, so it cannot answer a call.",
    })
  })

  it('refuses an entry of another method, another plugin or none, and a missing value', () => {
    expect(failureAnswer(SENSOR, 'noSensor', call('stop', 'wearos', { kind: 'x' }))).toEqual({
      refused: 'Sensor.noSensor is a failure of Sensor.read, not of Sensor.stop.',
    })
    expect(
      failureAnswer(SENSOR, 'noSensor', { ...call('read', 'wearos'), plugin: 'Health' }),
    ).toEqual({
      refused: 'Sensor.noSensor is a failure of Sensor, not of Health.',
    })
    expect(failureAnswer(SENSOR, 'missing', call('read', 'wearos'))).toEqual({
      refused: 'Sensor has no failure "missing" in its failure table.',
    })
    expect(failureAnswer(SENSOR, 'noSensor', call('read', 'wearos'))).toEqual({
      refused: 'Sensor.noSensor needs a value for {kind}.',
    })
  })

  it('accepts any shell in the browser preview', () => {
    expect('error' in failureAnswer(SENSOR, 'anyMethod', call('read', 'dev'))).toBe(true)
  })
})
