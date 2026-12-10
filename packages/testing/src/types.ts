import type { BridgeErrorCode, FailureTable } from '@wearjs/core'

/** A watch platform a scenario runs for. */
export type Platform = 'watchos' | 'wearos'

/** A node of the render tree, as the app's payload carries it. */
export interface TreeNode {
  type: string
  key?: string
  /** How the renderers draw the node while the screen is dimmed: `hide` or `placeholder`. */
  dimmed?: 'hide' | 'placeholder'
  /** On a text or a metric: the renderers draw a change of its value with motion. */
  animate?: 'value'
  [prop: string]: unknown
}

/** The screen of the last render. */
export interface Screen {
  type: 'screen'
  title?: string
  body: TreeNode[]
}

/** A render the app sent, as the shell received it. */
export interface Render {
  version: number
  screen: Screen
  depth: number
  canGoBack: boolean
  renderId: number
  theme?: Record<string, string>
}

/** A plugin call the app made. */
export interface PluginCall {
  plugin: string
  method: string
  /** The arguments, parsed from the JSON text the call carried. */
  args: any // eslint-disable-line @typescript-eslint/no-explicit-any
  /** The callback id; {@link Step.answer} takes the call or this id. */
  id: string
  /** `true` while a {@link hold} answer keeps the call waiting. */
  held?: boolean
}

/** A `fetch` the app made. */
export interface FetchCall {
  id: number
  url: string
  method: string
  headers: Record<string, string>
  body?: string
}

/**
 * What `get`, `find` and `all` take after the type: a label (a node's
 * `label`, its `title`, or a text's `value`), a key as `#key`, props that
 * must be equal, or a function.
 */
export type NodeMatch = string | Record<string, unknown> | ((node: TreeNode) => boolean)

/** Success, with `data` as the result. */
export interface OkAnswer {
  ok: unknown
}

/** A failure as a shell sends it: the code and the message; `table` names its entry. */
export interface FailAnswer {
  fail: [code: string, message: string]
  /** `Plugin.id` of the failure table entry it comes from. */
  table?: string
}

/** No answer yet: {@link Step.answer} gives it later. */
export interface HoldAnswer {
  hold: true
}

/** The data text as it is, JSON or not. */
export interface RawAnswer {
  raw: string
}

/** An entry of a plugin's failure table, resolved for the call it answers. */
export interface TableFailure {
  failure: {
    table: FailureTable<string>
    id: string
    params?: Readonly<Record<string, string | number>>
  }
}

/** The answer of one plugin call. */
export type Answer = OkAnswer | FailAnswer | HoldAnswer | RawAnswer | TableFailure

/**
 * How the calls of one `Plugin.method` are answered: one answer for every
 * call, one per call in order (the last one repeated), or one computed per
 * call from its arguments.
 */
export type AnswerRule = Answer | Answer[] | ((args: any, t: Step) => Answer) // eslint-disable-line @typescript-eslint/no-explicit-any

/** The answer of a `fetch`: a status and a body, a network error, or none yet. */
export type FetchAnswer =
  | { status: number; body?: string }
  | { error: string }
  | { hold: true }
  | ((request: FetchCall, t: Step) => { status: number; body?: string } | { error: string })

/**
 * An open request as a shell hands it to the app: the route, its raw params
 * and the source's facts. `v` is 1 and `source` is `test` unless given; a
 * test can give others to check how the app drops a request.
 */
export interface OpenRequestInput {
  /** A screen id of the app's routes; without it, the request names no place. */
  route?: string
  /** The raw params, which the screen's `open` checks. */
  params?: Record<string, unknown>
  /** Facts of the source: for a notification `{ id, actionId, data }`. */
  detail?: Record<string, unknown>
  /** `notification`, `surface`, `url`, `test` (the default) and the other sources. */
  source?: string
  /** The version of the raw request; 1 by default. */
  v?: number
  [field: string]: unknown
}

/** What a scenario and a launched app share. */
export interface RunDefinition {
  /** The answers of plugin calls, by `Plugin.method`. A call without one fails the run. */
  plugins?: Record<string, AnswerRule>
  /** The answers of `fetch` calls, by URL. A request without one fails the run. */
  fetch?: Record<string, FetchAnswer>
  /** The virtual clock at the start, in milliseconds since 1970; 2026-01-01T00:00Z by default. */
  clock?: number
  /** The seed of `Math.random`; 1 by default. */
  seed?: number
  /** Capabilities over those of wear.config.json, by key: `{ health: false }`. */
  capabilities?: Record<string, boolean>
  /** The open request of the first start, offered before the app runs, as a tap that opened the app. */
  open?: OpenRequestInput
}

/** A scenario of the app: the definition a scenario file hands to {@link scenario}. */
export interface ScenarioDefinition extends RunDefinition {
  name: string
  /** The platforms it runs for; by default those the project has added, or every one. */
  platforms?: Platform[]
  /** `dev` (the default), the bundle `wear dev` builds, or `release`. */
  bundle?: 'dev' | 'release'
  /** The time zone of the run (`Europe/Berlin`); `wear test` runs in UTC otherwise. */
  timeZone?: string
  steps: ((t: Step) => void | Promise<void>)[]
}

/**
 * The step object: reads of what the app did, actions that send it what a
 * shell sends, and expectations. Reads are synchronous; an action returns a
 * promise that settles when the app is idle again, with nothing queued and
 * no timer due at the virtual time.
 */
export interface Step {
  /** The platform of the run. */
  readonly platform: Platform

  /** The virtual time, in milliseconds since 1970. */
  now(): number
  /** The screen of the last render. */
  screen(): Screen
  /** The last render. */
  render(): Render
  /** Every render since the app started. */
  renders(): Render[]
  /** The depth of the navigation stack of the last render. */
  depth(): number
  /** The first node of `type` that `match` takes; throws with the candidates on the screen. */
  get(type: string, match?: NodeMatch): TreeNode
  /** As {@link get}, or `undefined`. */
  find(type: string, match?: NodeMatch): TreeNode | undefined
  /** Every node of `type` that `match` takes. */
  all(type: string, match?: NodeMatch): TreeNode[]
  /** The values of the text nodes on the screen, in order. */
  text(): string[]
  /** The screen as text, one node per line; `theme: true` adds the theme. */
  tree(options?: { theme?: boolean }): string
  /** The plugin calls since the app started, of one `Plugin.method` or all. */
  calls(key?: string): PluginCall[]
  /** The `fetch` calls since the app started. */
  fetches(): FetchCall[]
  /** The app's state, as the developer tools report it (a development bundle). */
  state(): any // eslint-disable-line @typescript-eslint/no-explicit-any
  /** The state of a store of `@wearjs/wearx` (a development bundle). */
  store(name: string): any // eslint-disable-line @typescript-eslint/no-explicit-any
  /** The console lines of the app. */
  console(): string[]
  /** The errors that escaped the app. */
  errors(): string[]

  tap(node: TreeNode): Promise<void>
  select(node: TreeNode, id: string): Promise<void>
  change(node: TreeNode, value: unknown): Promise<void>
  back(): Promise<void>
  /** A native event of a plugin, as the shell sends it. */
  event(plugin: string, name: string, data?: unknown): Promise<void>
  /** A lifecycle phase: `active`, `inactive` or `background`. */
  phase(name: 'active' | 'inactive' | 'background'): Promise<void>
  /**
   * The screen dims while the app stays in front, as a shell reports it: the
   * display event, then the phase `inactive`; the app's `onDim` runs, then
   * `onPause`. By default the dimmed screen is updated once a minute, without
   * burn-in protection or low-bit colors.
   */
  dim(details?: {
    updates?: 'minute' | 'second'
    burnIn?: boolean
    lowBit?: boolean
  }): Promise<void>
  /** The dimmed screen comes back on: the display event, then the phase `active`; `onWake`, then `onResume`. */
  wake(): Promise<void>
  /** Moves the virtual clock and fires the timers that come due, in order. */
  advance(ms: number): Promise<void>
  /** Answers a call that a {@link hold} answer keeps waiting. */
  answer(call: PluginCall | string, answer: Answer): Promise<void>
  /**
   * An open request while the app runs, as a shell hands it over: the shell
   * tells the app, which takes the request. Right after the start, before
   * any action and any phase other than `active`, it opens the app as a
   * launch request does.
   */
  open(request: OpenRequestInput): Promise<void>
  /** Opens a screen through the developer tools (a development bundle). */
  navigate(screenId: string, params?: Record<string, unknown>): Promise<void>
  /** A command of the developer tools (a development bundle), such as `setState`. */
  command(command: { type: string; [field: string]: unknown }): Promise<void>
  /**
   * Starts the app again in a new engine, with the snapshot it saved. In a
   * scenario file it is the last action of a step: the next step runs in the
   * new engine. `open`: the request that opens the app, offered before it
   * runs; with `late: true` the app gets it only after its first render, as
   * a shell that has it later hands it over.
   */
  relaunch(options?: { open?: OpenRequestInput; late?: boolean }): Promise<void>

  /** Fails the step with `message` unless `condition` holds. */
  expect(condition: unknown, message: string): void
  /** Fails the step unless `actual` deeply equals `expected`, naming the first difference. */
  equal(actual: unknown, expected: unknown, message?: string): void
  /** Stores the screen as text under `name` (a scenario file); compared on later runs. */
  snapshot(name: string): void
  /** Adds an entry to the run's transcript. */
  note(name: string, value: unknown): void
  /** Keeps JSON data for the steps after a relaunch. */
  keep(name: string, value: unknown): void
  /** What {@link keep} kept. */
  kept(name: string): unknown
}

/** A code a shell answers a failure with. */
export type FailureCode = BridgeErrorCode
