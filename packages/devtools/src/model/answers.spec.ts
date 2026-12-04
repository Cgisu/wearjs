import {
  PERMISSION_DENIED_CHOICE,
  answerCommand,
  answerMethods,
  clearAnswerCommand,
  describeAnswer,
  failureChoices,
  failureParams,
} from './answers'
import type { AnswersModel, BridgeCall } from './types'

const model = (platform: string): AnswersModel => ({
  reported: true,
  platform,
  plugins: ['Health', 'Haptics'],
  tables: [
    {
      plugin: 'Health',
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
  active: [],
})

const values = (platform: string, plugin: string, method: string): string[] =>
  failureChoices(model(platform), plugin, method).map(choice => choice.value)

describe('the failures the form offers', () => {
  it('start with a denied permission, then the entries of the method or of any method', () => {
    expect(values('dev', 'Health', 'readHeartRate')).toEqual([
      PERMISSION_DENIED_CHOICE,
      'unsupportedMethod',
      'readHeartRateFailed',
      'noHeartRateSensor',
    ])
    expect(values('dev', 'Health', 'startWorkout')).toEqual([
      PERMISSION_DENIED_CHOICE,
      'unsupportedMethod',
      'workoutNoPermission',
    ])
  })

  it('leave out what the shell of a watch does not raise', () => {
    expect(values('watchos', 'Health', 'readHeartRate')).toEqual([
      PERMISSION_DENIED_CHOICE,
      'unsupportedMethod',
      'readHeartRateFailed',
    ])
    expect(values('wearos', 'Health', 'readHeartRate')).toContain('noHeartRateSensor')
  })

  it('offer a denied permission alone for a plugin without a table', () => {
    expect(values('dev', 'Haptics', 'play')).toEqual([PERMISSION_DENIED_CHOICE])
  })

  it('name the placeholders that need a value, all but {method}', () => {
    const choices = failureChoices(model('dev'), 'Health', 'readHeartRate')
    expect(choices.find(choice => choice.value === 'readHeartRateFailed')?.params).toEqual([
      'reason',
    ])
    expect(choices.find(choice => choice.value === 'unsupportedMethod')?.params).toEqual([])
    expect(failureParams('{plugin}.{method}: {a} {b} {a}')).toEqual(['plugin', 'a', 'b'])
  })
})

describe('the methods the form suggests', () => {
  it('come from the messages of the table and from the calls so far', () => {
    const calls: BridgeCall[] = [
      { id: '1', plugin: 'Health', method: 'getDailyTotals', pending: false, at: 1 },
      { id: '2', plugin: 'Haptics', method: 'play', pending: false, at: 2 },
    ]
    expect(answerMethods(model('dev'), calls, 'Health')).toEqual([
      'getDailyTotals',
      'readHeartRate',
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

  it('sets a failure of the table with its values', () => {
    expect(answerCommand(model('dev'), form)).toEqual({
      ok: true,
      value: {
        type: 'setPluginAnswer',
        plugin: 'Health',
        method: 'readHeartRate',
        repeat: false,
        answer: {
          kind: 'failure',
          failure: 'readHeartRateFailed',
          params: { reason: 'sensor busy' },
        },
      },
    })
  })

  it('sets a denied permission until cleared', () => {
    expect(
      answerCommand(model('dev'), { ...form, choice: PERMISSION_DENIED_CHOICE, repeat: true }),
    ).toEqual({
      ok: true,
      value: {
        type: 'setPluginAnswer',
        plugin: 'Health',
        method: 'readHeartRate',
        repeat: true,
        answer: { kind: 'permissionDenied' },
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
      message: 'Choose a failure of Health.readHeartRate.',
    })
  })
})

describe('an answer the app holds', () => {
  const rule = {
    plugin: 'Health',
    method: 'readHeartRate',
    answer: { kind: 'permissionDenied' as const },
    repeat: false,
    code: 'PERMISSION_DENIED',
    message: 'Health.readHeartRate failed: permission denied',
  }

  it('reads as one line and is cleared by its plugin and method', () => {
    expect(describeAnswer(rule)).toBe('Health.readHeartRate: PERMISSION_DENIED, next call')
    expect(describeAnswer({ ...rule, repeat: true })).toBe(
      'Health.readHeartRate: PERMISSION_DENIED, every call until cleared',
    )
    expect(clearAnswerCommand(rule)).toEqual({
      type: 'clearPluginAnswers',
      plugin: 'Health',
      method: 'readHeartRate',
    })
    expect(clearAnswerCommand()).toEqual({ type: 'clearPluginAnswers' })
  })
})
