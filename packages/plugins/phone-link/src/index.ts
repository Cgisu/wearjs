import {
  EventEmitter,
  createBridgePlugin,
  describePlugin,
  invalidArgument,
  onDevPluginEvent,
  registerPlugin,
  utf8Length,
  type PluginListenerHandle,
} from '@wearjs/core'
import { PHONE_LINK_FAILURES } from './failures'

/**
 * A message is a JSON-serializable map exchanged with the paired phone.
 * The same shape crosses the wire on each platform; keep values to JSON
 * primitives so WatchConnectivity and the Data Layer can both carry them.
 */
export type PhoneMessage = Record<string, unknown>

export interface ReachabilityState {
  /** True when the paired phone can receive an interactive `send` right now. */
  reachable: boolean
}

/**
 * Events pushed from native, with what each delivers:
 * - `message`: an interactive or queued message arrived from the phone
 * - `context`: the phone published new application context
 * - `reachabilityChange`: reachability flipped ({@link ReachabilityState})
 */
export interface PhoneLinkEvents {
  message: PhoneMessage
  context: PhoneMessage
  reachabilityChange: ReachabilityState
}

/** The name of a {@link PhoneLinkEvents} event. */
export type PhoneLinkEvent = keyof PhoneLinkEvents

/** The largest message or context, in bytes of its UTF-8 JSON, that either transport carries. */
export const MAX_PAYLOAD_BYTES = 65536

/** The rejection of `send` while no phone can receive it, the same on every platform. */

/**
 * Rejects what the transports cannot carry: anything but a JSON object, and
 * an object whose JSON is larger than {@link MAX_PAYLOAD_BYTES}.
 */
const checkPayload = (method: 'send' | 'transfer' | 'updateContext', value: unknown): void => {
  const what = method === 'updateContext' ? 'context' : 'message'
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalidArgument(`PhoneLink.${method} needs a ${what} that is a JSON object`)
  }
  const json = JSON.stringify(value)
  const size = utf8Length(json)
  if (size > MAX_PAYLOAD_BYTES) {
    invalidArgument(
      `PhoneLink.${method} failed: the ${what} is ${size} bytes as JSON; the limit is ${MAX_PAYLOAD_BYTES}`,
    )
  }
}

/**
 * Messages to and from the companion phone app, over WatchConnectivity
 * (WCSession) on watchOS and the Wear OS Data Layer (MessageClient /
 * DataClient / NodeClient), normalized to the same JSON message shape so app
 * code does not branch per platform.
 */
export interface PhoneLinkPlugin {
  /**
   * Send an interactive message to the companion phone app. Resolves once
   * the phone has it (watchOS: the iPhone app acknowledged it; Wear OS: the
   * Data Layer delivered it); rejects when no phone is reachable, and when
   * the message is not a JSON object of at most {@link MAX_PAYLOAD_BYTES}.
   */
  send(options: { message: PhoneMessage }): Promise<void>
  /**
   * Publish the latest app state to the phone. Coalesced, not queued: the
   * phone always sees the most recent context, not every intermediate
   * update. Delivered opportunistically even when the phone is asleep.
   */
  updateContext(options: { context: PhoneMessage }): Promise<void>
  /**
   * Queue a message for the companion phone app. Resolves once it is queued,
   * not delivered: the system delivers queued messages in order whenever it
   * can, also to a phone app that is not running, which the system may start
   * in the background to take them. Use it for anything that must arrive
   * even while the other side is away; use `send` for what only matters now.
   * Queued messages from the phone arrive as `message` events, in order,
   * when this app next runs. Same payload rules as `send`.
   */
  transfer(options: { message: PhoneMessage }): Promise<void>
  /** Whether the paired phone can receive an interactive `send` right now. */
  isReachable(): Promise<ReachabilityState>
  /** Subscribe to a phone event; await the handle and call `remove()` to stop. */
  addListener<E extends PhoneLinkEvent>(
    event: E,
    listener: (data: PhoneLinkEvents[E]) => void,
  ): Promise<PluginListenerHandle>
}

/** A queued message as the shell keeps it until the app acknowledges it. */
interface QueuedMessage {
  id: string
  message: PhoneMessage
}

type MessageListener = (data: PhoneMessage) => void

/**
 * Watch implementation: bridge calls and events handled by the shell.
 *
 * Queued messages from the phone wait in the shell's inbox. They are pulled
 * with `takeQueued` once a `message` listener exists and whenever the shell
 * signals `queued`, handed to the listeners in order, and only then removed
 * with `ackQueued`, so a crash in between delivers them again.
 */
class BridgePhoneLink implements PhoneLinkPlugin {
  private native = createBridgePlugin('PhoneLink')
  private messageListeners: MessageListener[] = []
  private watchingQueue: PluginListenerHandle | undefined
  private queue = this.native.pullQueue<QueuedMessage, PhoneMessage>({
    take: () =>
      this.native
        .call<{ messages?: QueuedMessage[] }>('takeQueued')
        .then(result => result?.messages),
    listeners: () => this.messageListeners,
    eventOf: entry => entry.message,
    ack: messages => this.native.call('ackQueued', { ids: messages.map(entry => entry.id) }),
    context: 'PhoneLink queued messages',
    listenerContext: 'PhoneLink message listener',
  })

  async send(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('send', options?.message)
    await this.native.call('send', options)
  }

  async updateContext(options: { context: PhoneMessage }): Promise<void> {
    checkPayload('updateContext', options?.context)
    await this.native.call('updateContext', options)
  }

  async transfer(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('transfer', options?.message)
    await this.native.call('transfer', options)
  }

  isReachable(): Promise<ReachabilityState> {
    return this.native.call<ReachabilityState>('isReachable')
  }

  async addListener<E extends PhoneLinkEvent>(
    event: E,
    listener: (data: PhoneLinkEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    const handle = this.native.on(event, data => listener((data ?? {}) as PhoneLinkEvents[E]))
    if (event !== 'message') return handle
    const messageListener = listener as MessageListener
    this.messageListeners.push(messageListener)
    if (!this.watchingQueue) {
      this.watchingQueue = this.native.on('queued', () => this.queue.pull())
    }
    this.queue.pull()
    let removed = false
    return {
      remove: () => {
        if (removed) return
        removed = true
        this.messageListeners = this.messageListeners.filter(entry => entry !== messageListener)
        handle.remove()
      },
    }
  }
}

/**
 * Dev fallback so app code and tests run without a paired phone. Messages
 * and context are recorded; {@link DevPhoneLink.emit} lets tests and desktop
 * dev simulate incoming phone events. Reachability defaults to false (no
 * phone in dev) and is settable; `send` rejects while it is false, as on a
 * watch.
 */
export class DevPhoneLink implements PhoneLinkPlugin {
  sent: PhoneMessage[] = []
  /** Messages queued with `transfer`; queuing needs no reachable phone. */
  transferred: PhoneMessage[] = []
  context: PhoneMessage | undefined
  reachable = false
  private events = new EventEmitter()

  async send(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('send', options?.message)
    // As on a watch: a message needs a reachable phone.
    if (!this.reachable) throw PHONE_LINK_FAILURES.error('unreachable')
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

  async addListener<E extends PhoneLinkEvent>(
    event: E,
    listener: (data: PhoneLinkEvents[E]) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(event, listener as (data: unknown) => void)
  }

  /** Simulate a phone event in dev/tests. */
  emit<E extends PhoneLinkEvent>(event: E, data: PhoneLinkEvents[E]): void {
    this.events.emit(event, data)
  }
}

export { BridgePhoneLink }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** The `PhoneLink` plugin: {@link BridgePhoneLink} on watchOS and Wear OS, {@link DevPhoneLink} in development. */
export const PhoneLink = registerPlugin<PhoneLinkPlugin>('PhoneLink', {
  watchos: () => new BridgePhoneLink(),
  wearos: () => new BridgePhoneLink(),
  // A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
  dev:
    typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false
      ? () => {
          const phoneLink = new DevPhoneLink()
          // Events the developer tools send reach the fallback as native events reach a watch.
          onDevPluginEvent('PhoneLink', (event, data) =>
            phoneLink.emit(
              event as PhoneLinkEvent,
              (data ?? {}) as PhoneLinkEvents[PhoneLinkEvent],
            ),
          )
          return phoneLink
        }
      : undefined,
})

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: PHONE_LINK_FAILURES,
    capability: 'phoneLink',
  })
}

export { PHONE_LINK_FAILURES }
