import { buildSync } from 'esbuild'
import * as path from 'path'
import * as vm from 'vm'
import { WEAR_VERSIONS } from '@wearjs/core'
import { lowerToEs5 } from './commands/sync'
import { WEAR_LOWERING_HELPERS } from './lowering'

/**
 * `wear sync` lowers the bundle to ES5, where a subclass of `Error` gets a
 * plain `Error` back from its super call unless the class transform of the
 * lowering (lowering.ts) wraps the parent; `WearError` also sets its own
 * prototype, for a bundle made without that transform. This bundles a small module the way
 * the device bundle is made (esbuild, then the same ES5 lowering), runs it in
 * a context without `Proxy` as on Rhino, and checks that the errors of the
 * runtime and of a plugin keep their class and their code there.
 */
const root = path.resolve(__dirname, '../../..')

const MODULE = `
import {
  WearError,
  UnimplementedError,
  createNativeBridge,
  invalidArgument,
  registerPlugin,
} from '@wearjs/core'
import { SecureStorageError } from '@wearjs/plugin-secure-storage'
import { fakeHost } from './test-support/fake-host'

const results = []
const record = (name, error, Class) =>
  results.push({
    name,
    isWearError: error instanceof WearError,
    isClass: error instanceof Class,
    code: error.code,
    plugin: error.plugin,
    method: error.method,
    message: error.message,
    errorName: error.name,
  })

try {
  invalidArgument('Motion.startUpdates hz must be above 0')
} catch (error) {
  record('invalidArgument', error, WearError)
}
record('unimplemented', new UnimplementedError('Health', 'wearos'), UnimplementedError)
record('secureStorage', new SecureStorageError('SecureStorage.get: key must be a string'), SecureStorageError)

const globals = { WearAndroidBridge: fakeHost(request => (globals.last = request)) }
const bridge = createNativeBridge(globals, 'wearos')
bridge.call('Location', 'getCurrentPosition').then(undefined, error => record('native', error, WearError))
results.push({ name: 'request', request: globals.last })
globals.__wearNativeResponse(globals.last.callbackId, undefined, 'PERMISSION_DENIED', 'denied')

const older = { WearAndroidBridge: fakeHost(() => undefined, 1) }
try {
  createNativeBridge(older, 'wearos')
} catch (error) {
  record('incompatible', error, WearError)
  results.push({ name: 'told', calls: older.WearAndroidBridge.incompatibleCalls })
}

const Thing = registerPlugin('Thing', { wearos: () => ({ ping: () => 'pong' }) })
results.push({ name: 'plugin', value: typeof Thing.ping })
try {
  registerPlugin('Simulated', { dev: () => ({ ping: () => 'simulated' }) })
} catch (error) {
  record('devOnly', error, UnimplementedError)
}
globalThis.__results = results
globalThis.__proxy = typeof Proxy
`

const bundle = (): string =>
  buildSync({
    stdin: { contents: MODULE, resolveDir: root, loader: 'js' },
    bundle: true,
    format: 'iife',
    write: false,
    target: 'es2017',
    // As in the device bundle: the helpers of the class transform.
    banner: { js: WEAR_LOWERING_HELPERS },
    define: { __WEAR_DEV__: 'false' },
    alias: {
      '@wearjs/core/devtools': path.join(root, 'packages/core/src/devtools/index.ts'),
      '@wearjs/core': path.join(root, 'packages/core/src/index.ts'),
      '@wearjs/plugin-secure-storage': path.join(
        root,
        'packages/plugins/secure-storage/src/index.ts',
      ),
    },
    logLevel: 'silent',
  }).outputFiles[0].text

interface Result {
  name: string
  request?: unknown
  calls?: unknown
  isWearError?: boolean
  isClass?: boolean
  code?: string
  plugin?: string
  method?: string
  message?: string
  errorName?: string
}

describe('WearError after the ES5 lowering of wear sync', () => {
  let results: Result[]
  let proxy: string

  beforeAll(async () => {
    const lowered = lowerToEs5(bundle()).outputText
    expect(lowered).not.toMatch(/\bclass\s+[A-Za-z]/)
    const context: Record<string, unknown> = {
      console: { log: () => undefined, warn: () => undefined, error: () => undefined },
      setTimeout,
      clearTimeout,
      // Rhino (Wear OS) has no ES2015 Proxy.
      Proxy: undefined,
      WEAR_PLATFORM: 'wearos',
    }
    context.globalThis = context
    vm.runInNewContext(lowered, context)
    // The native rejection settles on a later turn.
    await new Promise(resolve => setTimeout(resolve, 0))
    results = context.__results as Result[]
    proxy = context.__proxy as string
  })

  const byName = (name: string): Result | undefined => results.find(entry => entry.name === name)

  it('runs where Proxy is missing', () => {
    expect(proxy).toBe('undefined')
    expect(byName('plugin')).toEqual({ name: 'plugin', value: 'function' })
  })

  it('keeps instanceof and the code of a WearError', () => {
    expect(byName('invalidArgument')).toMatchObject({
      isWearError: true,
      isClass: true,
      code: 'INVALID_ARGUMENT',
      plugin: 'Motion',
      method: 'startUpdates',
      errorName: 'WearError',
    })
  })

  it('keeps the class of a subclass in the runtime and in a plugin', () => {
    expect(byName('unimplemented')).toMatchObject({
      isWearError: true,
      isClass: true,
      code: 'NOT_IMPLEMENTED',
      errorName: 'UnimplementedError',
    })
    expect(byName('secureStorage')).toMatchObject({
      isWearError: true,
      isClass: true,
      code: 'INVALID_ARGUMENT',
      errorName: 'SecureStorageError',
    })
  })

  it('refuses a plugin that only has a development implementation', () => {
    expect(byName('devOnly')).toMatchObject({
      isWearError: true,
      isClass: true,
      code: 'NOT_IMPLEMENTED',
      errorName: 'UnimplementedError',
      message: expect.stringContaining('only has a development implementation'),
    })
  })

  it('sends a request as four strings to a host of its bridge version', () => {
    expect(byName('request')).toEqual({
      name: 'request',
      request: {
        callbackId: 'Location.getCurrentPosition.1',
        plugin: 'Location',
        method: 'getCurrentPosition',
        argsJson: '{}',
        args: {},
      },
    })
  })

  it('refuses a shell of another bridge version and tells it', () => {
    expect(byName('incompatible')).toMatchObject({
      isWearError: true,
      isClass: true,
      code: 'INCOMPATIBLE_SHELL',
      message: expect.stringContaining(
        `The app script speaks bridge protocol ${WEAR_VERSIONS.bridge} and the native shell speaks 1.`,
      ),
    })
    expect(byName('told')).toEqual({
      name: 'told',
      calls: [['bridge', String(WEAR_VERSIONS.bridge)]],
    })
  })

  it('rejects a native failure with the code the shell sends', () => {
    expect(byName('native')).toMatchObject({
      isWearError: true,
      code: 'PERMISSION_DENIED',
      plugin: 'Location',
      method: 'getCurrentPosition',
      message: 'denied',
    })
  })
})
