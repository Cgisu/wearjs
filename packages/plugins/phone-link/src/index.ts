import {
  EventEmitter,
  getBridge,
  getPlatform,
  onDevPluginEvent,
  registerPlugin,
  reportError,
  type PluginListenerHandle,
} from '@wearjs/core'

/**
 * A message is a JSON-serializable map exchanged with the paired phone.
 * The same shape crosses the wire on both platforms; keep values to JSON
 * primitives so WatchConnectivity and the Data Layer can both carry them.
 */
export type PhoneMessage = Record<string, unknown>

export interface ReachabilityState {
  /** True when the paired phone can receive an interactive `send` right now. */
  reachable: boolean
}

/**
 * Events pushed from native:
 * - `message`: an interactive message arrived from the phone
 * - `context`: the phone published new application context
 * - `reachabilityChange`: reachability flipped (data is {@link ReachabilityState})
 */
export type PhoneLinkEvent = 'message' | 'context' | 'reachabilityChange'

/** The largest message or context, in bytes of its UTF-8 JSON, that either transport carries. */
export const MAX_PAYLOAD_BYTES = 65536

/** The rejection of `send` while no phone can receive it, the same on every platform. */
export const UNREACHABLE_MESSAGE = 'PhoneLink.send failed: the phone is not reachable'

/** Bytes of the UTF-8 encoding of a string; engines on the watch have no TextEncoder. */
const utf8Length = (text: string): number => {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      // A surrogate pair is one code point of four bytes.
      bytes += 4
      i++
    } else bytes += 3
  }
  return bytes
}

/**
 * Rejects what the transports cannot carry: anything but a JSON object, and
 * an object whose JSON is larger than {@link MAX_PAYLOAD_BYTES}.
 */
export const checkPayload = (
  method: 'send' | 'transfer' | 'updateContext',
  value: unknown,
): void => {
  const what = method === 'updateContext' ? 'context' : 'message'
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`PhoneLink.${method} needs a ${what} that is a JSON object`)
  }
  const json = JSON.stringify(value)
  const size = utf8Length(json)
  if (size > MAX_PAYLOAD_BYTES) {
    throw new Error(
      `PhoneLink.${method} failed: the ${what} is ${size} bytes as JSON; the limit is ${MAX_PAYLOAD_BYTES}`,
    )
  }
}

/**
 * One phone-connectivity API for every watch. Two native transports sit
 * behind it — WatchConnectivity (WCSession) on watchOS and the Wear OS Data
 * Layer (MessageClient / DataClient / NodeClient) — normalized to the same
 * JSON message shape here so app code never branches per platform.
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
  addListener(
    event: PhoneLinkEvent,
    listener: (data: PhoneMessage & ReachabilityState) => void,
  ): Promise<PluginListenerHandle>
}

/** A queued message as the shell keeps it until the app acknowledges it. */
interface QueuedMessage {
  id: string
  message: PhoneMessage
}

type MessageListener = (data: PhoneMessage & ReachabilityState) => void

/**
 * Watch implementation: bridge calls and events handled by the shell natively.
 *
 * Queued messages from the phone wait in the shell's inbox. They are pulled
 * with `takeQueued` once a `message` listener exists and whenever the shell
 * signals `queued`, handed to the listeners in order, and only then removed
 * with `ackQueued`, so a crash in between delivers them again.
 */
class BridgePhoneLink implements PhoneLinkPlugin {
  private messageListeners = new Set<MessageListener>()
  private watchingQueue: PluginListenerHandle | undefined
  private pulling = false
  private pullAgain = false

  async send(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('send', options?.message)
    await getBridge(getPlatform()).call('PhoneLink', 'send', options)
  }

  async updateContext(options: { context: PhoneMessage }): Promise<void> {
    checkPayload('updateContext', options?.context)
    await getBridge(getPlatform()).call('PhoneLink', 'updateContext', options)
  }

  async transfer(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('transfer', options?.message)
    await getBridge(getPlatform()).call('PhoneLink', 'transfer', options)
  }

  isReachable(): Promise<ReachabilityState> {
    return getBridge(getPlatform()).call<ReachabilityState>('PhoneLink', 'isReachable')
  }

  async addListener(
    event: PhoneLinkEvent,
    listener: MessageListener,
  ): Promise<PluginListenerHandle> {
    const handle = await getBridge(getPlatform()).addListener('PhoneLink', event, data =>
      listener((data ?? {}) as PhoneMessage & ReachabilityState),
    )
    if (event !== 'message') return handle
    this.messageListeners.add(listener)
    if (!this.watchingQueue) {
      this.watchingQueue = getBridge(getPlatform()).addListener('PhoneLink', 'queued', () =>
        this.pullQueuedReported(),
      )
    }
    this.pullQueuedReported()
    return {
      remove: async () => {
        this.messageListeners.delete(listener)
        await handle.remove()
      },
    }
  }

  /** {@link pullQueued} started from an event or a new listener: nothing awaits it, so a failure is reported. */
  private pullQueuedReported(): void {
    this.pullQueued().catch((error: unknown) => reportError(error, 'PhoneLink queued messages'))
  }

  /** Hands the shell's queued messages to the listeners, then acknowledges them. */
  private async pullQueued(): Promise<void> {
    if (this.messageListeners.size === 0) return
    if (this.pulling) {
      this.pullAgain = true
      return
    }
    this.pulling = true
    try {
      do {
        this.pullAgain = false
        const bridge = getBridge(getPlatform())
        const { messages } = await bridge.call<{ messages: QueuedMessage[] }>(
          'PhoneLink',
          'takeQueued',
        )
        if (!messages || messages.length === 0) continue
        for (const { message } of messages) {
          for (const listener of [...this.messageListeners]) {
            try {
              listener(message as PhoneMessage & ReachabilityState)
            } catch (error) {
              reportError(error, 'PhoneLink message listener')
            }
          }
        }
        await bridge.call('PhoneLink', 'ackQueued', { ids: messages.map(entry => entry.id) })
      } while (this.pullAgain)
    } finally {
      this.pulling = false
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
    if (!this.reachable) throw new Error(UNREACHABLE_MESSAGE)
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

  async addListener(
    event: PhoneLinkEvent,
    listener: MessageListener,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(event, listener as (data: unknown) => void)
  }

  /** Simulate a phone event in dev/tests. */
  emit(event: PhoneLinkEvent, data: PhoneMessage | ReachabilityState = {}): void {
    this.events.emit(event, data)
  }
}

export { BridgePhoneLink }

/** The `PhoneLink` plugin: {@link BridgePhoneLink} on watchOS and Wear OS, {@link DevPhoneLink} in development. */
export const PhoneLink = registerPlugin<PhoneLinkPlugin>('PhoneLink', {
  watchos: () => new BridgePhoneLink(),
  wearos: () => new BridgePhoneLink(),
  dev: () => {
    const phoneLink = new DevPhoneLink()
    // Events the developer tools send reach the fallback as native events reach a watch.
    onDevPluginEvent('PhoneLink', (event, data) =>
      phoneLink.emit(event as PhoneLinkEvent, data as PhoneMessage | undefined),
    )
    return phoneLink
  },
})
