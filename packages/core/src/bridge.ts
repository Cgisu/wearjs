import { emitDevtools, onDevtoolsCommand } from './devtools/hook'
import { BridgeNotFoundError, WearError } from './errors'
import { EventEmitter } from './events'
import type { PlatformGlobals } from './platform'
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

export interface BridgeGlobals extends PlatformGlobals {
  WearWatchosBridge?: { postMessage(message: string): void }
  WearAndroidBridge?: { postMessage(message: string): void }
  __wearNativeResponse?: (callbackId: string, dataJson?: string, errorMessage?: string) => void
  __wearNativeEvent?: (plugin: string, event: string, dataJson?: string) => void
}

/**
 * Promise-based RPC channel to a host shell.
 *
 * Requests carry a `callbackId`; the shell answers by invoking the global
 * `__wearNativeResponse(callbackId, dataJson, errorMessage)` and pushes
 * spontaneous events through `__wearNativeEvent(plugin, event, dataJson)`.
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

  /** Called (indirectly) by the host shell to settle a pending call. */
  handleResponse(callbackId: string, dataJson?: string, errorMessage?: string): void {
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
      pending.reject(new WearError(errorMessage, 'INVALID_RESPONSE'))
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
      pending.reject(new WearError(`Malformed response for ${callbackId}`, 'INVALID_RESPONSE'))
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
  globals.__wearNativeResponse = (callbackId, dataJson, errorMessage) =>
    bridge.handleResponse(callbackId, dataJson, errorMessage)
  globals.__wearNativeEvent = (plugin, event, dataJson) =>
    bridge.handleEvent(plugin, event, dataJson)
  return bridge
}

/**
 * The process-wide bridge, created on first use from the global scope.
 * Plugins call through this so every package shares one pending-call table.
 */
export function getBridge(platform: WearPlatform): NativeBridge {
  if (!sharedBridge) {
    const created = createNativeBridge(globalThis as BridgeGlobals, platform)
    sharedBridge = created
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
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
