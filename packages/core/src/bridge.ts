import { emitDevtools, onDevtoolsCommand } from './devtools/hook'
import { BridgeNotFoundError, WearError, isWearErrorCode } from './errors'
import { EventEmitter } from './events'
import { getPlatform, type PlatformGlobals } from './platform'
import type { PluginListenerHandle, WearPlatform } from './types'

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/** Message posted to the host shell for every native call. */
export interface BridgeRequest {
  callbackId: string
  plugin: string
  method: string
  args: unknown
}

/** Transport-level view of a host shell. Both shells take JSON strings. */
export interface BridgeTransport {
  post(requestJson: string): void
}

interface PendingCall {
  resolve(value: unknown): void
  reject(reason: Error): void
  plugin: string
  method: string
  startedAt: number
  redact: boolean
}

/** Options of {@link NativeBridge.call}. */
export interface BridgeCallOptions {
  /** Rejects with a TIMEOUT WearError when the host has not answered by then. */
  timeoutMs?: number
  /**
   * Keeps the arguments and the result out of developer-tools events, which
   * show {@link REDACTED} in their place; the call, its duration and an error
   * message are still recorded. For calls that carry credentials.
   */
  redact?: boolean
}

/** What developer-tools events show in place of redacted arguments and results. */
export const REDACTED = '[redacted]'

// Marks a rejection of a shell that sent a message without a code (a shell
// older than bridge version 1); createBridgePlugin reads the reason from the
// message. A non-enumerable own property: ES5, as the watch engines run it.
const UNCODED = '__wearUncoded'

/** Whether a shell rejected with a message and no code; internal to the plugin helper. */
export function sentWithoutCode(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as Record<string, unknown>)[UNCODED] === true
  )
}

/**
 * The version of the bridge protocol this runtime speaks: the request and
 * event shapes and the `__wearNativeResponse` / `__wearNativeEvent` entry
 * points. A shell declares the version it speaks in
 * `globalThis.__wearBridgeVersion`.
 */
export const BRIDGE_VERSION = 1

/** What {@link getBridgeInfo} reports. */
export interface BridgeInfo {
  /** The protocol version of this runtime, {@link BRIDGE_VERSION}. */
  version: number
  /** The version the shell declared, or `undefined` when it declares none (unknown, accepted). */
  shellVersion: number | undefined
  /** False only when the shell declared a version older than {@link BRIDGE_VERSION}. */
  compatible: boolean
}

export interface BridgeGlobals extends PlatformGlobals {
  WearWatchosBridge?: { postMessage(message: string): void }
  WearAndroidBridge?: { postMessage(message: string): void }
  __wearNativeResponse?: (
    callbackId: string,
    dataJson?: string,
    errorMessage?: string,
    errorCode?: string,
  ) => void
  __wearNativeEvent?: (plugin: string, event: string, dataJson?: string) => void
  /** The bridge protocol version the shell speaks; see {@link BRIDGE_VERSION}. */
  __wearBridgeVersion?: unknown
}

/**
 * Promise-based RPC channel to a host shell.
 *
 * Requests carry a `callbackId`; the shell answers by invoking the global
 * `__wearNativeResponse(callbackId, dataJson, errorMessage, errorCode)` and
 * pushes spontaneous events through `__wearNativeEvent(plugin, event,
 * dataJson)`. A failure rejects with a {@link WearError} whose code is
 * `errorCode` when it is a known {@link WearErrorCode}, else `NATIVE_ERROR`.
 */
export class NativeBridge {
  private pending = new Map<string, PendingCall>()
  private events = new EventEmitter()
  private nextId = 0

  constructor(private transport: BridgeTransport) {}

  /**
   * Call a native plugin method. `timeoutMs` (opt-in) rejects with a
   * TIMEOUT WearError if the host never answers, so a broken native
   * handler cannot leak a pending promise forever. `redact` keeps the
   * arguments and the result out of developer-tools events.
   */
  call<R = unknown>(
    plugin: string,
    method: string,
    args: unknown = {},
    options: BridgeCallOptions = {},
  ): Promise<R> {
    const callbackId = `${plugin}.${method}.${++this.nextId}`
    return new Promise<R>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const settle = (fn: (value: never) => void) => (value: never) => {
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        this.pending.delete(callbackId)
        fn(value)
      }
      const startedAt =
        typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true ? Date.now() : 0
      const redact = options.redact === true
      this.pending.set(callbackId, {
        resolve: settle(resolve as (value: never) => void) as (value: unknown) => void,
        reject: settle(reject as (value: never) => void),
        plugin,
        method,
        startedAt,
        redact,
      })
      if (options.timeoutMs !== undefined) {
        timer = setTimeout(() => {
          if (this.pending.delete(callbackId)) {
            this.traceResponse(
              plugin,
              method,
              callbackId,
              startedAt,
              redact,
              undefined,
              'timed out',
            )
            reject(
              new WearError(
                `${plugin}.${method} timed out after ${options.timeoutMs}ms`,
                'TIMEOUT',
                {
                  plugin,
                  method,
                },
              ),
            )
          }
        }, options.timeoutMs)
      }
      try {
        if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
          emitDevtools({
            type: 'bridge',
            phase: 'request',
            plugin,
            method,
            callbackId,
            args: redact ? REDACTED : args,
          })
        }
        this.transport.post(JSON.stringify({ callbackId, plugin, method, args }))
      } catch (error) {
        this.traceResponse(plugin, method, callbackId, startedAt, redact, undefined, String(error))
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        this.pending.delete(callbackId)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  addListener(
    plugin: string,
    event: string,
    listener: (data: unknown) => void,
  ): PluginListenerHandle {
    return this.events.addListener(`${plugin}:${event}`, listener)
  }

  /**
   * Called (indirectly) by the host shell to settle a pending call. A failure
   * keeps `errorMessage` and takes `errorCode` when it is a known
   * {@link WearErrorCode}; any other code, and none, becomes `NATIVE_ERROR`.
   */
  handleResponse(
    callbackId: string,
    dataJson?: string,
    errorMessage?: string,
    errorCode?: string,
  ): void {
    const pending = this.pending.get(callbackId)
    if (!pending) {
      return
    }
    this.pending.delete(callbackId)
    const { plugin, method, redact } = pending
    if (errorMessage) {
      this.traceResponse(
        plugin,
        method,
        callbackId,
        pending.startedAt,
        redact,
        undefined,
        errorMessage,
      )
      const error = new WearError(
        errorMessage,
        isWearErrorCode(errorCode) ? errorCode : 'NATIVE_ERROR',
        { plugin, method },
      )
      if (errorCode === undefined || errorCode === '') {
        Object.defineProperty(error, UNCODED, { value: true })
      }
      pending.reject(error)
      return
    }
    try {
      const data = dataJson === undefined || dataJson === '' ? undefined : JSON.parse(dataJson)
      this.traceResponse(plugin, method, callbackId, pending.startedAt, redact, data)
      pending.resolve(data)
    } catch {
      this.traceResponse(
        plugin,
        method,
        callbackId,
        pending.startedAt,
        redact,
        undefined,
        'malformed',
      )
      pending.reject(
        new WearError(`Malformed response for ${callbackId}`, 'INVALID_RESPONSE', {
          plugin,
          method,
        }),
      )
    }
  }

  /** Called (indirectly) by the host shell to deliver a native event. */
  handleEvent(plugin: string, event: string, dataJson?: string): void {
    let data: unknown
    if (dataJson !== undefined && dataJson !== '') {
      try {
        data = JSON.parse(dataJson)
      } catch {
        return
      }
    }
    this.deliverEvent(plugin, event, data)
  }

  /** Deliver an already-parsed event to listeners; the path every native event takes. */
  deliverEvent(plugin: string, event: string, data?: unknown): void {
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      emitDevtools({ type: 'bridge', phase: 'event', plugin, event, data })
    }
    this.events.emit(`${plugin}:${event}`, data)
  }

  private traceResponse(
    plugin: string,
    method: string,
    callbackId: string,
    startedAt: number,
    redact: boolean,
    data?: unknown,
    error?: string,
  ): void {
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      emitDevtools({
        type: 'bridge',
        phase: 'response',
        plugin,
        method,
        callbackId,
        data: redact && data !== undefined ? REDACTED : data,
        error,
        durationMs: Date.now() - startedAt,
      })
    }
  }
}

let sharedBridge: NativeBridge | undefined
let stopDevtoolsCommands: (() => void) | undefined

/**
 * Create the bridge for the current platform and install the global
 * response/event entry points the host shell invokes.
 * Throws {@link BridgeNotFoundError} when no host bridge global exists.
 */
export function createNativeBridge(globals: BridgeGlobals, platform: WearPlatform): NativeBridge {
  const host =
    platform === 'watchos'
      ? globals.WearWatchosBridge
      : platform === 'wearos'
        ? globals.WearAndroidBridge
        : undefined
  if (!host) {
    throw new BridgeNotFoundError(platform)
  }

  const bridge = new NativeBridge({ post: message => host.postMessage(message) })
  globals.__wearNativeResponse = (callbackId, dataJson, errorMessage, errorCode) =>
    bridge.handleResponse(callbackId, dataJson, errorMessage, errorCode)
  globals.__wearNativeEvent = (plugin, event, dataJson) =>
    bridge.handleEvent(plugin, event, dataJson)
  return bridge
}

/**
 * The bridge protocol versions of this runtime and of the shell. A shell
 * that declares no version is reported as `undefined` and accepted.
 */
export function getBridgeInfo(): BridgeInfo {
  const declared = (globalThis as BridgeGlobals).__wearBridgeVersion
  const shellVersion =
    typeof declared === 'number' && isFinite(declared) && declared >= 0 ? declared : undefined
  return {
    version: BRIDGE_VERSION,
    shellVersion,
    compatible: shellVersion === undefined || shellVersion >= BRIDGE_VERSION,
  }
}

/**
 * The process-wide bridge for the current platform, created on first use
 * from the global scope. Plugins call through this so every package shares
 * one pending-call table. Throws {@link BridgeNotFoundError} when no host
 * bridge global exists (in development, for one).
 */
export function getBridge(): NativeBridge {
  if (!sharedBridge) {
    const created = createNativeBridge(globalThis as BridgeGlobals, getPlatform())
    sharedBridge = created
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      const info = getBridgeInfo()
      if (!info.compatible) {
        console.warn(
          `[wear] the shell speaks bridge protocol ${String(info.shellVersion)}, older than the ${info.version} this runtime needs: run wear sync to regenerate the shell`,
        )
      }
      stopDevtoolsCommands = onDevtoolsCommand('emitPluginEvent', command =>
        created.deliverEvent(command.plugin, command.event, command.data),
      )
    }
  }
  return sharedBridge
}

/** Reset the shared bridge (tests and shell restarts). */
export function resetBridge(): void {
  stopDevtoolsCommands?.()
  stopDevtoolsCommands = undefined
  sharedBridge = undefined
}
