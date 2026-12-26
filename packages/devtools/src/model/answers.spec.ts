import { BRIDGE_FAILURES } from '@wearjs/core'
import {
  PERMISSIONS_DENIED_CHOICE,
  answerCommand,
  answerMethods,
  clearAnswerCommand,
  describeAnswer,
  latestMethod,
  failureChoices,
  failureParams,
  readAnswers,
  readFailureTables,
} from './answers'
import type { AnswersModel, BridgeCall } from './types'

const SHELL = (['disabled', 'notImplemented'] as const).map(id => ({
  id,
  code: BRIDGE_FAILURES.specs[id].code,
  message: BRIDGE_FAILURES.specs[id].message,
  sites: [...BRIDGE_FAILURES.specs[id].sites],
}))

const model = (platform: string): AnswersModel => ({
  reported: true,
  platform,
  plugins: ['Health', 'Haptics'],
  tables: [
    {
      plugin: 'Health',
      capability: 'health',
      denials: [{ method: 'requestPermissions', platforms: ['wearos'] }],
      failures: [
        {
          id: 'unsupportedMethod',
          code: 'NOT_IMPLEMENTED',
          message: 'Health.{method} is not supported',
          sites: ['watchos', 'wearos'],
        },
        {
          id: 'readHeartRateFailed',
          code: 'NATIVE_ERROR',
          message: 'Health.readHeartRate failed: {reason}',
          sites: ['watchos', 'wearos'],
        },
        {
          id: 'noHeartRateSensor',
          code: 'UNAVAILABLE',
          message: 'Health.readHeartRate failed: this watch cannot measure heart rate',
          sites: ['wearos'],
        },
        {
          id: 'heartRateNotGranted',
          code: 'PERMISSION_DENIED',
          message: 'Health.readHeartRate failed: the heart-rate permission is not granted',
          sites: ['wearos'],
        },
        {
          id: 'workoutNoPermission',
          code: 'PERMISSION_DENIED',
          message: 'Health.startWorkout failed: no sensor permission is granted',
          sites: ['wearos'],
        },
        {
          id: 'needsActivity',
          code: 'INVALID_ARGUMENT',
          message: 'Health.startWorkout needs an activity',
          sites: ['dev', 'js'],
        },
      ],
    },
  ],
  shell: SHELL,
  active: [],
})

const values = (platform: string, plugin: string, method: string): string[] =>
  failureChoices(model(platform), plugin, method).map(choice => choice.value)

describe('the answers the form offers', () => {
  it("start with the plugin's permission answers, then its other failures, then the shell's", () => {
    expect(values('dev', 'Health', 'readHeartRate')).toEqual([
      'heartRateNotGranted',
      'unsupportedMethod',
      'readHeartRateFailed',
      'noHeartRateSensor',
      'shell:disabled',
    ])
    expect(values('dev', 'Health', 'requestPermissions')).toEqual([
      PERMISSIONS_DENIED_CHOICE,
      'unsupportedMethod',
      'shell:disabled',
    ])
  })

  it('leave out what the shell of a watch does not raise or answer', () => {
    expect(values('watchos', 'Health', 'readHeartRate')).toEqual([
      'unsupportedMethod',
      'readHeartRateFailed',
      'shell:disabled',
    ])
    expect(values('watchos', 'Health', 'requestPermissions')).not.toContain(
      PERMISSIONS_DENIED_CHOICE,
    )
    expect(values('wearos', 'Health', 'requestPermissions')[0]).toBe(PERMISSIONS_DENIED_CHOICE)
  })

  it('offer NOT_IMPLEMENTED for a plugin of the app only, never for a built-in one', () => {
    expect(values('dev', 'Haptics', 'play')).toEqual(['shell:notImplemented'])
    expect(values('wearos', 'Health', 'readHeartRate')).not.toContain('shell:notImplemented')
  })

  it("give the shell's messages for the plugin, and ask for the platform in the preview only", () => {
    const shell = (platform: string, plugin: string, method: string, id: string) =>
      failureChoices(model(platform), plugin, method).find(choice => choice.value === `shell:${id}`)
    expect(shell('dev', 'Health', 'readHeartRate', 'disabled')).toMatchObject({
      code: 'DISABLED',
      message:
        'Health is disabled: set "capabilities": { "health": true } in wear.config.json and run wear sync',
      params: [],
    })
    expect(shell('dev', 'Haptics', 'play', 'notImplemented')).toMatchObject({
      code: 'NOT_IMPLEMENTED',
      message: 'Haptics.{method} is not implemented on {platform}',
      params: ['platform'],
    })
    expect(shell('wearos', 'Haptics', 'play', 'notImplemented')).toMatchObject({
      message: 'Haptics.{method} is not implemented on wearos',
      params: [],
    })
  })

  it('name the placeholders that need a value, all but those the app fills in', () => {
    const choices = failureChoices(model('dev'), 'Health', 'readHeartRate')
    expect(choices.find(choice => choice.value === 'readHeartRateFailed')?.params).toEqual([
      'reason',
    ])
    expect(choices.find(choice => choice.value === 'unsupportedMethod')?.params).toEqual([])
    expect(failureParams('{plugin}.{method}: {a} {b} {a}')).toEqual(['plugin', 'a', 'b'])
  })
})

describe('the methods the form suggests', () => {
  it('start with the one the app called last, when it called one', () => {
    const call = (plugin: string, method: string): BridgeCall => ({
      id: method,
      seq: 1,
      plugin,
      method,
      pending: false,
      at: 1,
    })
    const calls = [call('Storage', 'get'), call('Storage', 'set'), call('Health', 'stop')]
    expect(latestMethod(calls, 'Storage')).toBe('set')
    expect(latestMethod(calls, 'Location')).toBeUndefined()
  })

  it('come from the table, the permission requests and the calls so far', () => {
    const calls: BridgeCall[] = [
      { id: '1', plugin: 'Health', method: 'getDailyTotals', pending: false, at: 1 },
      { id: '2', plugin: 'Haptics', method: 'play', pending: false, at: 2 },
    ]
    expect(answerMethods(model('dev'), calls, 'Health')).toEqual([
      'getDailyTotals',
      'readHeartRate',
      'requestPermissions',
      'startWorkout',
    ])
    expect(answerMethods(model('dev'), calls, 'Haptics')).toEqual(['play'])
  })
})

describe('the command of the form', () => {
  const form = {
    plugin: 'Health',
    method: 'readHeartRate',
    choice: 'readHeartRateFailed',
    params: { reason: ' sensor busy ' },
    repeat: false,
  }
  const base = {
    type: 'setPluginAnswer',
    plugin: 'Health',
    method: 'readHeartRate',
    repeat: false,
  }

  it('sets a failure of the table with its values', () => {
    expect(answerCommand(model('dev'), form)).toEqual({
      ok: true,
      value: {
        ...base,
        answer: {
          kind: 'failure',
          failure: 'readHeartRateFailed',
          params: { reason: 'sensor busy' },
        },
      },
    })
  })

  it('sets a failure of the shell, with the platform the preview asks for', () => {
    expect(
      answerCommand(model('dev'), {
        ...form,
        plugin: 'Haptics',
        method: 'play',
        choice: 'shell:notImplemented',
        params: { platform: 'wearos' },
      }),
    ).toEqual({
      ok: true,
      value: {
        ...base,
        plugin: 'Haptics',
        method: 'play',
        answer: { kind: 'shellFailure', failure: 'notImplemented', params: { platform: 'wearos' } },
      },
    })
    expect(
      answerCommand(model('dev'), { ...form, choice: 'shell:notImplemented', params: {} }),
    ).toEqual({ ok: false, message: 'Choose an answer for Health.readHeartRate.' })
    expect(answerCommand(model('watchos'), { ...form, choice: 'shell:disabled' })).toEqual({
      ok: true,
      value: { ...base, answer: { kind: 'shellFailure', failure: 'disabled' } },
    })
  })

  it('sets every permission denied for a permission request, until cleared', () => {
    expect(
      answerCommand(model('dev'), {
        ...form,
        method: 'requestPermissions',
        choice: PERMISSIONS_DENIED_CHOICE,
        repeat: true,
      }),
    ).toEqual({
      ok: true,
      value: {
        ...base,
        method: 'requestPermissions',
        repeat: true,
        answer: { kind: 'permissionsDenied' },
      },
    })
  })

  it('says what is missing', () => {
    expect(answerCommand(model('dev'), { ...form, plugin: ' ' })).toEqual({
      ok: false,
      message: 'Choose a plugin.',
    })
    expect(answerCommand(model('dev'), { ...form, method: 'read heart' })).toMatchObject({
      ok: false,
      message: 'Enter the name of a method, for example readHeartRate.',
    })
    expect(answerCommand(model('dev'), { ...form, params: {} })).toEqual({
      ok: false,
      message: 'Enter a value for {reason}.',
    })
    expect(answerCommand(model('watchos'), { ...form, choice: 'noHeartRateSensor' })).toEqual({
      ok: false,
      message: 'Choose an answer for Health.readHeartRate.',
    })
  })
})

describe('what the app reports', () => {
  it('is read with its descriptions, the shell failures and answers that resolve', () => {
    const empty: AnswersModel = {
      reported: false,
      plugins: [],
      tables: [],
      shell: [],
      active: [],
    }
    const tables = readFailureTables(empty, {
      type: 'failureTables',
      tables: [
        {
          plugin: 'Location',
          failures: [],
          capability: 'location',
          denials: [{ method: 'requestPermissions', platforms: ['watchos', 'wearos'] }],
        },
      ],
      shell: SHELL,
      plugins: ['Location'],
      platform: 'dev',
      at: 1,
    })
    expect(tables).toMatchObject({
      reported: true,
      tables: [
        { plugin: 'Location', capability: 'location', denials: [{ method: 'requestPermissions' }] },
      ],
      shell: SHELL,
    })
    const rule = {
      plugin: 'Location',
      method: 'requestPermissions',
      answer: { kind: 'permissionsDenied' as const },
      repeat: false,
    }
    const answers = readAnswers(tables, {
      type: 'pluginAnswers',
      answers: [rule],
      used: { plugin: 'Location', method: 'requestPermissions' },
      at: 2,
    })
    expect(answers.active).toEqual([rule])
    expect(answers.used).toEqual({ plugin: 'Location', method: 'requestPermissions', at: 2 })
    expect(answers.shell).toBe(tables.shell)
  })
})

describe('an answer the app holds', () => {
  const rule = {
    plugin: 'Health',
    method: 'readHeartRate',
    answer: { kind: 'failure' as const, failure: 'heartRateNotGranted' },
    repeat: false,
    code: 'PERMISSION_DENIED',
    message: 'Health.readHeartRate failed: the heart-rate permission is not granted',
  }

  it('reads as one line and is cleared by its plugin and method', () => {
    expect(describeAnswer(rule)).toBe(
      'The next call of Health.readHeartRate gets PERMISSION_DENIED.',
    )
    expect(describeAnswer({ ...rule, repeat: true })).toBe(
      'Every call of Health.readHeartRate gets PERMISSION_DENIED, until you remove this.',
    )
    expect(
      describeAnswer({
        plugin: 'Location',
        method: 'requestPermissions',
        answer: { kind: 'permissionsDenied' },
        repeat: false,
      }),
    ).toBe('The next call of Location.requestPermissions gets every permission denied.')
    expect(clearAnswerCommand(rule)).toEqual({
      type: 'clearPluginAnswers',
      plugin: 'Health',
      method: 'readHeartRate',
    })
    expect(clearAnswerCommand()).toEqual({ type: 'clearPluginAnswers' })
  })
})
