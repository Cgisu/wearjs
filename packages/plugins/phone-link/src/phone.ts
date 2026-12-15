import {
  WebPlugin,
  registerPlugin as registerCapacitorPlugin,
  type PluginListenerHandle as CapacitorListenerHandle,
} from '@capacitor/core'
import {
  answeredError,
  createBridgePlugin,
  reportError,
  type PluginListenerHandle,
  type WearError,
} from '@wearjs/core'
import { PHONE_LINK_FAILURES } from './failures'
import {
  MAX_PAYLOAD_BYTES,
  checkPayload,
  type PhoneLinkEvent,
  type PhoneLinkEvents,
  type PhoneMessage,
  type ReachabilityState,
} from './payload'

// The phone side of the link for a phone app built with Capacitor: the
// Capacitor plugin `PhoneLink` of this package (capacitor/ios and
// capacitor/android, which compile the phone sources of native/ios and
// native/android) behind the same payload shapes as the watch API.

export { MAX_PAYLOAD_BYTES, PHONE_LINK_FAILURES }
export type { PhoneLinkEvent, PhoneLinkEvents, PhoneMessage, ReachabilityState }

/** A message of the watch waiting on the phone until the app acknowledges it. */
export interface QueuedMessage {
  id: string
  message: PhoneMessage
}

/** The events the Capacitor plugin sends: `queued` tells that messages wait in the inbox. */
export type NativePhoneLinkEvent = 'queued' | 'context' | 'reachabilityChange'

/**
 * The Capacitor plugin `PhoneLink` as the native sides implement it: the
 * methods of {@link PhoneLinkPhonePlugin} plus the inbox of the watch's
 * messages, which is taken and acknowledged as on a watch.
 */
export interface NativePhoneLink {
  send(options: { message: PhoneMessage }): Promise<void>
  transfer(options: { message: PhoneMessage }): Promise<void>
  updateContext(options: { context: PhoneMessage }): Promise<void>
  isReachable(): Promise<ReachabilityState>
  takeQueued(): Promise<{ messages?: QueuedMessage[] }>
  ackQueued(options: { ids: string[] }): Promise<void>
  addListener(
    event: NativePhoneLinkEvent,
    listener: (data: unknown) => void,
  ): Promise<CapacitorListenerHandle>
}

/**
 * Messages to and from the wear.js watch app, from a phone app: over
 * WatchConnectivity on the iPhone and the Wear OS Data Layer on Android, with
 * the payloads of the watch's `PhoneLink` plugin. Every rejection is a
 * `WearError` of `PHONE_LINK_FAILURES`.
 */
export interface PhoneLinkPhonePlugin {
  /**
   * Send a message to the watch app. Resolves once the watch app has it;
   * rejects with `UNAVAILABLE` while no watch app is reachable, and with
   * `INVALID_ARGUMENT` when the message is not a JSON object of at most
   * {@link MAX_PAYLOAD_BYTES}.
   */
  send(options: { message: PhoneMessage }): Promise<void>
  /**
   * Publish the phone's latest state to the watch app, now or when it next
   * runs. Coalesced, not queued: the watch sees the most recent context.
   */
  updateContext(options: { context: PhoneMessage }): Promise<void>
  /**
   * Queue a message for the watch app. Resolves once it is queued; the
   * system delivers queued messages in order whenever it can, also while
   * the watch app is not running. Same payload rules as `send`.
   */
  transfer(options: { message: PhoneMessage }): Promise<void>
  /** Whether the watch app can receive a `send` right now. */
  isReachable(): Promise<ReachabilityState>
  /**
   * Subscribe to an event of the watch; await the handle and call
   * `remove()` to stop. A `message` listener also gets the messages that
   * arrived while no listener existed, in the order they were sent.
   */
  addListener<E extends PhoneLinkEvent>(
    event: E,
    listener: (data: PhoneLinkEvents[E]) => void,
  ): Promise<PluginListenerHandle>
}

/** What Capacitor rejects a call with: a message and, from a native side, a code. */
interface CapacitorFailure {
  message?: unknown
  code?: unknown
}

/**
 * The `WearError` of a rejection of the Capacitor plugin. A failure of the
 * phone side carries a message and a code of `PHONE_LINK_FAILURES` and is
 * kept; Capacitor's own `UNIMPLEMENTED` (no implementation of the plugin on
 * this platform, or the app does not include it) is `phoneNotImplemented`,
 * and anything else `phoneFailed`.
 */
export const phoneLinkError = (method: string, failure: unknown): WearError => {
  const { message, code } = (failure ?? {}) as CapacitorFailure
  const reason = typeof message === 'string' && message !== '' ? message : String(failure)
  if (code === 'UNIMPLEMENTED') {
    return PHONE_LINK_FAILURES.error('phoneNotImplemented', { method, reason })
  }
  if (reason.startsWith(`PhoneLink.${method} `)) {
    return answeredError(reason, code, { plugin: 'PhoneLink', method })
  }
  return PHONE_LINK_FAILURES.error('phoneFailed', { method, reason })
}

type MessageListener = (data: PhoneMessage) => void

/**
 * The phone API over the Capacitor plugin. The payloads are checked before
 * they reach the native side, which checks them again. Messages of the watch
 * wait in the native inbox: they are taken once a `message` listener exists
 * and whenever the native side sends `queued`, handed to the listeners in
 * order, and only then acknowledged, so a message whose handling did not
 * finish is taken again.
 */
export class CapacitorPhoneLink implements PhoneLinkPhonePlugin {
  private messageListeners: MessageListener[] = []
  private watchingQueue: Promise<CapacitorListenerHandle> | undefined
  // Only the queue of the bridge helper is used: it calls nothing on a bridge.
  private queue = createBridgePlugin('PhoneLink').pullQueue<QueuedMessage, PhoneMessage>({
    take: () => this.call('takeQueued', () => this.native.takeQueued()).then(r => r?.messages),
    listeners: () => this.messageListeners,
    eventOf: entry => entry.message,
    ack: messages =>
      this.call('ackQueued', () => this.native.ackQueued({ ids: messages.map(entry => entry.id) })),
    context: 'PhoneLink queued messages',
    listenerContext: 'PhoneLink message listener',
  })

  constructor(private readonly native: NativePhoneLink) {}

  private async call<R>(method: string, run: () => Promise<R>): Promise<R> {
    try {
      return await run()
    } catch (failure) {
      throw phoneLinkError(method, failure)
    }
  }

  async send(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('send', options?.message)
    await this.call('send', () => this.native.send({ message: options.message }))
  }

  async updateContext(options: { context: PhoneMessage }): Promise<void> {
    checkPayload('updateContext', options?.context)
    await this.call('updateContext', () => this.native.updateContext({ context: options.context }))
  }

  async transfer(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('transfer', options?.message)
    await this.call('transfer', () => this.native.transfer({ message: options.message }))
  }

  async isReachable(): Promise<ReachabilityState> {
    const state = await this.call('isReachable', () => this.native.isReachable())
    return { reachable: state?.reachable === true }
  }

  async addListener<E extends PhoneLinkEvent>(
    event: E,
    listener: (data: PhoneLinkEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    if (event !== 'message') {
      const handle = await this.call('addListener', () =>
        this.native.addListener(event as NativePhoneLinkEvent, data =>
          listener((data ?? {}) as PhoneLinkEvents[E]),
        ),
      )
      return synchronousHandle(handle)
    }
    const messageListener = listener as MessageListener
    if (!this.watchingQueue) {
      const watching = this.native.addListener('queued', () => this.queue.pull())
      this.watchingQueue = watching
      // A later listener tries again.
      watching.catch(() => {
        if (this.watchingQueue === watching) this.watchingQueue = undefined
      })
    }
    await this.call('addListener', () => this.watchingQueue!)
    this.messageListeners.push(messageListener)
    this.queue.pull()
    let removed = false
    return {
      remove: () => {
        if (removed) return
        removed = true
        this.messageListeners = this.messageListeners.filter(entry => entry !== messageListener)
      },
    }
  }
}

/**
 * A handle whose `remove()` returns at once, as the watch API's does:
 * Capacitor's own handle removes the listener with a promise, and a failure
 * of it is reported.
 */
const synchronousHandle = (handle: CapacitorListenerHandle): PluginListenerHandle => {
  let removed = false
  return {
    remove: () => {
      if (removed) return
      removed = true
      Promise.resolve()
        .then(() => handle.remove())
        .catch((error: unknown) => reportError(error, 'PhoneLink listener removal'))
    },
  }
}

/**
 * The Capacitor plugin in a browser, where no watch exists: it behaves as the
 * watch API's development fallback does. `send` and `updateContext` are
 * recorded, the watch is unreachable until `reachable` is set (`send`
 * rejects meanwhile, as on a phone with no watch nearby), and
 * {@link WebPhoneLink.emit} simulates an event of the watch; a `message`
 * waits in the inbox as on a phone.
 */
export class WebPhoneLink extends WebPlugin implements NativePhoneLink {
  sent: PhoneMessage[] = []
  /** Messages queued with `transfer`; queuing needs no reachable watch. */
  transferred: PhoneMessage[] = []
  context: PhoneMessage | undefined
  reachable = false
  private inbox: QueuedMessage[] = []
  private nextId = 0

  async send(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('send', options?.message)
    if (!this.reachable) throw PHONE_LINK_FAILURES.error('watchUnreachable')
    this.sent.push(options.message)
  }

  async updateContext(options: { context: PhoneMessage }): Promise<void> {
    checkPayload('updateContext', options?.context)
    this.context = options.context
  }

  async transfer(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('transfer', options?.message)
    this.transferred.push(options.message)
  }

  async isReachable(): Promise<ReachabilityState> {
    return { reachable: this.reachable }
  }

  async takeQueued(): Promise<{ messages: QueuedMessage[] }> {
    return { messages: this.inbox.slice() }
  }

  async ackQueued(options: { ids: string[] }): Promise<void> {
    const ids = new Set(options?.ids ?? [])
    this.inbox = this.inbox.filter(entry => !ids.has(entry.id))
  }

  /** Simulate an event of the watch in a browser or a test. */
  emit<E extends PhoneLinkEvent>(event: E, data: PhoneLinkEvents[E]): void {
    if (event === 'message') {
      this.nextId += 1
      this.inbox.push({ id: String(this.nextId).padStart(13, '0'), message: data as PhoneMessage })
      this.notifyListeners('queued', {})
      return
    }
    this.notifyListeners(event, data)
  }
}

/**
 * The `PhoneLink` API of a phone app built with Capacitor; in a browser it
 * runs on {@link WebPhoneLink}.
 */
export const PhoneLink: PhoneLinkPhonePlugin = new CapacitorPhoneLink(
  registerCapacitorPlugin<NativePhoneLink>('PhoneLink', { web: () => new WebPhoneLink() }),
)
