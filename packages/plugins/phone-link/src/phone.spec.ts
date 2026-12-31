import * as fs from 'fs'
import * as path from 'path'
import type { PluginListenerHandle as CapacitorListenerHandle } from '@capacitor/core'
import { WearError, setErrorReporter } from '@wearjs/core'
import {
  CapacitorPhoneLink,
  MAX_PAYLOAD_BYTES,
  PHONE_LINK_FAILURES,
  WebPhoneLink,
  phoneLinkError,
  type NativePhoneLink,
  type NativePhoneLinkEvent,
  type QueuedMessage,
} from './phone'

/** A Capacitor plugin as the native sides answer it: calls are recorded, events are sent with `emit`. */
class FakeNative implements NativePhoneLink {
  calls: { method: string; args?: unknown }[] = []
  inbox: QueuedMessage[] = []
  listeners = new Map<string, ((data: unknown) => void)[]>()
  removed: string[] = []
  failure: { message: string; code?: string } | undefined
  reachable = true

  private answer<R>(method: string, args: unknown, result: R): Promise<R> {
    this.calls.push(args === undefined ? { method } : { method, args })
    return this.failure ? Promise.reject(this.failure) : Promise.resolve(result)
  }

  send(options: { message: Record<string, unknown> }) {
    return this.answer('send', options, undefined)
  }
  transfer(options: { message: Record<string, unknown> }) {
    return this.answer('transfer', options, undefined)
  }
  updateContext(options: { context: Record<string, unknown> }) {
    return this.answer('updateContext', options, undefined)
  }
  isReachable() {
    return this.answer('isReachable', undefined, { reachable: this.reachable })
  }
  takeQueued() {
    return this.answer('takeQueued', undefined, { messages: this.inbox.slice() })
  }
  ackQueued(options: { ids: string[] }) {
    this.inbox = this.inbox.filter(entry => !options.ids.includes(entry.id))
    return this.answer('ackQueued', options, undefined)
  }
  addListener(
    event: NativePhoneLinkEvent,
    listener: (data: unknown) => void,
  ): Promise<CapacitorListenerHandle> {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    return Promise.resolve({
      remove: async () => {
        this.removed.push(event)
        this.listeners.set(
          event,
          (this.listeners.get(event) ?? []).filter(entry => entry !== listener),
        )
      },
    })
  }
  emit(event: NativePhoneLinkEvent, data: unknown = {}) {
    for (const listener of this.listeners.get(event) ?? []) listener(data)
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

const caught = async (run: () => Promise<unknown>): Promise<WearError> => {
  try {
    await run()
  } catch (error) {
    return error as WearError
  }
  throw new Error('expected a rejection')
}

const view = (error: WearError) => ({
  name: error.name,
  message: error.message,
  code: error.code,
  plugin: error.plugin,
  method: error.method,
})

describe('CapacitorPhoneLink', () => {
  afterEach(() => setErrorReporter(undefined))

  it('passes the payloads to the plugin with the shapes of the watch API', async () => {
    const native = new FakeNative()
    const link = new CapacitorPhoneLink(native)
    await link.send({ message: { kind: 'ping' } })
    await link.transfer({ message: { n: 1 } })
    await link.updateContext({ context: { phoneTime: 3 } })
    await expect(link.isReachable()).resolves.toEqual({ reachable: true })
    expect(native.calls).toEqual([
      { method: 'send', args: { message: { kind: 'ping' } } },
      { method: 'transfer', args: { message: { n: 1 } } },
      { method: 'updateContext', args: { context: { phoneTime: 3 } } },
      { method: 'isReachable' },
    ])
  })

  it('rejects what the transports cannot carry before the plugin is called', async () => {
    const native = new FakeNative()
    const link = new CapacitorPhoneLink(native)
    const notAnObject = await caught(() =>
      link.send({ message: [1] as unknown as Record<string, unknown> }),
    )
    expect(view(notAnObject)).toEqual({
      name: 'WearError',
      message: 'PhoneLink.send needs a message that is a JSON object',
      code: 'INVALID_ARGUMENT',
      plugin: 'PhoneLink',
      method: 'send',
    })
    // {"a":""} is 8 bytes: one byte over the limit.
    const over = { a: 'x'.repeat(MAX_PAYLOAD_BYTES - 7) }
    const tooLarge = await caught(() => link.updateContext({ context: over }))
    expect(tooLarge.message).toBe(
      `PhoneLink.updateContext failed: the context is ${MAX_PAYLOAD_BYTES + 1} bytes as JSON; the limit is ${MAX_PAYLOAD_BYTES}`,
    )
    expect(tooLarge.code).toBe('INVALID_ARGUMENT')
    await link.transfer({ message: { a: 'x'.repeat(MAX_PAYLOAD_BYTES - 8) } })
    expect(native.calls.map(call => call.method)).toEqual(['transfer'])
  })

  it('keeps the code and the message of a failure of the phone side', async () => {
    const native = new FakeNative()
    native.failure = {
      message: 'PhoneLink.send failed: the watch is not reachable',
      code: 'UNAVAILABLE',
    }
    const link = new CapacitorPhoneLink(native)
    const error = await caught(() => link.send({ message: {} }))
    expect(error).toBeInstanceOf(WearError)
    expect(view(error)).toEqual(view(PHONE_LINK_FAILURES.error('watchUnreachable')))

    native.failure = {
      message: 'PhoneLink.send failed: Message reply took too long.',
      code: 'TIMEOUT',
    }
    expect(view(await caught(() => link.send({ message: {} })))).toMatchObject({
      code: 'TIMEOUT',
      method: 'send',
    })
  })

  it('maps the unimplemented plugin of Capacitor to NOT_IMPLEMENTED', async () => {
    const native = new FakeNative()
    native.failure = {
      message: '"PhoneLink" plugin is not implemented on ios',
      code: 'UNIMPLEMENTED',
    }
    const error = await caught(() => new CapacitorPhoneLink(native).isReachable())
    expect(view(error)).toEqual(
      view(
        PHONE_LINK_FAILURES.error('phoneNotImplemented', {
          method: 'isReachable',
          reason: '"PhoneLink" plugin is not implemented on ios',
        }),
      ),
    )
    expect(error.code).toBe('NOT_IMPLEMENTED')
  })

  it('gives any other rejection as phoneFailed', () => {
    expect(view(phoneLinkError('transfer', new Error('the bridge is gone')))).toEqual(
      view(
        PHONE_LINK_FAILURES.error('phoneFailed', {
          method: 'transfer',
          reason: 'the bridge is gone',
        }),
      ),
    )
    expect(phoneLinkError('send', undefined).code).toBe('NATIVE_ERROR')
    // A message of another method is not taken for one of this call.
    expect(
      phoneLinkError('send', { message: 'PhoneLink.transfer failed: x', code: 'NATIVE_ERROR' })
        .message,
    ).toBe('PhoneLink.send failed in the phone app: PhoneLink.transfer failed: x')
  })

  it('hands the waiting messages to a message listener in order and acknowledges them after', async () => {
    const native = new FakeNative()
    native.inbox = [
      { id: '0000000000001-00000000', message: { n: 1 } },
      { id: '0000000000002-00000000', message: { n: 2 } },
    ]
    const link = new CapacitorPhoneLink(native)
    const received: unknown[] = []
    const handle = await link.addListener('message', message => {
      received.push(message)
      // Nothing is acknowledged while the listeners run.
      expect(native.calls.some(call => call.method === 'ackQueued')).toBe(false)
    })
    await settle()
    expect(received).toEqual([{ n: 1 }, { n: 2 }])
    expect(native.calls).toContainEqual({
      method: 'ackQueued',
      args: { ids: ['0000000000001-00000000', '0000000000002-00000000'] },
    })

    native.inbox = [{ id: '0000000000003-00000000', message: { n: 3 } }]
    native.emit('queued')
    await settle()
    expect(received).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }])

    handle.remove()
    native.inbox = [{ id: '0000000000004-00000000', message: { n: 4 } }]
    native.emit('queued')
    await settle()
    expect(received).toHaveLength(3)
    // Without a listener the message stays in the inbox.
    expect(native.inbox).toHaveLength(1)
  })

  it('takes nothing before a message listener exists', async () => {
    const native = new FakeNative()
    native.inbox = [{ id: '0000000000001-00000000', message: { n: 1 } }]
    const link = new CapacitorPhoneLink(native)
    await link.addListener('context', () => {})
    native.emit('queued')
    await settle()
    expect(native.calls).toEqual([])
  })

  it('passes context and reachability events, and removes their listener at once', async () => {
    const native = new FakeNative()
    const link = new CapacitorPhoneLink(native)
    const contexts: unknown[] = []
    const reachability: unknown[] = []
    const handle = await link.addListener('context', context => contexts.push(context))
    await link.addListener('reachabilityChange', state => reachability.push(state))
    native.emit('context', { watchTime: 1 })
    native.emit('reachabilityChange', { reachable: false })
    expect(contexts).toEqual([{ watchTime: 1 }])
    expect(reachability).toEqual([{ reachable: false }])

    expect(handle.remove()).toBeUndefined()
    handle.remove()
    await settle()
    expect(native.removed).toEqual(['context'])
    native.emit('context', { watchTime: 2 })
    expect(contexts).toHaveLength(1)
  })

  it('reports a listener removal that fails', async () => {
    const reports: string[] = []
    setErrorReporter((_error, context) => reports.push(String(context)))
    const native = new FakeNative()
    native.addListener = async () => ({
      remove: () => Promise.reject(new Error('gone')),
    })
    const handle = await new CapacitorPhoneLink(native).addListener('context', () => {})
    handle.remove()
    await settle()
    expect(reports).toEqual(['PhoneLink listener removal'])
  })
})

describe('WebPhoneLink', () => {
  it('behaves as the development fallback of the watch API', async () => {
    const web = new WebPhoneLink()
    const link = new CapacitorPhoneLink(web)
    await expect(link.isReachable()).resolves.toEqual({ reachable: false })
    const error = await caught(() => link.send({ message: { kind: 'ping' } }))
    expect(view(error)).toEqual(view(PHONE_LINK_FAILURES.error('watchUnreachable')))
    expect(web.sent).toEqual([])
    web.reachable = true
    await link.send({ message: { kind: 'ping' } })
    await link.transfer({ message: { n: 1 } })
    await link.updateContext({ context: { a: 1 } })
    expect(web.sent).toEqual([{ kind: 'ping' }])
    expect(web.transferred).toEqual([{ n: 1 }])
    expect(web.context).toEqual({ a: 1 })
  })

  it('simulates the events of the watch, with messages through the inbox', async () => {
    const web = new WebPhoneLink()
    const link = new CapacitorPhoneLink(web)
    web.emit('message', { early: true })
    const messages: unknown[] = []
    const contexts: unknown[] = []
    await link.addListener('message', message => messages.push(message))
    await link.addListener('context', context => contexts.push(context))
    await settle()
    web.emit('message', { n: 2 })
    web.emit('context', { c: 1 })
    await settle()
    expect(messages).toEqual([{ early: true }, { n: 2 }])
    expect(contexts).toEqual([{ c: 1 }])
    await expect(web.takeQueued()).resolves.toEqual({ messages: [] })
  })
})

describe('the Capacitor plugin', () => {
  const root = path.join(__dirname, '..')
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8')
  const methods = ['send', 'transfer', 'updateContext', 'isReachable', 'takeQueued', 'ackQueued']

  it('has the methods of NativePhoneLink on the iPhone and Android', () => {
    const swift = read('capacitor/ios/WearPhoneLinkCapacitor.swift')
    const kotlin = read(
      'capacitor/android/src/main/java/wearjs/phone/capacitor/WearPhoneLinkCapacitorPlugin.kt',
    )
    expect(swift).toContain('public let jsName = "PhoneLink"')
    expect(kotlin).toContain('@CapacitorPlugin(name = "PhoneLink")')
    for (const method of methods) {
      expect(swift).toContain(
        `CAPPluginMethod(name: "${method}", returnType: CAPPluginReturnPromise)`,
      )
      expect(swift).toContain(`@objc public func ${method}(_ call: CAPPluginCall)`)
      expect(kotlin).toContain(`@PluginMethod\n  fun ${method}(call: PluginCall)`)
    }
    for (const event of ['queued', 'context', 'reachabilityChange']) {
      expect(swift).toContain(`notifyListeners("${event}"`)
      expect(kotlin).toContain(`notifyListeners("${event}"`)
    }
  })

  it('is the Swift package and the Android library the Capacitor CLI looks for', () => {
    const manifest = JSON.parse(read('package.json')) as {
      name: string
      files: string[]
      capacitor: { ios: { src: string }; android: { src: string } }
      peerDependencies: Record<string, string>
      peerDependenciesMeta: Record<string, { optional?: boolean }>
    }
    // The CLI names a plugin's Swift package after the npm name.
    const swiftName = manifest.name
      .replace(/\//g, '_')
      .replace(/-/g, '_')
      .replace(/@/g, '')
      .replace(/_\w/g, match => match[1].toUpperCase())
    const name = swiftName.charAt(0).toUpperCase() + swiftName.slice(1)
    expect(name).toBe('WearjsPluginPhoneLink')
    const swiftPackage = read('Package.swift')
    expect(swiftPackage).toContain(`name: "${name}",`)
    expect(swiftPackage).toContain(`.library(name: "${name}", targets: ["WearPhoneLinkCapacitor"])`)
    for (const source of [...swiftPackage.matchAll(/^ {8}"([^"]+\.swift)",$/gm)].map(m => m[1])) {
      expect(fs.existsSync(path.join(root, source))).toBe(true)
    }
    // The inbox is kept in user defaults, which an app has to declare.
    const privacy = 'capacitor/ios/PrivacyInfo.xcprivacy'
    expect(swiftPackage).toContain(`resources: [.process("${privacy}")]`)
    expect(read(privacy)).toContain('<string>NSPrivacyAccessedAPICategoryUserDefaults</string>')
    expect(read(privacy)).toContain('<string>CA92.1</string>')
    expect(manifest.capacitor).toEqual({
      ios: { src: 'capacitor/ios' },
      android: { src: 'capacitor/android' },
    })
    expect(manifest.files).toEqual(expect.arrayContaining(['capacitor', 'Package.swift', 'native']))
    expect(manifest.peerDependencies['@capacitor/core']).toBe('>=9.0.0')
    expect(manifest.peerDependenciesMeta['@capacitor/core']).toEqual({ optional: true })
  })

  it('builds the Android library with the Data Layer client of the watch app', () => {
    const gradle = read('capacitor/android/build.gradle')
    const descriptor = JSON.parse(read('wear-plugin.json')) as {
      wearos: { dependencies: { notation: string }[] }
    }
    const wearable = descriptor.wearos.dependencies.find(entry =>
      entry.notation.startsWith('com.google.android.gms:play-services-wearable:'),
    )!
    expect(gradle).toContain(`implementation '${wearable.notation}'`)
    for (const dir of ['../../native/android', '../../native/wearos/codec']) {
      expect(gradle).toContain(`'${dir}'`)
    }
    // The codec's folder holds the codec only: the rest of native/wearos is the watch's.
    expect(fs.readdirSync(path.join(root, 'native/wearos/codec'))).toEqual([
      'WearPhoneLinkCodec.kt',
    ])
    const manifest = read('capacitor/android/src/main/AndroidManifest.xml')
    expect(manifest).toContain('android:name="wearjs.phone.WearPhoneLinkService"')
  })
})
