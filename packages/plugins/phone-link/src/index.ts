import {
  EventEmitter,
  getBridge,
  getPlatform,
  registerPlugin,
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
export const checkPayload = (method: 'send' | 'updateContext', value: unknown): void => {
  const what = method === 'send' ? 'message' : 'context'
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
  /** Whether the paired phone can receive an interactive `send` right now. */
  isReachable(): Promise<ReachabilityState>
  /** Subscribe to a phone event; await the handle and call `remove()` to stop. */
  addListener(
    event: PhoneLinkEvent,
    listener: (data: PhoneMessage & ReachabilityState) => void,
  ): Promise<PluginListenerHandle>
}

/** Watch implementation: bridge calls and events handled by the shell natively. */
class BridgePhoneLink implements PhoneLinkPlugin {
  async send(options: { message: PhoneMessage }): Promise<void> {
    checkPayload('send', options?.message)
    await getBridge(getPlatform()).call('PhoneLink', 'send', options)
  }

  async updateContext(options: { context: PhoneMessage }): Promise<void> {
    checkPayload('updateContext', options?.context)
    await getBridge(getPlatform()).call('PhoneLink', 'updateContext', options)
  }

  isReachable(): Promise<ReachabilityState> {
    return getBridge(getPlatform()).call<ReachabilityState>('PhoneLink', 'isReachable')
  }

  async addListener(
    event: PhoneLinkEvent,
    listener: (data: PhoneMessage & ReachabilityState) => void,
  ): Promise<PluginListenerHandle> {
    return getBridge(getPlatform()).addListener('PhoneLink', event, data =>
      listener((data ?? {}) as PhoneMessage & ReachabilityState),
    )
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

  async isReachable(): Promise<ReachabilityState> {
    return { reachable: this.reachable }
  }

  async addListener(
    event: PhoneLinkEvent,
    listener: (data: PhoneMessage & ReachabilityState) => void,
  ): Promise<PluginListenerHandle> {
    return this.events.addListener(event, listener as (data: unknown) => void)
  }

  /** Simulate a phone event in dev/tests. */
  emit(event: PhoneLinkEvent, data: PhoneMessage | ReachabilityState = {}): void {
    this.events.emit(event, data)
  }
}

export { BridgePhoneLink }

export const PhoneLink = registerPlugin<PhoneLinkPlugin>('PhoneLink', {
  watchos: () => new BridgePhoneLink(),
  wearos: () => new BridgePhoneLink(),
  dev: () => new DevPhoneLink(),
})
