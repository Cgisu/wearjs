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
  /**
   * `Date.now()` when the handler started, for an action that reached one.
   * The event is emitted when the handler returns, so what the handler did
   * is reported before it; this is what puts the action first.
   */
  startedAt?: number
}

export interface NavigationStackEntry {
  screenId: string
  params: unknown
}

export type NavigationReason = 'push' | 'back' | 'redirect' | 'blocked' | 'snapshot'

/**
 * What became of an open request: its screen was pushed (`opened`), it
 * replaced the top screen of the same route (`replaced`), the top screen
 * was already its screen with equal params (`unchanged`), the app's
 * `onOpen` ignored it or it named no place (`ignored`), a guard refused it
 * (`refused`), or it failed the checks (`dropped`).
 */
export type OpenOutcome = 'opened' | 'replaced' | 'unchanged' | 'ignored' | 'refused' | 'dropped'

/** The open request a navigation event reports. */
export interface NavigationOpen {
  /** Where the request came from: `notification`, `surface`, `url`, `devtools`, `test`, `script` and others. */
  source: string
  /** The route the request named, if any. */
  route?: string
  outcome: OpenOutcome
}

export interface NavigationEvent extends EventBase {
  type: 'navigation'
  stack: NavigationStackEntry[]
  /**
   * For an open request: `push` when it opened or replaced a screen,
   * `redirect` when a guard redirected it, `blocked` when a guard refused
   * it, and `snapshot` (the stack as it is) when it changed no stack.
   */
  reason: NavigationReason
  /** Present when an open request caused the event. */
  open?: NavigationOpen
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
  /**
   * On a failed response: the code the call rejected with (`error.code`),
   * one of `BRIDGE_ERROR_CODES` or `INVALID_RESPONSE`. Absent when the
   * failure has no code (the request could not be sent).
   */
  code?: string
  /**
   * On a response: `true` when the developer tools answered the call
   * (`setPluginAnswer`), so it never reached the shell or the development
   * fallback.
   */
  simulated?: boolean
  /**
   * On a request and its response in the browser preview: `true` when the
   * plugin's development fallback answers the call. The preview traces the
   * calls of the plugin's API, which can differ from the bridge calls a watch
   * makes for them.
   */
  fallback?: boolean
  /**
   * On a request and its response: `true` when the call was made with the
   * bridge's `redact` option (or a method a plugin lists in `redact`), so
   * its arguments and its result show as `[redacted]`.
   */
  redacted?: boolean
  durationMs?: number
}

/** Where a failure of a plugin is raised; see `FailureSite` of `@wearjs/core`. */
export type FailureSiteName = 'watchos' | 'wearos' | 'dev' | 'js'

/** One entry of a plugin's failure table, as the app reports it. */
export interface FailureTableEntry {
  /** The entry's id in the table (`noHeartRateSensor`). */
  id: string
  code: string
  /** The message with its `{name}` placeholders. */
  message: string
  sites: FailureSiteName[]
}

/** What a plugin told the tools about itself (`describePlugin`). */
export interface DescribedPlugin {
  plugin: string
  /** The plugin's failure table. */
  failures: FailureTableEntry[]
  /** The capability of `wear.config.json` that turns the plugin on, for a plugin the CLI knows. */
  capability?: string
  /** The permission requests that can be answered with every permission denied, and on which platforms. */
  denials: { method: string; platforms: ('watchos' | 'wearos')[] }[]
}

/** The plugins the app described and registered, in answer to `requestFailures`. */
export interface FailureTablesEvent extends EventBase {
  type: 'failureTables'
  tables: DescribedPlugin[]
  /**
   * The failures the shell raises for a call of any plugin (`disabled`,
   * `notImplemented` of `BRIDGE_FAILURES`), with the shell's messages.
   */
  shell: FailureTableEntry[]
  /** The plugins the app registered, with or without a description. */
  plugins: string[]
  /** The platform the app runs on: `watchos`, `wearos` or `dev` (the browser preview). */
  platform: string
}

/** What the tools answer a plugin call with; see {@link SetPluginAnswerCommand}. */
export type PluginAnswer =
  | {
      kind: 'failure'
      /** The id of an entry of the plugin's failure table. */
      failure: string
      /** Values for the placeholders of the entry's message; `method` is filled in. */
      params?: Record<string, string | number>
    }
  | {
      kind: 'shellFailure'
      /** `disabled` (`DISABLED`) or `notImplemented` (`NOT_IMPLEMENTED`) of `BRIDGE_FAILURES`. */
      failure: 'disabled' | 'notImplemented'
      /**
       * `platform` (`watchos` or `wearos`) for `notImplemented` in the browser
       * preview; the plugin, the method and the setting are filled in.
       */
      params?: Record<string, string | number>
    }
  /** The call resolves as a permission request the user denies, every permission it asks for. */
  | { kind: 'permissionsDenied' }

/** An answer the app holds for a plugin method. */
export interface PluginAnswerRule {
  plugin: string
  method: string
  answer: PluginAnswer
  /** `true`: every call until cleared; `false`: the next call only. */
  repeat: boolean
  /** The code and the message the call rejects with; absent for permissions denied, which resolves. */
  code?: string
  message?: string
}

/**
 * The answers the app holds, after every change: a `setPluginAnswer` or a
 * `clearPluginAnswers`, a refused command, and an answer of the next call
 * only that a call has used. Also sent in answer to `requestFailures`.
 */
export interface PluginAnswersEvent extends EventBase {
  type: 'pluginAnswers'
  answers: PluginAnswerRule[]
  /** Why the command this event follows was refused; absent when it was applied. */
  refused?: string
  /** The answer a call has just used, when that is what changed; `code` when it rejected the call. */
  used?: { plugin: string; method: string; code?: string }
}

/**
 * A `fetch` call of the app, traced around the global `fetch` in a
 * development build: a `request` when the call is made, then one `response`
 * when it settles, with the status or the failure. A refusal of the network
 * policy is a failure whose message starts with `blocked by network policy: `.
 * Response bodies are not carried, only their size.
 */
export interface RequestEvent extends EventBase {
  type: 'request'
  phase: 'request' | 'response'
  /** Pairs a response with its request; counts from 1 in each script. */
  id: number
  method: string
  /** The URL as the app passed it. */
  url: string
  /**
   * On a request: the headers the app set, as text. The values of
   * `Authorization`, `Cookie` and `Proxy-Authorization` are `[redacted]`.
   */
  headers?: Record<string, string>
  /**
   * On a request: a text body, at most its first 2000 characters, or the kind
   * of another body in brackets (`[Blob]`). A watch sends a text body only.
   */
  body?: string
  /** On a request with a text body: its size in UTF-8 bytes. */
  requestBytes?: number
  /** On a response: the HTTP status. Absent on a failure. */
  status?: number
  /** On a response: the size of its body in bytes. */
  responseBytes?: number
  /** On a response: the time from the call to the answer, in milliseconds. */
  durationMs?: number
  /** On a failure: the message the call rejected with, as the app sees it. */
  error?: string
  /**
   * On a failure: its kind, read from the message: one of
   * `FETCH_FAILURE_CODES` of `@wearjs/core/devtools`.
   */
  code?: string
  /** On a refusal of the network policy: the reason (`host api.example.org is not in network.allow`). */
  refused?: string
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

/**
 * A part of the result of a scenario that `wear test --target` ran inside the
 * app (`testing/harness.js` of the CLI). The result is JSON text, posted in
 * parts that fit a request body; the parts of one run share `run`.
 */
export interface TestEvent extends EventBase {
  type: 'test'
  /** The id of the run, made by the CLI for each scenario. */
  run: string
  /** The position of this part, from 0. */
  part: number
  /** How many parts the result has. */
  of: number
  /** This part of the result's JSON text. */
  text: string
}

/**
 * A record of a recording that `wear dev --record` makes of a development
 * script (`testing/recorder.js` of the CLI): the header (`seq` 0) or the
 * record of one entry of the script, as JSON text. `seq` counts the records
 * of one script start; a long record is posted in parts (`part`, `of`) that
 * share its `seq`. The dev server writes them to the recording's folder and
 * keeps them out of the session's events.
 */
export interface RecordEvent extends EventBase {
  type: 'record'
  /** The position of the record in the recording, from 0 (the header). */
  seq: number
  /** The position of this part, from 0, when the record is posted in parts. */
  part?: number
  /** How many parts the record has, when it is posted in parts. */
  of?: number
  /** The record's JSON text, or this part of it. */
  text: string
}

export type DevtoolsEvent =
  | HelloEvent
  | RenderEvent
  | ActionEvent
  | NavigationEvent
  | StateEvent
  | BridgeEvent
  | RequestEvent
  | LogEvent
  | ErrorEvent
  | FailureTablesEvent
  | PluginAnswersEvent
  | TestEvent
  | RecordEvent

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
  /**
   * Open the screen as an open request instead of a push: the screen must
   * declare `open`, the app's `onOpen` runs, and a top screen of the same
   * route is kept or replaced. The `navigation` event that follows carries
   * the outcome.
   */
  open?: { source?: 'devtools'; detail?: Record<string, unknown> }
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
/**
 * Answer the calls of one plugin method, instead of the shell on a watch or
 * the development fallback in the browser preview: the next call, or every
 * call until `clearPluginAnswers`. The answer is an entry of the plugin's
 * failure table, a failure of the shell (`DISABLED`, `NOT_IMPLEMENTED`), or
 * every permission denied for a permission request the plugin describes. The
 * app answers with `pluginAnswers`, which carries `refused` when it did not
 * apply the command: a plugin it does not know, a failure that is not in the
 * plugin's table, a failure of another method, one the platform's shell never
 * raises, a placeholder of the message without a value, `DISABLED` for a
 * plugin without a capability, `NOT_IMPLEMENTED` for a built-in plugin, or
 * permissions denied for another method.
 */
export interface SetPluginAnswerCommand {
  type: 'setPluginAnswer'
  plugin: string
  method: string
  answer: PluginAnswer
  /** `true`: every call until cleared. Default: the next call only. */
  repeat?: boolean
}
/** Remove answers: of one method, of one plugin, or every one when neither is given. */
export interface ClearPluginAnswersCommand {
  type: 'clearPluginAnswers'
  plugin?: string
  method?: string
}
/** The app answers with `failureTables` and `pluginAnswers`. */
export interface RequestFailuresCommand {
  type: 'requestFailures'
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
  | SetPluginAnswerCommand
  | ClearPluginAnswersCommand
  | RequestFailuresCommand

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

/** True for a `test` event whose fields have their types: a part of a test run's result. */
export function isTestEvent(value: unknown): value is TestEvent {
  return (
    isDevtoolsEvent(value) &&
    value.type === 'test' &&
    typeof value.run === 'string' &&
    Number.isInteger(value.part) &&
    Number.isInteger(value.of) &&
    (value.part as number) >= 0 &&
    (value.part as number) < (value.of as number) &&
    typeof value.text === 'string'
  )
}

/**
 * True for a `record` event whose fields have their types: a record of a
 * recording, whole, or a part of one within its parts.
 */
export function isRecordEvent(value: unknown): value is RecordEvent {
  if (
    !isDevtoolsEvent(value) ||
    value.type !== 'record' ||
    !Number.isInteger(value.seq) ||
    (value.seq as number) < 0 ||
    typeof value.text !== 'string'
  ) {
    return false
  }
  if (value.part === undefined && value.of === undefined) {
    return true
  }
  return (
    Number.isInteger(value.part) &&
    Number.isInteger(value.of) &&
    (value.part as number) >= 0 &&
    (value.part as number) < (value.of as number)
  )
}

/** True for any object with a string `type`; unknown types pass. */
export function isDevtoolsCommand(value: unknown): value is DevtoolsCommand {
  return isRecord(value) && typeof value.type === 'string'
}
