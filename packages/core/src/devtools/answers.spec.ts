import { installFakeHost, removeFakeHosts } from '../../../../test-support/fake-host'
import { getBridge, resetBridge } from '../bridge'
import { WearError } from '../errors'
import { BRIDGE_FAILURES, defineFailures } from '../failures'
import { resetPlatform, setPlatform } from '../platform'
import { registerPlugin } from '../registry'
import {
  describePlugin,
  notePlugin,
  resetPluginAnswers,
  takeAnswer,
  type PluginDescription,
} from './answers'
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
  // The phone side's site is not reported to the tools.
  readFailed: {
    code: 'NATIVE_ERROR',
    message: 'Sensor.read failed: {reason}',
    sites: ['watchos', 'wearos', 'ios', 'android'],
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

/** The fallback of the Sensor plugin in the preview: its permission state, which a denial records. */
class DevSensor {
  permission = 'prompt'
  read = vi.fn(async () => ({ value: 1 }))
  requestPermissions = vi.fn(async () => {
    if (this.permission === 'prompt') this.permission = 'granted'
    return { sensor: this.permission }
  })
}

const SENSOR: PluginDescription = {
  failures: SENSOR_FAILURES,
  capability: 'sensor',
  denials: {
    requestPermissions: {
      platforms: ['wearos'],
      bridge: () => ({ display: 'denied' }),
      preview: fallback => {
        if (fallback instanceof DevSensor) fallback.permission = 'denied'
        return { sensor: 'denied' }
      },
    },
  },
}

const failure = (id: string, params?: Record<string, string | number>) => ({
  kind: 'failure',
  failure: id,
  ...(params ? { params } : {}),
})
const shell = (id: string, params?: Record<string, string | number>) => ({
  kind: 'shellFailure',
  failure: id,
  ...(params ? { params } : {}),
})
const DENIED = { kind: 'permissionsDenied' }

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
    describePlugin(SENSOR)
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
    const onWatch = (platform: 'watchos' | 'wearos'): void => {
      requests = installFakeHost(platform)
      describePlugin(SENSOR)
    }
    const call = (method = 'read', args: unknown = {}) => getBridge().call('Sensor', method, args)

    describe('watchOS', () => {
      beforeEach(() => onWatch('watchos'))

      it('report what the plugins told the tools, and the shell failures, on request', () => {
        notePlugin('Haptics')
        send({ type: 'requestFailures' })
        const [tables] = eventsOf('failureTables')
        expect(tables).toMatchObject({ plugins: ['Sensor', 'Haptics'], platform: 'watchos' })
        expect(tables.tables).toEqual([
          {
            plugin: 'Sensor',
            capability: 'sensor',
            denials: [{ method: 'requestPermissions', platforms: ['wearos'] }],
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
        expect(tables.shell).toEqual([
          { id: 'disabled', ...BRIDGE_FAILURES.specs.disabled, sites: ['watchos', 'wearos'] },
          {
            id: 'notImplemented',
            ...BRIDGE_FAILURES.specs.notImplemented,
            sites: ['watchos', 'wearos'],
          },
        ])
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

      it("answer with the shell's DISABLED and NOT_IMPLEMENTED, in the shell's words", async () => {
        notePlugin('Haptics')
        send({
          type: 'setPluginAnswer',
          plugin: 'Sensor',
          method: 'read',
          answer: shell('disabled'),
        })
        await expect(call()).rejects.toMatchObject({
          code: 'DISABLED',
          message: BRIDGE_FAILURES.error('disabled', {
            plugin: 'Sensor',
            setting: '"capabilities": { "sensor": true }',
          }).message,
          plugin: 'Sensor',
          method: 'read',
        })
        send({
          type: 'setPluginAnswer',
          plugin: 'Haptics',
          method: 'play',
          answer: shell('notImplemented'),
        })
        await expect(getBridge().call('Haptics', 'play', {})).rejects.toMatchObject({
          code: 'NOT_IMPLEMENTED',
          message: 'Haptics.play is not implemented on watchos',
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
        // NOT_IMPLEMENTED answers a plugin of the app; the built-in Sensor gets a failure of its table.
        const set = (plugin: string, method: string) =>
          send({
            type: 'setPluginAnswer',
            plugin,
            method,
            answer: plugin === 'Haptics' ? shell('notImplemented') : failure('notGranted'),
          })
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
          { plugin: 'Compass', method: 'read', answer: shell('notImplemented') },
          'The app has not registered a plugin named Compass.',
        ],
        [
          'the render channel',
          { plugin: 'Ui', method: 'render', answer: shell('notImplemented') },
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
          'NOT_IMPLEMENTED for a built-in plugin, which has a handler or is DISABLED',
          { plugin: 'Sensor', method: 'read', answer: shell('notImplemented') },
          'Sensor is a built-in plugin: a shell answers its calls with its handler or with DISABLED, never with NOT_IMPLEMENTED.',
        ],
        [
          'a shell failure the shell does not have',
          { plugin: 'Sensor', method: 'read', answer: shell('unsupportedMethod') },
          'The shell has no failure "unsupportedMethod" that answers a plugin call; it has disabled and notImplemented.',
        ],
        [
          'permissions denied for a method that is no permission request',
          { plugin: 'Sensor', method: 'read', answer: DENIED },
          'Sensor.read is not a permission request the plugin describes, so it cannot be answered with permissions denied.',
        ],
        [
          'permissions denied where the platform never answers so',
          { plugin: 'Sensor', method: 'requestPermissions', answer: DENIED },
          'Sensor.requestPermissions is not answered with permissions denied on watchOS.',
        ],
        [
          'an answer of no known kind',
          { plugin: 'Sensor', method: 'read', answer: { kind: 'permissionDenied' } },
          'The answer is none of a failure of the plugin, a failure of the shell, or permissions denied.',
        ],
        [
          'a command without a method',
          { plugin: 'Sensor', answer: shell('notImplemented') },
          'An answer needs a plugin and a method name, for example Health and readHeartRate.',
        ],
      ])('refuse %s, and say why', async (_name, command, reason) => {
        send({ type: 'setPluginAnswer', ...command })
        expect(lastAnswers()).toMatchObject({ answers: [], refused: reason })
        void call().catch(() => undefined)
        expect(requests).toHaveLength(1)
      })

      it('refuse a failure of a table or DISABLED for a plugin the app did not describe', () => {
        notePlugin('Haptics')
        send({ type: 'setPluginAnswer', plugin: 'Haptics', method: 'play', answer: failure('x') })
        expect(lastAnswers().refused).toBe(
          'Haptics has no failure table in this app, so only a failure of the shell can answer its calls.',
        )
        send({
          type: 'setPluginAnswer',
          plugin: 'Haptics',
          method: 'play',
          answer: shell('disabled'),
        })
        expect(lastAnswers().refused).toBe(
          'Haptics has no capability in wear.config.json, so no shell answers its calls with DISABLED.',
        )
      })
    })

    describe('Wear OS', () => {
      beforeEach(() => onWatch('wearos'))

      it('resolve a permission request as the shell answers a denial, without sending it', async () => {
        send({
          type: 'setPluginAnswer',
          plugin: 'Sensor',
          method: 'requestPermissions',
          answer: DENIED,
        })
        expect(lastAnswers().answers).toEqual([
          {
            plugin: 'Sensor',
            method: 'requestPermissions',
            answer: DENIED,
            repeat: false,
          },
        ])
        await expect(call('requestPermissions')).resolves.toEqual({ display: 'denied' })
        expect(requests).toEqual([])
        const response = eventsOf('bridge').pop()
        expect(response).toMatchObject({
          phase: 'response',
          data: { display: 'denied' },
          simulated: true,
        })
        expect(response).not.toHaveProperty('error')
        expect(lastAnswers().used).toEqual({ plugin: 'Sensor', method: 'requestPermissions' })
      })
    })
  })

  describe('in the browser preview', () => {
    beforeEach(() => {
      setPlatform('dev')
      describePlugin(SENSOR)
    })

    const makePlugin = () => {
      const fallback = new DevSensor()
      const plugin = registerPlugin<{
        read(options: { secret: string }): Promise<{ value: number }>
        requestPermissions(): Promise<{ sensor: string }>
      }>('Sensor', { dev: () => fallback }, { redact: ['read'] })
      return { plugin, fallback }
    }

    it('answer a call of the plugin API before the development fallback runs', async () => {
      const { plugin, fallback } = makePlugin()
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
      expect(fallback.read).not.toHaveBeenCalled()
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
      expect(fallback.read).toHaveBeenCalledTimes(1)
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

    it('resolve a permission request as denied, and the fallback records the denial', async () => {
      const { plugin, fallback } = makePlugin()
      send({
        type: 'setPluginAnswer',
        plugin: 'Sensor',
        method: 'requestPermissions',
        answer: DENIED,
      })
      await expect(plugin.requestPermissions()).resolves.toEqual({ sensor: 'denied' })
      expect(fallback.requestPermissions).not.toHaveBeenCalled()
      expect(fallback.permission).toBe('denied')
      // The fallback's own answer agrees afterwards.
      await expect(plugin.requestPermissions()).resolves.toEqual({ sensor: 'denied' })
      expect(eventsOf('bridge')[1]).toMatchObject({
        phase: 'response',
        data: { sensor: 'denied' },
        simulated: true,
      })
    })

    it('need the platform for NOT_IMPLEMENTED of a plugin of the app, which the preview does not have', async () => {
      const greeter = registerPlugin<{ greet(): Promise<string> }>('Greeter', {
        dev: () => ({ greet: async () => 'hello' }),
      })
      send({
        type: 'setPluginAnswer',
        plugin: 'Greeter',
        method: 'greet',
        answer: shell('notImplemented'),
      })
      expect(lastAnswers().refused).toBe(
        'In the browser preview, notImplemented needs {platform}: watchos or wearos.',
      )
      send({
        type: 'setPluginAnswer',
        plugin: 'Greeter',
        method: 'greet',
        answer: shell('notImplemented', { platform: 'wearos' }),
      })
      await expect(greeter.greet()).rejects.toMatchObject({
        code: 'NOT_IMPLEMENTED',
        message: 'Greeter.greet is not implemented on wearos',
        plugin: 'Greeter',
        method: 'greet',
      })
    })

    it('know the plugins the app registered, with or without a description', () => {
      registerPlugin('Haptics', { dev: () => ({ play: async () => undefined }) })
      send({ type: 'requestFailures' })
      expect(eventsOf('failureTables')[0]).toMatchObject({
        plugins: ['Sensor', 'Haptics'],
        platform: 'dev',
      })
    })
  })
})
