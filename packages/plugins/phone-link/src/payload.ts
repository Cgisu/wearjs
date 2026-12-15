import { invalidArgument, utf8Length } from '@wearjs/core'

// The payload shapes and the payload check that the watch API (index.ts) and
// the phone API (phone.ts) share. Nothing here registers a plugin.

/**
 * A message is a JSON-serializable map exchanged with the paired phone.
 * The same shape crosses the wire on each platform; keep values to JSON
 * primitives so WatchConnectivity and the Data Layer can carry them.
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
