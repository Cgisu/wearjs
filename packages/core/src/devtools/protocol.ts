/**
 * The developer-tools protocol: one JSON-safe message stream from a running
 * app to its tools (events) and one back (commands). Every transport (web
 * inspector, browser extension, editor extension) speaks exactly this.
 * Receivers must tolerate `type` values they do not know.
 */

import { WEAR_VERSIONS } from '../versions'

/** The version of this protocol (`WEAR_VERSIONS.devtools`); tools and app must agree. */
export const DEVTOOLS_PROTOCOL_VERSION: number = WEAR_VERSIONS.devtools

interface EventBase {
  /** Milliseconds from `Date.now()` when the event was emitted. */
  at: number
}

export interface HelloEvent extends EventBase {
  type: 'hello'
  appId?: string
  platform: string
  protocolVersion: number
  schemaVersion: number
  /**
   * The content id of the script the app runs, when a development bundle
   * declares one (`wear dev` and `wear sync --dev` do). Tools use it to find
   * the source map that belongs to exactly that script.
   */
  bundleId?: string
  /**
   * The capabilities of `wear.config.json` the build was made with, defaults
   * applied (`{ "health": false, ... }`), when the CLI declares them (`wear
   * dev` and `wear sync --dev` do). Tools mark the plugins a watch build has
   * no native handler for.
   */
  capabilities?: Record<string, boolean>
}

export interface RenderEvent extends EventBase {
  type: 'render'
  screenId: string
  renderId: number
  /** Navigation depth of the rendered screen (0 at the root). */
  depth: number
  /** The render payload exactly as sent to the native renderer. */
  payload: unknown
  /** Time spent building the payload. */
  durationMs: number
  /** Size of the payload as JSON. */
  bytes: number
}

export type ActionOutcome =
  'handled' | 'dropped-stale' | 'dropped-screen' | 'unknown-handler' | 'back' | 'error'

export interface ActionEvent extends EventBase {
  type: 'action'
  handlerId: string
  value?: unknown
  renderId?: number
  outcome: ActionOutcome
}

export interface NavigationStackEntry {
  screenId: string
  params: unknown
}

export type NavigationReason = 'push' | 'back' | 'redirect' | 'blocked' | 'snapshot'

export interface NavigationEvent extends EventBase {
  type: 'navigation'
  stack: NavigationStackEntry[]
  reason: NavigationReason
}

export interface StateEvent extends EventBase {
  type: 'state'
  scope: 'app' | 'store'
  /** Store name, for `scope: 'store'`. */
  store?: string
  state: unknown
  changedKeys: string[]
}

export interface BridgeEvent extends EventBase {
  type: 'bridge'
  phase: 'request' | 'response' | 'event'
  plugin: string
  method?: string
  event?: string
  callbackId?: string
  args?: unknown
  data?: unknown
  error?: string
  durationMs?: number
}

export interface LogEvent extends EventBase {
  type: 'log'
  level: 'debug' | 'info' | 'warn' | 'error'
  message: string
}

export interface ErrorEvent extends EventBase {
  type: 'error'
  context: string
  name: string
  message: string
  stack?: string
  /** As on `hello`: the script the error was raised in. */
  bundleId?: string
}

export type DevtoolsEvent =
  | HelloEvent
  | RenderEvent
  | ActionEvent
  | NavigationEvent
  | StateEvent
  | BridgeEvent
  | LogEvent
  | ErrorEvent

export interface DispatchActionCommand {
  type: 'dispatchAction'
  handlerId: string
  value?: unknown
  renderId?: number
}
export interface SetStateCommand {
  type: 'setState'
  partial: Record<string, unknown>
}
export interface PatchStoreCommand {
  type: 'patchStore'
  store: string
  partial: Record<string, unknown>
}
export interface NavigateCommand {
  type: 'navigate'
  screenId: string
  params?: Record<string, unknown>
}
export interface BackCommand {
  type: 'back'
}
export interface EmitPluginEventCommand {
  type: 'emitPluginEvent'
  plugin: string
  event: string
  data?: unknown
}
export interface SetThemeCommand {
  type: 'setTheme'
  theme: Record<string, unknown>
}
/** The app answers with `hello`, `navigation`, a `state` per scope, and the last `render`. */
export interface RequestSnapshotCommand {
  type: 'requestSnapshot'
}

export type DevtoolsCommand =
  | DispatchActionCommand
  | SetStateCommand
  | PatchStoreCommand
  | NavigateCommand
  | BackCommand
  | EmitPluginEventCommand
  | SetThemeCommand
  | RequestSnapshotCommand

export type DevtoolsCommandType = DevtoolsCommand['type']

/** The object transports find on `globalThis.__WEAR_DEVTOOLS__` in dev builds. */
export interface DevtoolsGlobalHook {
  version: number
  subscribe(listener: (event: DevtoolsEvent) => void): () => void
  /** The most recent events (bounded), oldest first. */
  buffered(): DevtoolsEvent[]
  send(command: DevtoolsCommand): void
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** True for any object with a string `type` and a numeric `at`; unknown types pass. */
export function isDevtoolsEvent(value: unknown): value is DevtoolsEvent {
  return isRecord(value) && typeof value.type === 'string' && typeof value.at === 'number'
}

/** True for any object with a string `type`; unknown types pass. */
export function isDevtoolsCommand(value: unknown): value is DevtoolsCommand {
  return isRecord(value) && typeof value.type === 'string'
}
