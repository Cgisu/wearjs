import { installFakeHost, removeFakeHosts } from '../../../../test-support/fake-host'
import { getBridge, resetBridge } from '../bridge'
import { WearError } from '../errors'
import { defineFailures } from '../failures'
import { resetPlatform, setPlatform } from '../platform'
import { registerPlugin } from '../registry'
import { notePlugin, registerFailures, resetPluginAnswers, takeAnswer } from './answers'
import { resetDevtools } from './hook'
import type { DevtoolsEvent, PluginAnswersEvent } from './protocol'

const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }

type Hook = { send(command: unknown): void; buffered(): DevtoolsEvent[] }
const hook = (): Hook => g.__WEAR_DEVTOOLS__ as Hook
const send = (command: Record<string, unknown>): void => hook().send(command)
const eventsOf = <T extends DevtoolsEvent['type']>(type: T) =>
  hook()
    .buffered()
    .filter((event): event is Extract<DevtoolsEvent, { type: T }> => event.type === type)
const lastAnswers = (): PluginAnswersEvent => {
  const list = eventsOf('pluginAnswers')
  return list[list.length - 1]
}

const SENSOR_FAILURES = defineFailures('Sensor', {
  unsupportedMethod: {
    code: 'NOT_IMPLEMENTED',
    message: 'Sensor.{method} is not supported',
    sites: ['watchos', 'wearos'],
  },
  noSensor: {
    code: 'UNAVAILABLE',
    message: 'Sensor.read failed: this watch has no sensor',
    sites: ['wearos'],
  },
  readFailed: {
    code: 'NATIVE_ERROR',
    message: 'Sensor.read failed: {reason}',
    sites: ['watchos', 'wearos'],
  },
  notGranted: {
    code: 'PERMISSION_DENIED',
    message: 'Sensor.{method} failed: call requestPermissions first',
    sites: ['watchos', 'wearos', 'dev'],
  },
  needsName: {
    code: 'INVALID_ARGUMENT',
    message: 'Sensor.read needs a name',
    sites: ['dev', 'js'],
  },
})

const failure = (id: string, params?: Record<string, string | number>) => ({
  kind: 'failure',
  failure: id,
  ...(params ? { params } : {}),
})

afterEach(() => {
  resetPluginAnswers()
  resetDevtools()
  resetBridge()
  removeFakeHosts()
  resetPlatform()
  delete g.__WEAR_DEV__
})

describe('the answers of the developer tools without developer tools', () => {
  it('registers nothing, attaches no hook and answers no call', () => {
    registerFailures(SENSOR_FAILURES)
    notePlugin('Sensor')
    expect(g.__WEAR_DEVTOOLS__).toBeUndefined()
    expect(takeAnswer('Sensor', 'read')).toBeUndefined()
  })
})

describe('the answers of the developer tools', () => {
  beforeEach(() => {
    g.__WEAR_DEV__ = true
  })

  describe('on a watch', () => {
    let requests: ReturnType<typeof installFakeHost>
    beforeEach(() => {
      requests = installFakeHost('watchos')
      registerFailures(SENSOR_FAILURES)
    })
    const call = (method = 'read', args: unknown = {}) => getBridge().call('Sensor', method, args)

    it('report the tables and the plugins the app registered, on request', () => {
      notePlugin('Haptics')
      send({ type: 'requestFailures' })
      const [tables] = eventsOf('failureTables')
      expect(tables).toMatchObject({ plugins: ['Sensor', 'Haptics'], platform: 'watchos' })
      expect(tables.tables).toEqual([
        {
          plugin: 'Sensor',
          failures: expect.arrayContaining([
            {
              id: 'readFailed',
              code: 'NATIVE_ERROR',
              message: 'Sensor.read failed: {reason}',
              sites: ['watchos', 'wearos'],
            },
          ]),
        },
      ])
      expect(tables.tables[0].failures).toHaveLength(5)
      expect(lastAnswers().answers).toEqual([])
    })

    it('answer the next call with a failure of the table, which never reaches the shell', async () => {
      send({
        type: 'setPluginAnswer',
        plugin: 'Sensor',
        method: 'read',
        answer: failure('readFailed', { reason: 'sensor busy' }),
      })
      expect(lastAnswers()).toMatchObject({
        answers: [
          {
            plugin: 'Sensor',
            method: 'read',
            repeat: false,
            code: 'NATIVE_ERROR',
            message: 'Sensor.read failed: sensor busy',
          },
        ],
      })
      expect(lastAnswers().refused).toBeUndefined()

      const error = await call().then(
        () => undefined,
        (reason: unknown) => reason,
      )
      expect(error).toBeInstanceOf(WearError)
      expect(error).toMatchObject({
        code: 'NATIVE_ERROR',
        message: 'Sensor.read failed: sensor busy',
        plugin: 'Sensor',
        method: 'read',
      })
      expect(requests.filter(request => request.plugin === 'Sensor')).toEqual([])
      const trace = eventsOf('bridge')
      expect(trace.map(event => [event.phase, event.code, event.simulated])).toEqual([
        ['request', undefined, undefined],
        ['response', 'NATIVE_ERROR', true],
      ])
      expect(trace[1].error).toBe('Sensor.read failed: sensor busy')
      expect(lastAnswers()).toMatchObject({
        answers: [],
        used: { plugin: 'Sensor', method: 'read', code: 'NATIVE_ERROR' },
      })

      // The next call goes to the shell again.
      void call().catch(() => undefined)
      expect(requests.map(request => `${request.plugin}.${request.method}`)).toEqual([
        'Sensor.read',
      ])
    })

    it('answer every call until cleared when the answer repeats', async () => {
      send({
        type: 'setPluginAnswer',
        plugin: 'Sensor',
        method: 'read',
        answer: failure('notGranted'),
        repeat: true,
      })
      for (let i = 0; i < 3; i++) {
        await expect(call()).rejects.toMatchObject({
          code: 'PERMISSION_DENIED',
          message: 'Sensor.read failed: call requestPermissions first',
        })
      }
      expect(lastAnswers().answers).toHaveLength(1)
      expect(requests).toEqual([])

      send({ type: 'clearPluginAnswers', plugin: 'Sensor', method: 'read' })
      expect(lastAnswers().answers).toEqual([])
      void call().catch(() => undefined)
      expect(requests).toHaveLength(1)
    })

    it('answer with a denied permission, for a plugin with or without a table', async () => {
      notePlugin('Haptics')
      send({
        type: 'setPluginAnswer',
        plugin: 'Haptics',
        method: 'play',
        answer: { kind: 'permissionDenied' },
      })
      await expect(getBridge().call('Haptics', 'play', { type: 'click' })).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
        message: 'Haptics.play failed: permission denied',
        plugin: 'Haptics',
        method: 'play',
      })
      expect(requests).toEqual([])
    })

    it('keep one answer per method, the latest', async () => {
      send({
        type: 'setPluginAnswer',
        plugin: 'Sensor',
        method: 'read',
        answer: failure('notGranted'),
      })
      send({
        type: 'setPluginAnswer',
        plugin: 'Sensor',
        method: 'read',
        answer: failure('readFailed', { reason: 'later' }),
      })
      expect(lastAnswers().answers.map(answer => answer.message)).toEqual([
        'Sensor.read failed: later',
      ])
      await expect(call()).rejects.toMatchObject({ code: 'NATIVE_ERROR' })
    })

    it('clear the answers of one plugin, or every answer', () => {
      notePlugin('Haptics')
      const set = (plugin: string, method: string) =>
        send({ type: 'setPluginAnswer', plugin, method, answer: { kind: 'permissionDenied' } })
      set('Sensor', 'read')
      set('Sensor', 'start')
      set('Haptics', 'play')
      send({ type: 'clearPluginAnswers', plugin: 'Sensor' })
      expect(lastAnswers().answers.map(answer => `${answer.plugin}.${answer.method}`)).toEqual([
        'Haptics.play',
      ])
      set('Sensor', 'read')
      send({ type: 'clearPluginAnswers' })
      expect(lastAnswers().answers).toEqual([])
    })

    it.each([
      [
        'a plugin the app did not register',
        { plugin: 'Compass', method: 'read', answer: { kind: 'permissionDenied' } },
        'The app has not registered a plugin named Compass.',
      ],
      [
        'the render channel',
        { plugin: 'Ui', method: 'render', answer: { kind: 'permissionDenied' } },
        'Ui is the render channel of the runtime, not a plugin; its calls cannot be answered.',
      ],
      [
        'a failure that is not in the table',
        { plugin: 'Sensor', method: 'read', answer: failure('melted') },
        'Sensor has no failure "melted" in its failure table.',
      ],
      [
        'a failure only JavaScript raises',
        { plugin: 'Sensor', method: 'read', answer: failure('needsName') },
        "Sensor.needsName is raised by the plugin's JavaScript, not by a shell, so it cannot answer a call.",
      ],
      [
        'a failure the shell of this platform never raises',
        { plugin: 'Sensor', method: 'read', answer: failure('noSensor') },
        'Sensor.noSensor is not raised on watchOS.',
      ],
      [
        'a failure of another method',
        { plugin: 'Sensor', method: 'start', answer: failure('readFailed', { reason: 'x' }) },
        'Sensor.readFailed is a failure of Sensor.read, not of Sensor.start.',
      ],
      [
        'a placeholder without a value',
        { plugin: 'Sensor', method: 'read', answer: failure('readFailed') },
        'Sensor.readFailed needs a value for {reason}.',
      ],
      [
        'an answer of no known kind',
        { plugin: 'Sensor', method: 'read', answer: { kind: 'ok' } },
        'The answer is neither a failure of the plugin nor a denied permission.',
      ],
      [
        'a command without a method',
        { plugin: 'Sensor', answer: { kind: 'permissionDenied' } },
        'An answer needs a plugin and a method name, for example Health and readHeartRate.',
      ],
    ])('refuse %s, and say why', async (_name, command, reason) => {
      send({ type: 'setPluginAnswer', ...command })
      expect(lastAnswers()).toMatchObject({ answers: [], refused: reason })
      void call().catch(() => undefined)
      expect(requests).toHaveLength(1)
    })

    it('refuse a failure of a plugin without a table, but take a denied permission', () => {
      notePlugin('Haptics')
      send({ type: 'setPluginAnswer', plugin: 'Haptics', method: 'play', answer: failure('x') })
      expect(lastAnswers().refused).toBe(
        'Haptics has no failure table in this app, so only a denied permission can answer its calls.',
      )
    })
  })

  describe('in the browser preview', () => {
    beforeEach(() => {
      setPlatform('dev')
      registerFailures(SENSOR_FAILURES)
    })

    const makePlugin = () => {
      const read = jest.fn(async () => ({ value: 1 }))
      const plugin = registerPlugin<{
        read(options: { secret: string }): Promise<{ value: number }>
      }>('Sensor', { dev: () => ({ read }) }, { redact: ['read'] })
      return { plugin, read }
    }

    it('answer a call of the plugin API before the development fallback runs', async () => {
      const { plugin, read } = makePlugin()
      send({
        type: 'setPluginAnswer',
        plugin: 'Sensor',
        method: 'read',
        answer: failure('notGranted'),
      })

      await expect(plugin.read({ secret: 'token' })).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
        message: 'Sensor.read failed: call requestPermissions first',
      })
      expect(read).not.toHaveBeenCalled()
      const trace = eventsOf('bridge')
      expect(
        trace.map(event => [
          event.phase,
          event.method,
          event.code,
          event.simulated,
          event.fallback,
        ]),
      ).toEqual([
        ['request', 'read', undefined, true, undefined],
        ['response', 'read', 'PERMISSION_DENIED', true, undefined],
      ])
      expect(trace[1].callbackId).toBe(trace[0].callbackId)
      expect(JSON.stringify(trace)).not.toContain('token')

      // The call after it reaches the fallback, which answers it.
      await expect(plugin.read({ secret: 'token' })).resolves.toEqual({ value: 1 })
      expect(read).toHaveBeenCalledTimes(1)
      expect(
        eventsOf('bridge')
          .slice(2)
          .map(event => event.fallback),
      ).toEqual([true, true])
    })

    it('take a failure that only the watchOS or only the Wear OS shell raises', async () => {
      const { plugin } = makePlugin()
      send({
        type: 'setPluginAnswer',
        plugin: 'Sensor',
        method: 'read',
        answer: failure('noSensor'),
      })
      expect(lastAnswers().refused).toBeUndefined()
      await expect(plugin.read({ secret: '' })).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    })

    it('know the plugins the app registered, with or without a table', () => {
      registerPlugin('Haptics', { dev: () => ({ play: async () => undefined }) })
      send({ type: 'requestFailures' })
      expect(eventsOf('failureTables')[0]).toMatchObject({
        plugins: ['Sensor', 'Haptics'],
        platform: 'dev',
      })
    })
  })
})
