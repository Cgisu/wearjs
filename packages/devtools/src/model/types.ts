import type {
  ActionOutcome,
  DispatchActionCommand,
  FailureTableEntry,
  NavigationReason,
  NavigationStackEntry,
  OpenOutcome,
  PluginAnswerRule,
} from '@wearjs/core/devtools'

/** Where the tree outline and the preview meet: a node of the render payload. */
export interface TreeNode {
  /**
   * Location in the payload, in the scheme of `@wearjs/preview` (`screen`,
   * `body.3.body.1`, `body.2.items.0`; `body.k:<key>` for a keyed node).
   */
  readonly path: string
  /** The payload's node type, `listItem` for a list row, or the raw type of a node the schema does not know. */
  readonly type: string
  /** Short human summary derived from the props. */
  readonly label: string
  /** The node's props as sent, without `type` and without child nodes. */
  readonly props: Readonly<Record<string, unknown>>
  readonly children: readonly TreeNode[]
  /** The handler this node carries, with the command that triggers it. */
  readonly action?: NodeAction
  /**
   * The containment rules this node breaks where it sits (a toggle in a row),
   * or that its body breaks (a row of four nodes); see `layout.ts` of the schema.
   */
  readonly structure?: readonly NodeWarning[]
}

/** What the Change control of a slider or stepper accepts. */
export interface NumberInput {
  readonly min?: number
  readonly max?: number
  readonly step: number
}

export interface NodeAction {
  /** `Tap`, `Select`, `Change`: the handler prop name without its `on` prefix. */
  readonly verb: string
  /** The handler prop on the node (`onTap`). */
  readonly prop: string
  readonly handlerId: string
  /** Value the command sends: the row id for a list row, the flipped state for a toggle. */
  readonly value?: string
  /** Present when the control takes a typed number: its bounds and step. */
  readonly input?: NumberInput
  /** True when the control takes typed text: an input node, which sends the text as written. */
  readonly text?: boolean
  readonly command: DispatchActionCommand
}

export interface PlatformSupport {
  readonly platform: 'watchos' | 'wearos'
  readonly title: string
  readonly supported: boolean
}

export interface PropReference {
  readonly name: string
  readonly kind: string
  readonly required: boolean
  readonly doc: string
  readonly values?: readonly string[]
  readonly range?: readonly [number, number]
  readonly handler: boolean
  /** The names of the platforms that honour the prop, when some do not (`['Wear OS']`). */
  readonly platforms?: readonly string[]
}

/** Reference data for one node type, from the schema. */
export interface NodeReference {
  readonly type: string
  readonly summary: string
  readonly component?: string
  readonly interactive: boolean
  readonly container: boolean
  readonly props: readonly PropReference[]
  readonly support: readonly PlatformSupport[]
  /** How a platform's renderer draws the node differently, from the schema; empty where they draw it alike. */
  readonly differences: readonly PlatformDifference[]
}

/** One platform's way of drawing a node that differs from the other's. */
export interface PlatformDifference {
  readonly platform: string
  /** The platform and its renderer, `watchOS (SwiftUI)`. */
  readonly title: string
  readonly text: string
}

export interface PropDetail {
  readonly name: string
  readonly value: unknown
  /** The schema's kind for the prop, absent for an unknown prop. */
  readonly kind?: string
  readonly doc?: string
  readonly required?: boolean
  readonly handler: boolean
  readonly unknown: boolean
  /** The names of the platforms that honour the prop, when some do not. */
  readonly platforms?: readonly string[]
}

/** What the UI shows beside a selected node. */
export interface NodeDetails {
  readonly path: string
  readonly type: string
  readonly label: string
  /** False when the schema has no entry for the type. */
  readonly known: boolean
  readonly reference?: NodeReference
  readonly props: readonly PropDetail[]
  /** Required props the node does not carry. */
  readonly missing: readonly string[]
  readonly action?: NodeAction
  /** Per-platform support; unsupported for a type the schema does not know. */
  readonly support: readonly PlatformSupport[]
  /** What the renderers will not draw as authored, and a missing accessible name. */
  readonly warnings: readonly NodeWarning[]
}

/**
 * `platform`: a node type, prop or value that a platform's renderer does not
 * know, so it ignores it or draws a placeholder. `accessibility`: a control
 * that VoiceOver and TalkBack cannot name.
 */
export type NodeWarningKind = 'platform' | 'accessibility' | 'structure'

export interface NodeWarning {
  readonly kind: NodeWarningKind
  /** One sentence: what is wrong and what it does on the watch. */
  readonly message: string
  /** The prop the warning is about, when there is one. */
  readonly prop?: string
}

export interface HelloInfo {
  readonly appId?: string
  readonly platform: string
  readonly protocolVersion: number
  readonly schemaVersion: number
  /** The capabilities the build declares (`wear dev`, `wear sync --dev`); absent when unknown. */
  readonly capabilities?: Readonly<Record<string, boolean>>
  readonly at: number
}

/**
 * Whether the app and these tools speak the same protocols. `devtools`: the
 * event and command stream differs, so the session's later events are
 * ignored and commands are refused. `schema`: the render tree differs, so
 * events are recorded but the tree and the preview are not shown.
 */
export type Compatibility =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly protocol: 'devtools' | 'schema'
      /** The version the app speaks. */
      readonly app: number
      /** The version these tools speak. */
      readonly tools: number
      /** One line for a banner across the panels and for a refused command. */
      readonly message: string
    }

export interface ConnectionState {
  /** `connected` once a `hello` has arrived. */
  readonly status: 'waiting' | 'connected'
  readonly hello?: HelloInfo
  /** From the last `hello`; `{ ok: true }` before the first. */
  readonly compatibility: Compatibility
}

export interface RenderSummary {
  readonly renderId: number
  readonly screenId: string
  readonly depth: number
  readonly bytes: number
  readonly durationMs: number
  readonly at: number
  /** Nodes in the outline, the screen included. */
  readonly nodeCount: number
}

export interface CurrentRender extends RenderSummary {
  readonly payload: unknown
  /** Null when the payload has no screen. */
  readonly tree: TreeNode | null
}

export type ConsoleLevel = 'debug' | 'info' | 'warn' | 'error'

/** Where a frame of the bundle comes from in the developer's source, as a host reports it. */
export interface ResolvedFrame {
  /** Project-relative path, or package name and path for a library. */
  readonly file: string
  readonly line: number
  /** Absent when the stack gave a line only. */
  readonly column?: number
  readonly name?: string
  /** False for a package or the runtime. */
  readonly inProject: boolean
}

export interface StackFrame {
  readonly text: string
  /** The location as the engine printed it; for a browser frame, the URL of the script. */
  readonly file?: string
  readonly line?: number
  readonly column?: number
  /** The function name the engine printed, when there is one. */
  readonly fn?: string
  /**
   * The source position behind the frame: `undefined` until a host has been
   * asked, `null` once it answered that the position is not covered.
   */
  readonly resolved?: ResolvedFrame | null
}

export interface ConsoleEntry {
  readonly id: number
  readonly level: ConsoleLevel
  readonly text: string
  /** Where the runtime caught an error (`handler on screen "home"`). */
  readonly context?: string
  readonly stack: readonly StackFrame[]
  /** Time of the first occurrence. */
  readonly at: number
  /** Time of the latest occurrence. */
  readonly lastAt: number
  /** Consecutive identical occurrences collapsed into this entry. */
  readonly count: number
  /** Place of the latest occurrence in the session's order; see `BridgeCall.seq`. */
  readonly seq: number
}

export interface ConsoleState {
  readonly entries: readonly ConsoleEntry[]
  /** Occurrences, not entries; reset by `clear('console')`. */
  readonly errors: number
  readonly warnings: number
}

export interface ActionEntry {
  readonly id: number
  readonly handlerId: string
  readonly value?: unknown
  readonly renderId?: number
  readonly outcome: ActionOutcome | string
  /** When the action was reported: after its handler returned. */
  readonly at: number
  /** When its handler started, from an app that says so. */
  readonly startedAt?: number
  /**
   * Place in the session's order; see `BridgeCall.seq`. An action the app
   * reported with the time its handler started stands before what the handler did.
   */
  readonly seq: number
  /** The label of the node the action came from, when its render was still held. */
  readonly label?: string
  /** The type of that node (`button`, `toggle`). */
  readonly nodeType?: string
}

/** The open request a navigation event reports, as the session keeps it. */
export interface NavigationOpenEntry {
  /** Where the request came from (`devtools`, `notification`, `url` and others). */
  readonly source: string
  /** The route the request named, if any. */
  readonly route?: string
  /** What became of it: `opened`, `replaced`, `unchanged`, `ignored`, `refused`, `dropped`, or a newer value. */
  readonly outcome: OpenOutcome | string
}

export interface NavigationEntry {
  readonly id: number
  readonly stack: readonly NavigationStackEntry[]
  readonly reason: NavigationReason | string
  readonly at: number
  /** Present when an open request caused the event. */
  readonly open?: NavigationOpenEntry
}

export interface NavigationState {
  /** The stack of the latest navigation event; empty before the first. */
  readonly stack: readonly NavigationStackEntry[]
  readonly history: readonly NavigationEntry[]
}

export interface StateChange {
  readonly at: number
  readonly changedKeys: readonly string[]
  readonly state: unknown
}

export interface StateScope {
  /** Store name; `undefined` for the app state. */
  readonly name?: string
  readonly state: unknown
  /** Keys that changed in the latest change. */
  readonly changedKeys: readonly string[]
  readonly at: number
  readonly timeline: readonly StateChange[]
}

export interface StateModel {
  readonly app: StateScope | null
  readonly stores: readonly StateScope[]
}

export interface BridgeCall {
  readonly id: string
  /**
   * Place in the session's order. Calls, events, requests, actions and console
   * entries count on one row of numbers, so entries of different lists can be
   * put in order when their times are equal.
   */
  readonly seq: number
  readonly plugin: string
  readonly method: string
  readonly args?: unknown
  readonly result?: unknown
  readonly error?: string
  /** The code the call failed with, when the app reported one. */
  readonly code?: string
  /** True when the tools answered the call (`setPluginAnswer`): it never reached the shell or the fallback. */
  readonly simulated?: boolean
  /** True when the plugin's development fallback answered the call, in the browser preview. */
  readonly fallback?: boolean
  readonly durationMs?: number
  readonly pending: boolean
  readonly at: number
}

export interface BridgeNativeEvent {
  readonly id: number
  readonly plugin: string
  readonly event: string
  readonly data?: unknown
  readonly at: number
}

export interface BridgeModel {
  readonly calls: readonly BridgeCall[]
  readonly events: readonly BridgeNativeEvent[]
  /** Calls without a response yet. */
  readonly pending: number
}

/** One `fetch` call of the app, from its `request` and `response` events. */
export interface RequestEntry {
  /** Unique in the session; the app's own id (`callId`) starts again after a reload. */
  readonly key: number
  /** The id the app gave the call, which pairs its response with it. */
  readonly callId: number
  readonly method: string
  /** The URL as the app passed it. */
  readonly url: string
  /** The headers the app set, credentials as `[redacted]`. */
  readonly headers?: Readonly<Record<string, string>>
  /** A text body, at most its first 2000 characters, or the kind of another body (`[Blob]`). */
  readonly body?: string
  /** The size of a text body in UTF-8 bytes. */
  readonly requestBytes?: number
  /** The HTTP status; absent while pending and on a failure. */
  readonly status?: number
  readonly responseBytes?: number
  readonly durationMs?: number
  /** The message the call rejected with. */
  readonly error?: string
  /** The kind of the failure (`BLOCKED`, `TOO_LARGE`, …), read from its message. */
  readonly code?: string
  /** Why the network policy refused the call. */
  readonly refused?: string
  readonly pending: boolean
  readonly at: number
}

export interface RequestsModel {
  /** Oldest first. */
  readonly entries: readonly RequestEntry[]
  /** Calls without a response yet. */
  readonly pending: number
}

export interface PerformanceStats {
  /** Renders since the session started or was last cleared. */
  readonly renderCount: number
  /** Renders within one second before the newest event. */
  readonly rendersLastSecond: number
  readonly averageBytes: number
  readonly maxBytes: number
  readonly averageDurationMs: number
  readonly maxDurationMs: number
}

/**
 * The app's phase and the screen, from the last `Ui` `lifecycle` and
 * `display` events the shell sent.
 */
export interface DisplayModel {
  /** The phase the shell reported last; null before the first. */
  readonly phase: string | null
  /** True while the screen is dimmed (the always-on display). */
  readonly dimmed: boolean
  /** Renders the app sent while the screen was dimmed. */
  readonly rendersWhileDimmed: number
}

export interface SessionSnapshot {
  /** Increases with every change. */
  readonly version: number
  readonly connection: ConnectionState
  /** Events received, known or not. */
  readonly eventCount: number
  /** `at` of the newest event; 0 before the first. The time pending calls are measured against. */
  readonly latestAt: number
  /** Events whose type this model does not know, or that were not events at all. */
  readonly unknownEvents: number
  readonly render: CurrentRender | null
  readonly renders: readonly RenderSummary[]
  readonly console: ConsoleState
  readonly actions: readonly ActionEntry[]
  readonly navigation: NavigationState
  readonly state: StateModel
  readonly bridge: BridgeModel
  /** The app's `fetch` calls. */
  readonly requests: RequestsModel
  readonly performance: PerformanceStats
  /** What the app reported about the answers the tools give to plugin calls. */
  readonly answers: AnswersModel
  /** The app's phase and whether the screen is dimmed. */
  readonly display: DisplayModel
}

export type SessionSection =
  'renders' | 'console' | 'actions' | 'navigation' | 'state' | 'bridge' | 'requests' | 'performance'

export interface SessionLimits {
  readonly renders: number
  readonly console: number
  readonly actions: number
  readonly navigation: number
  /** Timeline length per state scope. */
  readonly state: number
  /** Calls, and separately native events. */
  readonly bridge: number
  /** `fetch` calls. */
  readonly requests: number
}

export interface SessionOptions {
  readonly limits?: Partial<SessionLimits>
}

export interface Session {
  readonly snapshot: SessionSnapshot
  /** Feed one protocol event; unknown shapes are counted and ignored. */
  push(event: unknown): void
  /** Feed several events and notify once. */
  pushAll(events: readonly unknown[]): void
  subscribe(listener: (snapshot: SessionSnapshot) => void): () => void
  /**
   * The protocol events the session holds, oldest first, as they arrived: each
   * kind bounded like its list in the snapshot, the latest `hello` always kept,
   * and what `reset` and `clear` forget left out. A saved session is made of them.
   */
  events(): readonly Readonly<Record<string, unknown>>[]
  /** Forget everything, as after a page reload. */
  reset(): void
  clear(section: SessionSection): void
  /**
   * Attach source positions to the frames of one console entry. `stack` is the
   * entry's `stack` array as it was when the frames were asked for; when the
   * entry has been cleared or has a different stack by now, nothing changes.
   * `resolved` has one item per frame of `stack`: `null` for no answer and
   * `undefined` for a frame that was not asked about, which stays as it is.
   */
  resolveStack(
    entryId: number,
    stack: readonly StackFrame[],
    resolved: readonly (ResolvedFrame | null | undefined)[],
  ): void
}

/** What a plugin told the tools about itself, as the app reported it. */
export interface ReportedFailureTable {
  readonly plugin: string
  readonly failures: readonly FailureTableEntry[]
  /** The capability of `wear.config.json` that turns the plugin on, for a plugin the CLI knows. */
  readonly capability?: string
  /** The permission requests that can be answered with every permission denied, and on which platforms. */
  readonly denials: readonly {
    readonly method: string
    readonly platforms: readonly ('watchos' | 'wearos')[]
  }[]
}

/**
 * The answers the tools can give to plugin calls, from the app's
 * `failureTables` and `pluginAnswers` events.
 */
export interface AnswersModel {
  /** False until the app answered `requestFailures`; an app built before that command never does. */
  readonly reported: boolean
  /** The platform the app reported: `watchos`, `wearos`, or `dev` for the browser preview. */
  readonly platform?: string
  /** The plugins the app registered, with or without a failure table. */
  readonly plugins: readonly string[]
  readonly tables: readonly ReportedFailureTable[]
  /** The failures the shell raises for a call of any plugin: `disabled` and `notImplemented`. */
  readonly shell: readonly FailureTableEntry[]
  /** The answers the app holds, in the order they were set. */
  readonly active: readonly PluginAnswerRule[]
  /** Why the app refused the latest command; cleared by the next change it reports. */
  readonly refused?: string
  /** The latest answer a call used up; `code` when it rejected the call. */
  readonly used?: {
    readonly plugin: string
    readonly method: string
    readonly code?: string
    readonly at: number
  }
}
