import { takeAnswer } from './devtools/answers'
import { emitDevtools, onDevtoolsCommand } from './devtools/hook'
import { BridgeNotFoundError, WearError, isBridgeErrorCode } from './errors'
import { EventEmitter } from './events'
import { getPlatform, type PlatformGlobals } from './platform'
import { reportError } from './report'
import type { PluginListenerHandle, WearPlatform } from './types'
import { WEAR_VERSIONS } from './versions'

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

/**
 * Transport-level view of a host shell. A request is four strings: the
 * callback id, the plugin, the method and the arguments as JSON text, which
 * the shell hands to the plugin's handler as it received it.
 */
export interface BridgeTransport {
  post(callbackId: string, plugin: string, method: string, argsJson: string): void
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

/**
 * The version of the bridge protocol this runtime speaks
 * (`WEAR_VERSIONS.bridge`): the host funnel, `postMessage`, the
 * `__wearNativeResponse` / `__wearNativeEvent` entry points and those of
 * bootstrap.js. A shell declares the version it speaks as `version` on its
 * bridge object; the two must be equal.
 */
export const BRIDGE_VERSION: number = WEAR_VERSIONS.bridge

/** What {@link getBridgeInfo} reports. */
export interface BridgeInfo {
  /** The protocol version of this runtime, {@link BRIDGE_VERSION}. */
  version: number
  /**
   * The `version` of the current platform's bridge object, or `undefined`
   * when there is no bridge object or it declares no number.
   */
  shellVersion: number | undefined
}

/** The bridge object a shell installs before the app runs (`bootstrap.js`). */
export interface BridgeHost {
  /** The bridge protocol version the shell speaks; see {@link BRIDGE_VERSION}. */
  version?: unknown
  /** Sends a request: the callback id, the plugin, the method and the arguments as JSON text. */
  postMessage(callbackId: string, plugin: string, method: string, argsJson: string): void
  /**
   * Tells the shell that the script speaks another version of `protocol`
   * (`bridge`), so that it shows its mismatch screen. The shape of this
   * operation stays the same in every bridge version.
   */
  incompatible?(protocol: string, scriptVersion: string): void
}

/**
 * The entry point a shell answers a request through. A failure is an answer
 * whose `errorCode` is a string; a success has `errorCode` undefined and
 * `dataJson` as JSON text, or undefined for no result.
 */
export type NativeResponseHandler = (
  callbackId: string,
  dataJson?: string,
  errorCode?: string,
  errorMessage?: string,
) => void

export interface BridgeGlobals extends PlatformGlobals {
  WearWatchosBridge?: BridgeHost
  WearAndroidBridge?: BridgeHost
  __wearNativeResponse?: NativeResponseHandler
  __wearNativeEvent?: (plugin: string, event: string, dataJson?: string) => void
  /** Reports an error the shell's bootstrap caught, such as a timer callback's. */
  __wearReportError?: (error: unknown, context: string) => void
}

/**
 * Promise-based RPC channel to a host shell.
 *
 * Requests carry a `callbackId`; the shell answers by invoking the global
 * `__wearNativeResponse(callbackId, dataJson, errorCode, errorMessage)` and
 * pushes spontaneous events through `__wearNativeEvent(plugin, event,
 * dataJson)`. A failure rejects with a {@link WearError} with the code the
 * shell sent; a code outside `BRIDGE_ERROR_CODES` is `INVALID_RESPONSE`.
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
            this.traceResponse(plugin, method, callbackId, startedAt, redact, undefined, {
              error: 'timed out',
              code: 'TIMEOUT',
            })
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
            ...(redact ? { redacted: true } : {}),
          })
          // An answer the developer tools set replaces the shell's: the
          // request is not sent.
          const answer = takeAnswer(plugin, method)
          if (answer !== undefined) {
            const entry = this.pending.get(callbackId)
            if (answer.kind === 'reject') {
              this.traceResponse(plugin, method, callbackId, startedAt, redact, undefined, {
                error: answer.error.message,
                code: answer.error.code,
                simulated: true,
              })
              entry?.reject(answer.error)
            } else {
              // As a shell's answer arrives: JSON text, read once.
              const text = JSON.stringify(answer.denial.bridge(args))
              const data = text === undefined ? undefined : JSON.parse(text)
              this.traceResponse(plugin, method, callbackId, startedAt, redact, data, {
                simulated: true,
              })
              entry?.resolve(data)
            }
            return
          }
        }
        this.transport.post(callbackId, plugin, method, JSON.stringify(args))
      } catch (error) {
        this.traceResponse(plugin, method, callbackId, startedAt, redact, undefined, {
          error: String(error),
          code: error instanceof WearError ? error.code : undefined,
        })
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
   * Called (indirectly) by the host shell to settle a pending call. A string
   * `errorCode` makes the answer a failure: it rejects with a
   * {@link WearError} of that code and `errorMessage`, or with
   * `INVALID_RESPONSE` when the code is not one of `BRIDGE_ERROR_CODES`.
   * Otherwise `dataJson` is parsed once.
   */
  handleResponse(
    callbackId: string,
    dataJson?: string,
    errorCode?: string,
    errorMessage?: string,
  ): void {
    const pending = this.pending.get(callbackId)
    if (!pending) {
      return
    }
    this.pending.delete(callbackId)
    const { plugin, method, redact } = pending
    if (typeof errorCode === 'string') {
      const known = isBridgeErrorCode(errorCode)
      const message = known
        ? typeof errorMessage === 'string'
          ? errorMessage
          : ''
        : `Malformed response for ${callbackId}: unknown code ${errorCode}`
      const code = known ? errorCode : 'INVALID_RESPONSE'
      this.traceResponse(plugin, method, callbackId, pending.startedAt, redact, undefined, {
        error: message,
        code,
      })
      pending.reject(new WearError(message, code, { plugin, method }))
      return
    }
    try {
      const data = dataJson === undefined || dataJson === '' ? undefined : JSON.parse(dataJson)
      this.traceResponse(plugin, method, callbackId, pending.startedAt, redact, data)
      pending.resolve(data)
    } catch {
      this.traceResponse(plugin, method, callbackId, pending.startedAt, redact, undefined, {
        error: 'malformed',
        code: 'INVALID_RESPONSE',
      })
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
    failure?: { error?: string; code?: string; simulated?: boolean },
  ): void {
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      emitDevtools({
        type: 'bridge',
        phase: 'response',
        plugin,
        method,
        callbackId,
        data: redact && data !== undefined ? REDACTED : data,
        error: failure?.error,
        code: failure?.code,
        simulated: failure?.simulated,
        ...(redact ? { redacted: true } : {}),
        durationMs: Date.now() - startedAt,
      })
    }
  }
}

let sharedBridge: NativeBridge | undefined
let stopDevtoolsCommands: (() => void) | undefined

/** The bridge object of `platform` in `globals`, if any. */
const hostOf = (globals: BridgeGlobals, platform: WearPlatform): BridgeHost | undefined =>
  platform === 'watchos'
    ? globals.WearWatchosBridge
    : platform === 'wearos'
      ? globals.WearAndroidBridge
      : undefined

/**
 * Create the bridge for the current platform and install the global
 * response/event entry points the host shell invokes. Throws
 * {@link BridgeNotFoundError} when no host bridge global exists, and a
 * {@link WearError} with code `INCOMPATIBLE_SHELL` when the bridge object
 * declares another protocol version than {@link BRIDGE_VERSION}; the shell
 * is told first, through `incompatible`, so that it shows its mismatch
 * screen.
 */
export function createNativeBridge(globals: BridgeGlobals, platform: WearPlatform): NativeBridge {
  const host = hostOf(globals, platform)
  if (!host) {
    throw new BridgeNotFoundError(platform)
  }
  if (host.version !== BRIDGE_VERSION) {
    if (typeof host.incompatible === 'function') {
      host.incompatible('bridge', String(BRIDGE_VERSION))
    }
    throw new WearError(
      `The app script speaks bridge protocol ${BRIDGE_VERSION} and the native shell speaks ${String(host.version)}. ` +
        'They were built by different wear.js versions: install one version of every @wearjs package, run "wear sync" and build the app again.',
      'INCOMPATIBLE_SHELL',
    )
  }

  const bridge = new NativeBridge({
    post: (callbackId, plugin, method, argsJson) =>
      host.postMessage(callbackId, plugin, method, argsJson),
  })
  globals.__wearNativeResponse = (callbackId, dataJson, errorCode, errorMessage) =>
    bridge.handleResponse(callbackId, dataJson, errorCode, errorMessage)
  globals.__wearNativeEvent = (plugin, event, dataJson) =>
    bridge.handleEvent(plugin, event, dataJson)
  globals.__wearReportError = (error, context) => reportError(error, context)
  return bridge
}

/**
 * The bridge protocol versions of this runtime and of the shell: the
 * `version` of the current platform's bridge object, or `undefined` when
 * there is none.
 */
export function getBridgeInfo(): BridgeInfo {
  const declared = hostOf(globalThis as BridgeGlobals, getPlatform())?.version
  return {
    version: BRIDGE_VERSION,
    shellVersion: typeof declared === 'number' && isFinite(declared) ? declared : undefined,
  }
}

/**
 * The process-wide bridge for the current platform, created on first use
 * from the global scope. Plugins call through this so every package shares
 * one pending-call table. Throws {@link BridgeNotFoundError} when no host
 * bridge global exists (in development, for one), and a `WearError` with
 * code `INCOMPATIBLE_SHELL` when the shell speaks another bridge protocol
 * version.
 */
export function getBridge(): NativeBridge {
  if (!sharedBridge) {
    const created = createNativeBridge(globalThis as BridgeGlobals, getPlatform())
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
