/**
 * Fake host shells for specs: a bridge object of the current protocol
 * version that records each request, and the answers a shell sends. The
 * next protocol change edits this file, not every spec.
 */
import {
  BRIDGE_VERSION,
  setPlatform,
  type BridgeGlobals,
  type BridgeHost,
  type BridgeErrorCode,
} from '@wearjs/core'

/** A request as the shell receives it, with its arguments parsed for assertions. */
export interface HostRequest {
  callbackId: string
  plugin: string
  method: string
  /** The arguments as the script sent them: JSON text. */
  argsJson: string
  /** `argsJson` parsed. */
  args: unknown
}

const globals = (): BridgeGlobals => globalThis as BridgeGlobals

/**
 * A bridge object that speaks {@link BRIDGE_VERSION} (or `version`) and hands
 * each request to `onRequest`.
 */
export function fakeHost(
  onRequest: (request: HostRequest) => void,
  version: unknown = BRIDGE_VERSION,
): BridgeHost & { incompatibleCalls: [string, string][] } {
  const incompatibleCalls: [string, string][] = []
  return {
    version,
    postMessage(callbackId: string, plugin: string, method: string, argsJson: string) {
      onRequest({ callbackId, plugin, method, argsJson, args: JSON.parse(argsJson) })
    },
    incompatible(protocol: string, scriptVersion: string) {
      incompatibleCalls.push([protocol, scriptVersion])
    },
    incompatibleCalls,
  }
}

/**
 * Installs a fake host as the bridge object of `platform`, sets the
 * platform, and returns the list the requests are recorded in. `onRequest`,
 * when given, runs for each request after it is recorded.
 */
export function installFakeHost(
  platform: 'watchos' | 'wearos',
  onRequest?: (request: HostRequest) => void,
): HostRequest[] {
  const requests: HostRequest[] = []
  const host = fakeHost(request => {
    requests.push(request)
    onRequest?.(request)
  })
  if (platform === 'watchos') globals().WearWatchosBridge = host
  else globals().WearAndroidBridge = host
  setPlatform(platform)
  return requests
}

/** Removes the bridge objects and the entry points a bridge installed. */
export function removeFakeHosts(): void {
  delete globals().WearWatchosBridge
  delete globals().WearAndroidBridge
  delete globals().__wearNativeResponse
  delete globals().__wearNativeEvent
}

const respond = (): NonNullable<BridgeGlobals['__wearNativeResponse']> => {
  const handler = globals().__wearNativeResponse
  if (!handler) throw new Error('no bridge has installed __wearNativeResponse')
  return handler
}

/**
 * Answers a request with success, as a shell does: `result` as JSON text, or
 * no data argument for no result.
 */
export function answer(callbackId: string, result?: unknown): void {
  if (result === undefined) respond()(callbackId)
  else respond()(callbackId, JSON.stringify(result))
}

/** Answers a request with success and `dataJson` as the shell sent it. */
export function answerJson(callbackId: string, dataJson: string | undefined): void {
  respond()(callbackId, dataJson)
}

/** Answers a request with a failure, as a shell does: no data, the code, the message. */
export function fail(callbackId: string, code: BridgeErrorCode | string, message: string): void {
  respond()(callbackId, undefined, code, message)
}

/** Sends a native event, as a shell does. */
export function emit(plugin: string, event: string, data?: unknown): void {
  const handler = globals().__wearNativeEvent
  if (!handler) throw new Error('no bridge has installed __wearNativeEvent')
  handler(plugin, event, data === undefined ? undefined : JSON.stringify(data))
}
