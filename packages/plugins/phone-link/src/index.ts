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

/**
 * One phone-connectivity API for every watch. Two native transports sit
 * behind it — WatchConnectivity (WCSession) on watchOS and the Wear OS Data
 * Layer (MessageClient / DataClient / NodeClient) — normalized to the same
 * JSON message shape here so app code never branches per platform.
 */
export interface PhoneLinkPlugin {
  /**
   * Send an interactive message to the paired phone. Resolves once the host
   * hands it to the transport; rejects when no phone is reachable. Use for
   * live request/response while both apps are foregrounded.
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
    await getBridge(getPlatform()).call('PhoneLink', 'send', options)
  }

  async updateContext(options: { context: PhoneMessage }): Promise<void> {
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
 * phone in dev) and is settable.
 */
export class DevPhoneLink implements PhoneLinkPlugin {
  sent: PhoneMessage[] = []
  context: PhoneMessage | undefined
  reachable = false
  private events = new EventEmitter()

  async send(options: { message: PhoneMessage }): Promise<void> {
    this.sent.push(options.message)
  }

  async updateContext(options: { context: PhoneMessage }): Promise<void> {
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
