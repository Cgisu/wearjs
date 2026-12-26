import {
  beginReads,
  emitDevtools,
  endReads,
  getBridge,
  getPlatform,
  isWatch,
  listenDevOpen,
  onDevtoolsCommand,
  reportError,
  stateSlot,
  takeDevOpen,
  untracked,
  type RenderRead,
  type SourceChange,
} from '@wearjs/core'
import { DEVTOOLS_PROTOCOL_VERSION, type ActionOutcome } from '@wearjs/core/devtools'
import type { AuthoredScreen } from './builders'
import {
  checkOpenRequest,
  droppedLine,
  OPEN_REQUEST_VERSION,
  sortedJson,
  type CheckedRequest,
  type OpenContext,
  type OpenDeclaration,
  type OpenOutcome,
  type OpenPlace,
  type OpenRequest,
  type OpenVerdict,
} from './open'
import { isThenable, reportRejection } from './rejections'
import { RenderScheduler } from './scheduler'
import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import {
  BACK_ACTION,
  SCHEMA_VERSION,
  type ActionPayload,
  type GlanceTheme,
  type RenderPayload,
  type ScreenNode,
} from './schema/nodes'
import {
  encodeSnapshot,
  has,
  isRecord,
  readSnapshot,
  restoreWindow,
  takeGlobal,
  type RestoreOptions,
  type SavedFrame,
} from './snapshot'
import { Store, type StateUpdate } from './store'
import { defineTheme, onThemeChange } from './theme'

/**
 * Defined by the CLI: `true` in development bundles, `false` in release
 * bundles. Development-only code sits inside a check of it written out in
 * place (not a function call), which the bundler folds, so a release bundle
 * contains none of that code.
 */
declare const __WEAR_DEV__: unknown

// How many past renders keep their handler tables, so a tap on a tree that is
// one or two renders behind still reaches the handler it was drawn from. A
// render that would send the same payload as the last one keeps its id, so
// renders that change nothing on screen do not age a tree out.
const RENDER_HISTORY = 4
// Guards that redirect to each other would otherwise recurse forever.
const MAX_REDIRECTS = 10

/** Route params — the data one screen hands the next through `navigate`. */
export type RouteParams = Record<string, unknown>

/**
 * A routes map: each screen id to the params it receives (`undefined` for a
 * param-less screen). Pass one as the second type arg to `defineApp` for typed
 * navigation. `home` is required — it is the root screen.
 *
 *     interface Routes {
 *       home: undefined
 *       detail: { workout: string }
 *     }
 *     defineApp<State, Routes>({ ... })
 */
export type RoutesBase = { home: RouteParams | undefined }

/** Default when no routes are declared: any id, untyped params. */
export type DefaultRoutes = RoutesBase & Record<string, RouteParams | undefined>

// navigate() args for target K: params are required when the route declares
// them, optional (and untyped) in the default/unknown case, and forbidden when
// the route is param-less (`undefined`).
type NavigateArgs<R, K extends keyof R> = undefined extends R[K]
  ? [screenId: K, params?: Extract<R[K], RouteParams>]
  : [screenId: K, params: R[K]]

/** `navigate` as seen by a screen — typed against the app's routes map. */
export type NavigateFn<R> = <K extends keyof R & string>(...args: NavigateArgs<R, K>) => void

// The params a screen K receives: the route's declared shape, `RouteParams`
// in the untyped default, or an empty object for a param-less route.
export type ParamsOf<R, K extends keyof R> = RouteParams extends R[K]
  ? RouteParams
  : R[K] extends RouteParams
    ? R[K]
    : Record<string, never>

export type { StateUpdate }

/** What a screen function receives. */
export interface ScreenContext<S extends object, R = DefaultRoutes, K extends keyof R = keyof R> {
  /** The state when the context was made; read `getState()` after an `await`. */
  state: Readonly<S>
  /**
   * Route params passed to this screen by the `navigate` that pushed it —
   * `{}` at the root and whenever a screen is entered without params. Restored
   * from the stack frame on back, so a screen sees the same params each visit.
   */
  params: Readonly<ParamsOf<R, K>>
  /**
   * Merge state; triggers a re-render of the current screen. Takes the
   * changed keys, or a function of the current state that returns them.
   */
  set(update: StateUpdate<S>): void
  /** The current state, which a `set` since the context was made has changed. */
  getState(): Readonly<S>
  /** Push a screen onto the navigation stack, optionally with route params. */
  navigate: NavigateFn<R>
  /** Pop the navigation stack (no-op at the root). */
  back(): void
}

/** Whether the app is in front and interactive (`active`), visible but not interactive, or not visible. */
export type AppPhase = 'active' | 'inactive' | 'background'

/**
 * How the dimmed screen is drawn, as the watch reports it in `onDim`.
 * `updates`: how often the shell draws the latest render while dimmed, about
 * once a `minute`; on watchOS once a `second` while the app has background
 * runtime (a workout). `burnIn`: the screen needs burn-in protection.
 * `lowBit`: the screen shows few colors while dimmed. Both are `false` on
 * watchOS.
 */
export interface DisplayDetails {
  updates: 'minute' | 'second'
  burnIn: boolean
  lowBit: boolean
}

/** What a shell reports when the screen dims (the wrist goes down, the app stays in front) or comes back on. */
export type DisplayEvent = ({ state: 'dimmed' } & DisplayDetails) | { state: 'on' }

/**
 * What an app hook (`onResume`, `onPause`, `onDim`, `onWake`) receives: the
 * app state, the phase the app moved to, and the same `set`, `navigate` and
 * `back` a screen has.
 */
export interface AppContext<S extends object, R = DefaultRoutes> {
  /** The state when the hook was called; read `getState()` after an `await`. */
  state: Readonly<S>
  /**
   * The phase the app moved to: `active` in `onResume` and `onWake`,
   * `inactive` or `background` in `onPause`. In `onDim`, the phase the app
   * is in when the screen dims; the platform's phase change follows it
   * (`inactive`, or `background` for a watchOS app with a workout).
   */
  phase: AppPhase
  /**
   * Merge state; triggers a re-render of the current screen. Takes the
   * changed keys, or a function of the current state that returns them.
   */
  set(update: StateUpdate<S>): void
  /** The current state, which a `set` since the hook was called has changed. */
  getState(): Readonly<S>
  /** Push a screen onto the navigation stack, optionally with route params. */
  navigate: NavigateFn<R>
  /** Pop the navigation stack (no-op at the root). */
  back(): void
}

/** One entry on the navigation stack: which screen, and the params it got. */
interface StackFrame {
  screenId: string
  params: RouteParams
}

/** One pass of a render, ready to send. */
interface BuiltRender {
  screenId: string
  frame: StackFrame
  depth: number
  screen: ScreenNode
  /** The payload as JSON without its renderId. */
  text: string
  registry: HandlerRegistry
  /** What the screen function read from state sources, one entry per source. */
  reads: RenderRead[]
  /** When the pass began (development builds), for its duration. */
  started: number
}

export type ScreenFn<S extends object, R = DefaultRoutes, K extends keyof R = keyof R> = (
  ctx: ScreenContext<S, R, K>,
) => AuthoredScreen

/**
 * What a `canEnter` guard returns: allow (`true`/`undefined`), block the
 * navigation (`false`), or redirect to another screen with optional params.
 */
export type GuardResult<R> = boolean | void | { redirect: keyof R & string; params?: RouteParams }

/**
 * A screen with lifecycle hooks and an optional entry guard. `canEnter` runs
 * before the screen is pushed by `navigate` (with the target's params in
 * context) and can block or redirect the navigation. `onEnter` fires when the
 * screen is pushed onto the stack (and once for `home` on start); `onLeave`
 * fires when it is popped off by `back` (including the platform back gesture).
 * `onEnter`/`onLeave` receive the same context as `render` — use `onEnter` to
 * load the screen's data and `onLeave` to tear down what it started. Returning
 * to a screen via back does not re-fire `onEnter`: it was never left, only
 * covered. A hook that throws, or whose promise rejects when it is async, is
 * reported with the screen id, and the navigation goes on; a guard that
 * throws is reported and refuses entry.
 */
export interface ScreenDefinition<
  S extends object,
  R = DefaultRoutes,
  K extends keyof R = keyof R,
> {
  render: ScreenFn<S, R, K>
  /**
   * Open the screen to open requests (a notification, a surface, `app.open`,
   * the developer tools, a test): `true` for a route without params, or a
   * function that turns the request's raw params into the route's params,
   * or returns `undefined` to refuse the request. The raw params come from
   * outside the app: check every value. A screen without `open` cannot be
   * reached by a request.
   */
  open?: OpenDeclaration<R, K>
  canEnter?(ctx: ScreenContext<S, R, K>): GuardResult<R>
  onEnter?(ctx: ScreenContext<S, R, K>): void
  onLeave?(ctx: ScreenContext<S, R, K>): void
}

/** A screen is a bare render function, or one with lifecycle hooks. */
export type Screen<S extends object, R = DefaultRoutes, K extends keyof R = keyof R> =
  ScreenFn<S, R, K> | ScreenDefinition<S, R, K>

export interface AppDefinition<S extends object, R extends RoutesBase = DefaultRoutes> {
  /** Initial state. */
  state: S
  /** Screens by id; `home` is required and is the root screen. Each screen's
   * context is typed against its own route params. */
  screens: { [K in keyof R]: Screen<S, R, K> }
  /**
   * Runs when the app is in front and interactive again after `onPause` (the
   * wrist is raised, the user returns). Does not run for `start()`.
   */
  onResume?(ctx: AppContext<S, R>): void
  /**
   * Runs when the app stops being in front and interactive (the wrist goes
   * down, the user leaves the app). A change between `inactive` and
   * `background` does not run it again.
   */
  onPause?(ctx: AppContext<S, R>): void
  /**
   * Runs when the screen dims while the app stays in front (the wrist goes
   * down with the always-on display), before `onPause`; when the phase
   * change reaches the shell before the display change, it runs after
   * `onPause`. The shell keeps drawing the latest render: about once a
   * second on watchOS during a workout or audio session, otherwise about
   * once a minute (`details.updates`), so this is where an app
   * stops sub-minute timers and hides values that change faster than that. A
   * render made here is the one the dimmed screen shows. While the screen
   * stays dimmed it runs again when the details change, for example when a
   * workout session starts.
   */
  onDim?(ctx: AppContext<S, R>, details: DisplayDetails): void
  /**
   * Runs when the dimmed screen comes back on, before `onResume`. Also runs
   * after a relaunch restored a snapshot saved while dimmed, once the screen
   * is on, so state that `onDim` set is undone.
   */
  onWake?(ctx: AppContext<S, R>): void
  /**
   * Opt in to returning to the screen the user left when the system ended the
   * app's process while it was not in front: `true` (600 seconds) or
   * `{ maxAgeSeconds }`. The state must be JSON-serializable and holds no secrets.
   */
  restore?: boolean | RestoreOptions
  /**
   * Runs for every open request that passed its checks, before the screen
   * opens. Return nothing or `true` to open the request's route (a request
   * without a route then changes nothing), `false` to ignore the request,
   * or `{ route, params }` to open that place instead; its guard still runs.
   * A hook that throws is reported and ignores the request.
   */
  onOpen?(request: OpenRequest<R>, ctx: OpenContext<S>): OpenVerdict<R>
}

/**
 * Where render payloads go. On a watch this is the native `Ui` plugin via
 * the bridge; tests and dev tooling inject their own host.
 *
 * `start(host?)` picks the host in this order: the argument; on a watch, the
 * bridge host; otherwise a host a page injected as `globalThis.__WEAR_HOST__`
 * (an object with `render` and `onAction` functions); otherwise the console
 * host. A watch never reads the global.
 */
export interface UiHost {
  render(payload: RenderPayload): void
  /** Wire native → JS actions; returns an unsubscribe. */
  onAction(listener: (action: ActionPayload) => void): () => void
  /** Wire native → JS phase changes; returns an unsubscribe. A host without it never pauses. */
  onLifecycle?(listener: (phase: AppPhase) => void): () => void
  /** Wire native → JS display changes (dimmed, on); returns an unsubscribe. A host without it never dims. */
  onDisplay?(listener: (display: DisplayEvent) => void): () => void
  /** Store a snapshot (JSON text) that a later launch may restore from. */
  saveSnapshot?(snapshot: string, maxAgeSeconds: number): void
  /**
   * Hand over the render payloads of the screens below the top one before
   * the first render of a restored stack, or of a stack an open request
   * made. `scroll: 'drop'`: the stack replaced the restored one, so the
   * restored scroll positions above the root no longer apply.
   */
  seedLevels?(payloads: RenderPayload[], options?: { scroll?: 'drop' }): void
  /** Wire the shell's notice that it holds an open request; returns an unsubscribe. */
  onOpen?(listener: () => void): () => void
  /** Take the open request the shell holds: the raw request, or `undefined` when it holds none. */
  takeOpen?(): Promise<unknown>
}

const PHASES: readonly string[] = ['active', 'inactive', 'background']
const isPhase = (value: unknown): value is AppPhase =>
  typeof value === 'string' && PHASES.includes(value)

const UPDATES: readonly string[] = ['minute', 'second']

// The display event as a shell sends it; anything else is ignored.
const displayEvent = (data: unknown): DisplayEvent | undefined => {
  if (typeof data !== 'object' || data === null) {
    return undefined
  }
  const value = data as Record<string, unknown>
  if (value.state === 'on') {
    return { state: 'on' }
  }
  if (value.state !== 'dimmed') {
    return undefined
  }
  return {
    state: 'dimmed',
    updates:
      typeof value.updates === 'string' && UPDATES.includes(value.updates)
        ? (value.updates as DisplayDetails['updates'])
        : 'minute',
    burnIn: value.burnIn === true,
    lowBit: value.lowBit === true,
  }
}

const injectedHost = (): UiHost | undefined => {
  const candidate = (globalThis as { __WEAR_HOST__?: Partial<UiHost> | null }).__WEAR_HOST__
  return candidate &&
    typeof candidate.render === 'function' &&
    typeof candidate.onAction === 'function'
    ? (candidate as UiHost)
    : undefined
}

/** Where a host's open requests come from. */
type OpenSource = Pick<UiHost, 'onOpen' | 'takeOpen'>

/**
 * The open requests of a host: its own, or, for a host without them (the
 * preview page, the console, a test's host) outside a release bundle, the
 * development holder the fallbacks of plugins submit to (`submitDevOpen`),
 * so that the app takes a request there as it takes one from a shell.
 */
const openSource = (host: UiHost): OpenSource =>
  (typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false) &&
  host.onOpen === undefined &&
  host.takeOpen === undefined
    ? { onOpen: listenDevOpen, takeOpen: () => Promise.resolve(takeDevOpen()) }
    : host

const bridgeHost = (): UiHost => {
  const bridge = getBridge()
  // A listener for an event of the Ui plugin, and how to remove it.
  const listen = (event: string, listener: (data: unknown) => void): (() => void) => {
    const handle = bridge.addListener('Ui', event, listener)
    return () => handle.remove()
  }
  return {
    render: payload => {
      bridge.call('Ui', 'render', payload).catch((error: unknown) => {
        reportError(error, `drawing render ${String(payload.renderId)}`)
      })
    },
    onAction: listener => listen('action', data => listener(data as ActionPayload)),
    onLifecycle: listener =>
      listen('lifecycle', data => {
        const phase = (data as { phase?: unknown } | undefined)?.phase
        if (isPhase(phase)) {
          listener(phase)
        }
      }),
    onDisplay: listener =>
      listen('display', data => {
        const display = displayEvent(data)
        if (display) {
          listener(display)
        }
      }),
    saveSnapshot: (snapshot, maxAgeSeconds) => {
      bridge.call('Ui', 'saveSnapshot', { snapshot, maxAgeSeconds }).catch((error: unknown) => {
        reportError(error, 'saving the app snapshot')
      })
    },
    seedLevels: (payloads, options) => {
      bridge.call('Ui', 'seedLevels', { levels: payloads, ...options }).catch((error: unknown) => {
        reportError(error, 'restoring the navigation stack')
      })
    },
    onOpen: listener => listen('open', listener),
    // A shell without open requests answers NOT_IMPLEMENTED: no request, as
    // every other failure.
    takeOpen: () => bridge.call('Ui', 'takeOpen').catch(() => undefined),
  }
}

// The developer tools' navigation event of an open request (development
// builds only).
const openEvent = (
  stack: StackFrame[],
  { source, route }: { source?: string; route?: string },
  outcome: OpenOutcome,
  redirected: boolean,
): Parameters<typeof emitDevtools>[0] => ({
  type: 'navigation',
  stack: stack.map(frame => ({ screenId: frame.screenId, params: frame.params })),
  reason:
    outcome === 'refused'
      ? 'blocked'
      : outcome === 'opened' || outcome === 'replaced'
        ? redirected
          ? 'redirect'
          : 'push'
        : 'snapshot',
  open: { source: source ?? '?', ...(route === undefined ? {} : { route }), outcome },
})

export class WearApp<S extends object, R extends RoutesBase = DefaultRoutes> {
  private store: Store<S>
  private stack: StackFrame[] = [{ screenId: 'home', params: {} }]
  // Handler tables of the most recent renders, oldest first, keyed by renderId.
  private registries = new Map<number, { registry: HandlerRegistry; frame: StackFrame }>()
  private renderCount = 0
  // The last payload sent, as text without its renderId, and that renderId.
  private lastSent?: { text: string; renderId: number }
  // When renders run: once per action, once per turn otherwise.
  private readonly scheduler = new RenderScheduler<BuiltRender>({
    build: () => this.buildRender(),
    commit: built => this.commitRender(built),
    screenId: () => this.currentFrame().screenId,
  })
  private unsubscribeTheme?: () => void
  private host?: UiHost
  private unsubscribeStore?: () => void
  private unsubscribeActions?: () => void
  // Re-subscribed each render to exactly the state sources the screen read.
  private readUnsubs: (() => void)[] = []
  // Developer tools (dev builds only): command handlers, the last render
  // event for snapshots, and the previous state for changed-key reporting.
  private devtoolsUnsubs: (() => void)[] = []
  private lastRender?: Parameters<typeof emitDevtools>[0]
  private lastState?: Readonly<S>
  private unsubscribeLifecycle?: () => void
  private unsubscribeDisplay?: () => void
  // Whether the screen is dimmed: set by onDim, cleared by onWake, and set by
  // a restored snapshot that was saved while dimmed. Not part of app state.
  private dimmed = false
  // The details onDim received last while dimmed; undefined after a restore.
  private dimDetails?: DisplayDetails
  // The last phase the host reported; undefined until the first report.
  private phase?: AppPhase
  // True between an onPause and the next onResume.
  private paused = false
  private saveFailureReported = false
  private readonly restoreSeconds?: number
  private unsubscribeOpen?: () => void
  // Whether an open request the shell hands over now opens the app: from
  // start until the first user action, and until the first change from
  // `active` to another phase.
  private launching?: boolean
  // The developer tools' event of a request offered at start (dev builds).
  private heldOpen?: () => void

  constructor(private definition: AppDefinition<S, R>) {
    this.store = new Store(definition.state)
    this.restoreSeconds = restoreWindow(definition.restore)
  }

  /** Start rendering. Uses the native bridge on watches unless a host is injected. */
  start(host?: UiHost): void {
    if (this.host) {
      return
    }
    const started = host ?? (isWatch() ? bridgeHost() : (injectedHost() ?? consoleHost()))
    this.host = started
    this.phase = undefined
    this.paused = false
    this.dimmed = false
    this.dimDetails = undefined
    this.launching = true
    // Read before anything renders, so the first render is the restored
    // screen, or the screen of a request the shell offered before the app ran.
    // Such a request wins over the restored stack: the stack becomes home and
    // its target, and the restored screens are never entered. The restored
    // state and dimmed flag stay. A dropped or ignored request leaves the
    // restore as it is.
    const offered = takeGlobal('__WEAR_OPEN__')
    const restored = this.takeRestored()
    if (restored) {
      this.stack = [restored[0]]
    }
    const outcome = offered === undefined ? 'ignored' : this.openFrom(offered, true, true)
    const opened = outcome !== 'ignored' && outcome !== 'dropped'
    if (restored && !opened) {
      this.restoreStack(restored)
    }
    this.unsubscribeStore = this.store.subscribe(() => {
      if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
        this.emitState()
      }
      this.render()
    })
    this.unsubscribeTheme = onThemeChange(() => this.render())
    this.unsubscribeActions = started.onAction(action => this.dispatch(action))
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      this.startDevtools()
    }
    this.unsubscribeDisplay = started.onDisplay?.(display => this.handleDisplay(display))
    this.unsubscribeLifecycle = started.onLifecycle?.(phase => this.handlePhase(phase))
    if (opened) {
      // The shell keeps no restored scroll position above home for this stack.
      if (this.stack.length > 1 || restored) {
        this.seedLevels({ scroll: 'drop' })
      }
    } else if (restored) {
      this.seedLevels()
    }
    // The first render is sent before start returns.
    this.scheduler.renderNow()
    // home is entered on start, symmetric with a pushed screen's onEnter.
    // After a restore, or with the screen of a request, each screen on the
    // stack is, from the bottom to the top, with its own frame's context:
    // what an onEnter started did not survive the process.
    for (const frame of restored || opened ? [...this.stack] : [this.currentFrame()]) {
      this.runScreenHook('onEnter', frame)
    }
    // A request the shell holds now or later is pulled: an event without a
    // listener is lost, and the app may start after the shell has one.
    const opens = openSource(started)
    this.unsubscribeOpen = opens.onOpen?.(() => this.pullOpen(started, opens))
    this.pullOpen(started, opens)
  }

  // Runs app code the runtime calls on its own (a hook): a throw, or the
  // rejection of the promise an async hook returns, is reported with
  // `context` instead of reaching the caller.
  private runHook(context: string, call: () => unknown): void {
    let result: unknown
    try {
      result = call()
    } catch (error) {
      reportError(error, context)
      return
    }
    reportRejection(result, context)
  }

  private runScreenHook(name: 'onEnter' | 'onLeave', frame: StackFrame): void {
    const def = this.screenDef(frame.screenId)
    const hook = def[name]
    if (hook) {
      this.runHook(`${name} of screen "${frame.screenId}"`, () =>
        hook.call(def, this.contextFor(frame.params)),
      )
    }
  }

  // The verdict of the guard of `screenId` for `params`. A guard that throws,
  // or returns a promise (guards decide synchronously), refuses entry, and
  // the failure is reported.
  private guardVerdict(screenId: string, params: RouteParams): GuardResult<R> {
    const def = this.screenDef(screenId)
    const guard = def.canEnter
    return guard
      ? this.decide(
          `canEnter of screen "${screenId}"`,
          'a guard returned a promise; canEnter decides synchronously',
          () => guard.call(def, this.contextFor(params)),
        )
      : true
  }

  // Runs a hook that decides synchronously: its verdict, or false when it
  // throws or returns a promise, which is reported with `context`.
  private decide<T>(context: string, promised: string, call: () => T): T | false {
    let verdict: T
    try {
      verdict = call()
    } catch (error) {
      reportError(error, context)
      return false
    }
    if (isThenable(verdict)) {
      reportRejection(verdict, context)
      reportError(new Error(promised), context)
      return false
    }
    return verdict
  }

  // The snapshot a shell left in `__WEAR_RESTORE__`, when it fits this app:
  // its state and dimmed flag are applied and its stack is returned. The
  // global is always cleared: it is good for one start.
  private takeRestored(): SavedFrame[] | undefined {
    const snapshot = takeGlobal('__WEAR_RESTORE__')
    if (this.restoreSeconds === undefined) {
      return undefined
    }
    const restored = readSnapshot(
      snapshot,
      this.definition.screens as Record<string, unknown>,
      this.definition.state as Record<string, unknown>,
    )
    if (!restored) {
      return undefined
    }
    this.store.set(restored.state as Partial<S>)
    // The app saw onDim before this snapshot: it hears onWake once the screen is on.
    this.dimmed = restored.dimmed
    return restored.stack
  }

  // The stack holds the restored home. Guards run again, since what they
  // read may not be in the snapshot (a wearx store, for one). The stack ends
  // below the first screen whose guard refuses or redirects.
  private restoreStack(stack: SavedFrame[]): void {
    for (const frame of stack.slice(1)) {
      const verdict = this.guardVerdict(frame.screenId, frame.params)
      if (verdict === false || (verdict && typeof verdict === 'object')) {
        break
      }
      this.stack.push(frame)
    }
  }

  // The screens below the top, drawn without handlers, so the shell can keep
  // them for back and swipe-back without showing them.
  // `drop`: the stack replaced a restored one, so the shell drops the
  // restored scroll positions above the root; sent even with home alone.
  private seedLevels(options?: { scroll: 'drop' }): void {
    if ((this.stack.length < 2 && !options) || !this.host?.seedLevels) {
      return
    }
    const payloads: RenderPayload[] = []
    for (let depth = 0; depth < this.stack.length - 1; depth++) {
      const frame = this.stack[depth]
      try {
        // What a screen below the top reads belongs to no render.
        const screen = untracked(() =>
          serializeScreen(
            this.screenDef(frame.screenId).render(this.contextFor(frame.params)),
            new HandlerRegistry(),
          ),
        )
        payloads.push(renderPayload(screen, depth > 0, ++this.renderCount, depth))
      } catch (error) {
        reportError(error, `render of screen "${frame.screenId}"`)
        return
      }
    }
    this.host.seedLevels(payloads, options)
  }

  // The screen dims or comes back on. A report of the state the app is in
  // already changes nothing; a dimmed screen whose details change runs onDim
  // again. A screen dimmed since a restore takes the details as they are.
  private handleDisplay(display: DisplayEvent): void {
    if (display.state === 'dimmed') {
      const { updates, burnIn, lowBit } = display
      const known = this.dimDetails
      this.dimDetails = { updates, burnIn, lowBit }
      if (
        this.dimmed &&
        (known === undefined ||
          (known.updates === updates && known.burnIn === burnIn && known.lowBit === lowBit))
      ) {
        return
      }
      this.dimmed = true
      const hook = this.definition.onDim
      if (hook) {
        this.runHook('onDim of the app', () =>
          hook.call(this.definition, this.appContext(this.phase ?? 'active'), {
            updates,
            burnIn,
            lowBit,
          }),
        )
      }
    } else if (this.dimmed) {
      this.dimmed = false
      this.dimDetails = undefined
      const hook = this.definition.onWake
      if (hook) {
        this.runHook('onWake of the app', () =>
          hook.call(this.definition, this.appContext('active')),
        )
      }
    }
  }

  private handlePhase(next: AppPhase): void {
    // A dimmed screen is not active: `active` means the screen is on again,
    // whether or not the shell reported that first.
    if (next === 'active') {
      this.handleDisplay({ state: 'on' })
    }
    const previous = this.phase
    this.phase = next
    if (previous === undefined || previous === next) {
      return
    }
    if (previous === 'active') {
      // The user lowered the wrist or left the app: the launch is over.
      this.launching = false
      this.paused = true
      this.runAppHook('onPause', next)
      this.saveSnapshot()
    } else if (next === 'active' && this.paused) {
      this.paused = false
      this.runAppHook('onResume', next)
    }
  }

  private runAppHook(name: 'onPause' | 'onResume', phase: AppPhase): void {
    const hook = this.definition[name]
    if (!hook) {
      return
    }
    this.runHook(`${name} of the app`, () => hook.call(this.definition, this.appContext(phase)))
  }

  private appContext(phase: AppPhase): AppContext<S, R> {
    const { state, set, getState, navigate, back } = this.contextFor(this.currentFrame().params)
    return { state, phase, set, getState, navigate, back }
  }

  private saveSnapshot(): void {
    if (this.restoreSeconds === undefined || !this.host?.saveSnapshot) {
      return
    }
    let text: string
    try {
      text = encodeSnapshot(this.store.get(), this.stack, this.restoreSeconds, this.dimmed)
    } catch (error) {
      if (!this.saveFailureReported) {
        this.saveFailureReported = true
        reportError(error, 'saving the app snapshot')
      }
      return
    }
    this.host.saveSnapshot(text, this.restoreSeconds)
  }

  stop(): void {
    this.unsubscribeStore?.()
    this.unsubscribeActions?.()
    this.unsubscribeLifecycle?.()
    this.unsubscribeLifecycle = undefined
    this.unsubscribeDisplay?.()
    this.unsubscribeDisplay = undefined
    this.unsubscribeOpen?.()
    this.unsubscribeTheme?.()
    this.registries.clear()
    this.lastSent = undefined
    this.scheduler.reset()
    for (const unsub of this.readUnsubs) {
      unsub()
    }
    this.readUnsubs = []
    for (const unsub of this.devtoolsUnsubs) {
      unsub()
    }
    this.devtoolsUnsubs = []
    this.lastRender = undefined
    this.lastState = undefined
    this.host = undefined
  }

  /**
   * Push a screen onto the navigation stack, optionally with route params,
   * from outside a screen; typed against the app's routes map like the
   * `navigate` of a screen's context.
   */
  navigate<K extends keyof R & string>(...args: NavigateArgs<R, K>): void {
    const [screenId, params] = args as unknown as [string, RouteParams | undefined]
    this.go(screenId, params ?? {})
  }

  private go(screenId: string, params: RouteParams): void {
    const frame = this.resolve({ screenId, params }, true)
    if (frame) {
      this.stack.push(frame)
      if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
        this.emitNavigation('push')
      }
      this.render()
      // onEnter loads the screen's data. The render asked for above waits for
      // the end of the action or of the turn, so what onEnter sets before it
      // returns is drawn with the screen; what it sets later renders again.
      this.runScreenHook('onEnter', frame)
    }
  }

  // The frame that entering `frame` leads to: the entry guard sees the
  // target's params and can refuse (undefined) or redirect, before anything
  // is pushed. An unknown screen or a redirect loop throws. `navigating`:
  // navigate's own path, which tells the developer tools of a refusal and
  // of each redirect. `chain` is the screen ids visited so far.
  private resolve(
    frame: StackFrame,
    navigating: boolean,
    chain: string[] = [],
  ): StackFrame | undefined {
    const { screenId, params } = frame
    if (!(this.definition.screens as Record<string, unknown>)[screenId]) {
      throw new Error(`Unknown screen "${screenId}"`)
    }
    const verdict = this.guardVerdict(screenId, params)
    if (verdict === false) {
      if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true && navigating) {
        this.emitNavigation('blocked')
      }
      return undefined
    }
    if (verdict && typeof verdict === 'object') {
      const next = [...chain, screenId]
      if (next.length > MAX_REDIRECTS) {
        throw new Error(
          `Guard redirect loop: more than ${MAX_REDIRECTS} redirects (${next.join(' -> ')} -> ${verdict.redirect})`,
        )
      }
      if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true && navigating) {
        this.emitNavigation('redirect')
      }
      return this.resolve(
        { screenId: verdict.redirect, params: verdict.params ?? {} },
        navigating,
        next,
      )
    }
    return frame
  }

  back(): void {
    if (this.stack.length > 1) {
      // The leaving screen's onLeave runs with its own context, before the
      // pop. The pop happens whether or not it throws, as the shell has
      // already left the screen.
      this.runScreenHook('onLeave', this.currentFrame())
      this.stack.pop()
      if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
        this.emitNavigation('back')
      }
      this.render()
    }
  }

  /**
   * Open the app at a screen from app code, as a request from outside does:
   * the screen must declare `open`, which checks the params, `onOpen` runs,
   * then the guard. The screen is pushed; when the top screen is already
   * the target, it stays with equal params and is replaced with other
   * params. For a place that a phone message or a plugin event names.
   * Returns what became of the request; never throws.
   */
  open(request: OpenPlace<R> & { detail?: Record<string, unknown> }): OpenOutcome {
    return this.openFrom({ ...request, v: OPEN_REQUEST_VERSION, source: 'script' }, false)
  }

  // Asks the host for the request the shell holds. One that arrives while
  // this host is still the app's is opened, as a launch request while the
  // launch lasts.
  private pullOpen(host: UiHost, opens: OpenSource): void {
    opens.takeOpen?.().then(
      raw => {
        if (raw !== undefined && raw !== null && this.host === host) {
          this.openFrom(raw, !!this.launching)
        }
      },
      () => undefined,
    )
  }

  // One request: the checks (a dropped request leaves one warning line),
  // then onOpen, then the target's guard with its redirects (an unknown
  // screen or a redirect loop is reported and refuses), then its place on
  // the stack.
  private openFrom(raw: unknown, launch: boolean, start = false): OpenOutcome {
    const screens = this.definition.screens as Record<string, unknown>
    const checked = checkOpenRequest(raw, screens)
    let outcome: OpenOutcome = 'dropped'
    let place: StackFrame | undefined
    let target: StackFrame | undefined
    if ('dropped' in checked) {
      // eslint-disable-next-line no-console -- the one line a dropped request leaves
      console.warn(droppedLine(checked.dropped, checked.source, checked.route))
    } else {
      const request: CheckedRequest = checked.request
      const hook = this.definition.onOpen
      const context = 'onOpen of the app'
      const verdict = hook
        ? this.decide(context, 'onOpen returned a promise; it decides synchronously', () =>
            hook.call(
              this.definition,
              { ...request, launch } as unknown as OpenRequest<R>,
              this.contextFor({}),
            ),
          )
        : true
      outcome = 'ignored'
      if (isRecord(verdict) || (verdict !== false && request.route !== undefined)) {
        // The place onOpen chose, or the request's own.
        const { route, params } = isRecord(verdict) ? verdict : request
        if (typeof route === 'string' && has(screens, route)) {
          place = { screenId: route, params: (params ?? {}) as RouteParams }
          try {
            target = this.resolve(place, false)
          } catch (error) {
            reportError(error, 'opening the app at a screen')
          }
          outcome = this.place(target, launch, start)
        } else {
          reportError(new Error(`Unknown screen "${String(route)}"`), context)
        }
      }
    }
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      // The navigation event of the request. The event of a request offered
      // at start waits for the developer tools' first picture of the app.
      const from = 'request' in checked ? checked.request : checked
      const redirected = target !== undefined && target !== place
      const emit = () => emitDevtools(openEvent(this.stack, from, outcome, redirected))
      if (this.devtoolsUnsubs.length === 0) {
        this.heldOpen = emit
      } else {
        emit()
      }
    }
    return outcome
  }

  // Puts the target of a request on the stack. While the app runs it is
  // pushed; a top screen of the same route stays with equal params and is
  // replaced with other params. A launch request leaves the stack home and
  // the target, or home alone when a guard refused: the screens above home
  // are left from the top, and a stack that is already that stays. Before
  // the first render (`start`) nothing has been entered or drawn, and start
  // does both.
  private place(target: StackFrame | undefined, launch: boolean, start: boolean): OpenOutcome {
    const stack = this.stack
    // The same screen with equal params: frames compared as JSON.
    const same = (frame: StackFrame): boolean => sortedJson(frame) === sortedJson(target)
    if (launch && stack.length === 2 && same(stack[1])) {
      return 'unchanged'
    }
    let left = start
    while (launch && stack.length > 1) {
      left = true
      this.runScreenHook('onLeave', this.currentFrame())
      stack.pop()
    }
    const top = this.currentFrame()
    const replace = top.screenId === target?.screenId
    const enter = target !== undefined && !same(top)
    if (enter) {
      if (replace) {
        if (!start) {
          this.runScreenHook('onLeave', top)
        }
        stack.pop()
      }
      stack.push(target)
    }
    if (!start && (enter || left)) {
      if (launch && stack.length > 1) {
        // home below the target, for back, and no restored scroll position above it.
        this.seedLevels({ scroll: 'drop' })
      }
      this.render()
      if (enter) {
        this.runScreenHook('onEnter', target)
      }
    }
    return !target
      ? 'refused'
      : !enter
        ? left
          ? 'opened'
          : 'unchanged'
        : replace && !launch
          ? 'replaced'
          : 'opened'
  }

  /**
   * Merge state from outside a screen handler and re-render — for async
   * sources like sensor streams, timers, and fetch. The render runs once the
   * code that called it has returned, and draws every change made until
   * then. Takes the changed keys, or a function of the current state that
   * returns them. Inside a screen use the `set` from its context; this is
   * the same store, reachable anywhere.
   */
  setState(update: StateUpdate<S>): void {
    this.store.set(update)
  }

  /** The current app state. */
  getState(): Readonly<S> {
    return this.store.get()
  }

  /** Current screen id (top of the navigation stack). */
  currentScreen(): string {
    return this.currentFrame().screenId
  }

  private currentFrame(): StackFrame {
    return this.stack[this.stack.length - 1]
  }

  /** Normalize a screen (bare fn or object) to its definition form. */
  private screenDef(screenId: string): ScreenDefinition<S, R, keyof R> {
    const screens = this.definition.screens as unknown as Record<string, Screen<S, R, keyof R>>
    const screen = screens[screenId]
    return typeof screen === 'function' ? { render: screen } : screen
  }

  // The routes generic is enforced at the authoring boundary (the screens
  // object); the engine runs on string ids, so context is built loosely and
  // presented at the screen's typed shape. `params` is passed in so a guard
  // can see the target screen's params before it is pushed.
  private contextFor(params: RouteParams): ScreenContext<S, R, keyof R> {
    const navigate = ((screenId: string, next?: RouteParams) =>
      this.go(screenId, next ?? {})) as NavigateFn<R>
    return {
      state: this.store.get(),
      params: params as Readonly<ParamsOf<R, keyof R>>,
      set: update => this.store.set(update),
      getState: () => this.store.get(),
      navigate,
      back: () => this.back(),
    }
  }

  // Ask for a render; the scheduler decides when it runs.
  private render(): void {
    if (this.host) {
      this.scheduler.request()
    }
  }

  // One pass of a render: run the current screen's function and serialize
  // its tree. Where the screen sits is read before the function runs: when
  // the function navigates, the scheduler discards this pass and the next
  // one draws the screen it went to.
  private buildRender(): BuiltRender | undefined {
    const started = typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true ? Date.now() : 0
    const frame = this.currentFrame()
    const depth = this.stack.length - 1
    const screenId = frame.screenId
    const registry = new HandlerRegistry()
    let screen: ScreenNode
    let text: string
    let reads: RenderRead[]
    // Track what the screen reads from state sources, then subscribe to
    // exactly those sources, so that only a change of a value it read
    // re-renders this screen.
    beginReads()
    try {
      const authored = this.screenDef(screenId).render(this.contextFor(frame.params))
      screen = serializeScreen(authored, registry)
      // The payload as the shell would get it, with renderId 0 in place of
      // its id, so two renders of the same tree compare equal.
      text = JSON.stringify(renderPayload(screen, depth > 0, 0, depth))
    } catch (error) {
      // Keep what is on screen (and its handlers) and report the failure,
      // whether the screen function threw or its tree cannot be sent.
      reportError(error, `render of screen "${screenId}"`)
      return undefined
    } finally {
      reads = endReads()
    }
    return { screenId, frame, depth, screen, text, registry, reads, started }
  }

  // Send the last pass of a render, unless the shell already shows the same
  // payload: then the id of that payload stays, and the new handler table is
  // filed under it, so a tap on the unchanged tree still runs.
  private commitRender(built: BuiltRender): void {
    const host = this.host
    if (!host) {
      return
    }
    // Before the check below: a render that sends nothing still read the
    // values that later writes are compared with.
    this.resubscribe(built.reads)
    const entry = { registry: built.registry, frame: built.frame }
    if (this.lastSent && this.lastSent.text === built.text) {
      this.registries.set(this.lastSent.renderId, entry)
      return
    }
    // Each sent render gets its own handler table; native echoes the renderId
    // back so an action is dispatched against the tree it was tapped on.
    const renderId = ++this.renderCount
    this.registries.set(renderId, entry)
    this.registries.delete(renderId - RENDER_HISTORY)
    this.lastSent = { text: built.text, renderId }
    const payload = renderPayload(built.screen, built.depth > 0, renderId, built.depth)
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      this.lastRender = {
        type: 'render',
        screenId: built.screenId,
        renderId,
        depth: built.depth,
        payload,
        durationMs: Date.now() - built.started,
        bytes: JSON.stringify(payload).length,
      }
    }
    host.render(payload)
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      if (this.lastRender) {
        emitDevtools(this.lastRender)
      }
    }
  }

  private emitNavigation(reason: 'push' | 'back' | 'redirect' | 'blocked' | 'snapshot'): void {
    // Development builds only; a release bundle keeps an empty method.
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      emitDevtools({
        type: 'navigation',
        stack: this.stack.map(frame => ({ screenId: frame.screenId, params: frame.params })),
        reason,
      })
    }
  }

  private emitState(): void {
    // Development builds only; a release bundle keeps an empty method.
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      const next = this.store.get()
      const previous = this.lastState as Record<string, unknown> | undefined
      const current = next as Record<string, unknown>
      const changedKeys = Object.keys(current).filter(
        key => previous === undefined || !Object.is(previous[key], current[key]),
      )
      this.lastState = next
      emitDevtools({ type: 'state', scope: 'app', state: next, changedKeys })
    }
  }

  private emitSnapshot(): void {
    // Development builds only; a release bundle keeps an empty method.
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      emitDevtools({
        type: 'hello',
        platform: getPlatform(),
        protocolVersion: DEVTOOLS_PROTOCOL_VERSION,
        schemaVersion: SCHEMA_VERSION,
      })
      this.emitNavigation('snapshot')
      const state = this.store.get()
      emitDevtools({ type: 'state', scope: 'app', state, changedKeys: Object.keys(state) })
      for (const [name, source] of Array.from(stateSlot().s.entries())) {
        const current = source.getState()
        emitDevtools({
          type: 'state',
          scope: 'store',
          store: name,
          state: current,
          changedKeys: Object.keys(current),
        })
      }
      if (this.lastRender) {
        emitDevtools(this.lastRender)
      }
    }
  }

  // Dev builds only (a release bundle keeps an empty method): announce the
  // app, forward store changes, and accept commands from tools until stop().
  private startDevtools(): void {
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      this.lastState = this.store.get()
      // The whole starting picture, not only the greeting: a tool that reads
      // the event buffer later sees the stack and the state without asking.
      this.emitSnapshot()
      const held = this.heldOpen
      this.heldOpen = undefined
      // Named state sources: their changes, and patches from the tools.
      const { s: sources, o: observers } = stateSlot()
      const observer = (change: SourceChange): void =>
        emitDevtools({
          type: 'state',
          scope: 'store',
          store: change.name,
          state: change.state,
          changedKeys: change.changedKeys,
        })
      observers.add(observer)
      this.devtoolsUnsubs = [
        () => {
          observers.delete(observer)
        },
        onDevtoolsCommand('dispatchAction', command =>
          this.dispatch({
            handlerId: command.handlerId,
            value: command.value as string | undefined,
            renderId: command.renderId,
          }),
        ),
        onDevtoolsCommand('setState', command => this.setState(command.partial as Partial<S>)),
        onDevtoolsCommand('patchStore', command => {
          const target = sources.get(command.store)
          if (!target) {
            throw new Error(`Unknown store "${command.store}"`)
          }
          target.setState(command.partial)
        }),
        onDevtoolsCommand('navigate', command => {
          if (command.open) {
            this.openFrom(
              {
                v: OPEN_REQUEST_VERSION,
                source: 'devtools',
                route: command.screenId,
                params: command.params ?? {},
                detail: command.open.detail ?? {},
              },
              false,
            )
            return
          }
          this.go(command.screenId, (command.params ?? {}) as RouteParams)
        }),
        onDevtoolsCommand('back', () => this.back()),
        onDevtoolsCommand('setTheme', command => defineTheme(command.theme as GlanceTheme)),
        onDevtoolsCommand('requestSnapshot', () => this.emitSnapshot()),
      ]
      held?.()
    }
  }

  // A write to a source the screen read renders it again when a value the
  // last render read differs now, or when the comparison throws. During a
  // render every write to such a source renders again: the pass that runs
  // may have read a value the write replaces, even when the write puts back
  // the value the last render read. A collection is open only during a
  // render, so `changed()` never runs inside one.
  private resubscribe(reads: RenderRead[]): void {
    for (const unsub of this.readUnsubs) {
      unsub()
    }
    this.readUnsubs = reads.map(read =>
      read.subscribe(() => {
        let changed = true
        try {
          changed = this.scheduler.isRendering() || read.changed()
        } catch {
          // A comparison that throws counts as a change.
        }
        if (changed) {
          this.render()
        }
      }),
    )
  }

  private dispatch(action: ActionPayload): void {
    // A user action ends the launch: a request from now on opens over what
    // the user sees.
    this.launching = false
    // Renders caused by the handler are sent once, when it returns.
    this.scheduler.runAction(() => this.run(action))
  }

  private traceAction(action: ActionPayload, outcome: ActionOutcome, startedAt?: number): void {
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      emitDevtools({
        type: 'action',
        handlerId: action.handlerId,
        value: action.value,
        renderId: action.renderId,
        outcome,
        ...(startedAt === undefined ? {} : { startedAt }),
      })
    }
  }

  private run(action: ActionPayload): void {
    if (action.handlerId === BACK_ACTION) {
      this.traceAction(action, 'back')
      const leaving = this.currentFrame().screenId
      try {
        this.back()
      } catch (error) {
        reportError(error, `back from screen "${leaving}"`)
      }
      return
    }
    // An action names the render it came from; one without a renderId has no
    // handler table to act on and is dropped as stale.
    const rendered =
      action.renderId === undefined ? undefined : this.registries.get(action.renderId)
    // An action from a screen that is no longer on top is dropped: the second
    // tap of a double-tap would otherwise repeat a navigation from the screen
    // it just left.
    if (!rendered) {
      this.traceAction(action, 'dropped-stale')
      return
    }
    if (rendered.frame !== this.currentFrame()) {
      this.traceAction(action, 'dropped-screen')
      return
    }
    const screenId = this.currentFrame().screenId
    let outcome: ActionOutcome = 'handled'
    let startedAt: number | undefined
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      startedAt = Date.now()
    }
    try {
      if (
        !rendered.registry.dispatch(
          action.handlerId,
          action.value,
          `handler on screen "${screenId}"`,
        )
      ) {
        outcome = 'unknown-handler'
      }
    } catch (error) {
      outcome = 'error'
      reportError(error, `handler on screen "${screenId}"`)
    }
    this.traceAction(action, outcome, startedAt)
  }
}

/** Define a wear.js app. Call `.start()` from your entry file. */
export function defineApp<S extends object, R extends RoutesBase = DefaultRoutes>(
  definition: AppDefinition<S, R>,
): WearApp<S, R> {
  return new WearApp(definition)
}

/* Dev fallback host: logs payloads so `node app/app.js` runs anywhere. */
const consoleHost = (): UiHost => ({
  render: payload => {
    // eslint-disable-next-line no-console -- the payload is what this host shows
    console.log(JSON.stringify(payload, null, 2))
  },
  onAction: () => () => undefined,
})
