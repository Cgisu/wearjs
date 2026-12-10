import {
  emitDevtools,
  getBridge,
  getPlatform,
  isWatch,
  onDevtoolsCommand,
  reportError,
} from '@wearjs/core'
import { DEVTOOLS_PROTOCOL_VERSION, type ActionOutcome } from '@wearjs/core/devtools'
import {
  beginCollect,
  endCollect,
  getNamedStores,
  observeStores,
  type StoreReads,
} from '@wearjs/wearx'
import type { AuthoredScreen } from './builders'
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
  readSnapshot,
  restoreWindow,
  takeSnapshot,
  type RestoreOptions,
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
type ParamsOf<R, K extends keyof R> = RouteParams extends R[K]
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
  /** What the screen function read from wearx stores, per store. */
  reads: StoreReads[]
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
  /** Hand over the render payloads of the screens below the top one before the first render of a restored stack. */
  seedLevels?(payloads: RenderPayload[]): void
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

const bridgeHost = (): UiHost => {
  const bridge = getBridge()
  return {
    render: payload => {
      bridge.call('Ui', 'render', payload).catch((error: unknown) => {
        reportError(error, `drawing render ${String(payload.renderId)}`)
      })
    },
    onAction: listener => {
      const handle = bridge.addListener('Ui', 'action', data => {
        listener(data as ActionPayload)
      })
      return () => handle.remove()
    },
    onLifecycle: listener => {
      const handle = bridge.addListener('Ui', 'lifecycle', data => {
        const phase = (data as { phase?: unknown } | undefined)?.phase
        if (isPhase(phase)) {
          listener(phase)
        }
      })
      return () => handle.remove()
    },
    onDisplay: listener => {
      const handle = bridge.addListener('Ui', 'display', data => {
        const display = displayEvent(data)
        if (display) {
          listener(display)
        }
      })
      return () => handle.remove()
    },
    saveSnapshot: (snapshot, maxAgeSeconds) => {
      bridge.call('Ui', 'saveSnapshot', { snapshot, maxAgeSeconds }).catch((error: unknown) => {
        reportError(error, 'saving the app snapshot')
      })
    },
    seedLevels: payloads => {
      bridge.call('Ui', 'seedLevels', { levels: payloads }).catch((error: unknown) => {
        reportError(error, 'restoring the navigation stack')
      })
    },
  }
}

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
  // Re-subscribed each render to exactly the wearx stores the screen read.
  private wearxUnsubs: (() => void)[] = []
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

  constructor(private definition: AppDefinition<S, R>) {
    this.store = new Store(definition.state)
    this.restoreSeconds = restoreWindow(definition.restore)
  }

  /** Start rendering. Uses the native bridge on watches unless a host is injected. */
  start(host?: UiHost): void {
    if (this.host) {
      return
    }
    this.host = host ?? (isWatch() ? bridgeHost() : (injectedHost() ?? consoleHost()))
    this.phase = undefined
    this.paused = false
    this.dimmed = false
    this.dimDetails = undefined
    // Read before anything renders, so the first render is the restored screen.
    const restored = this.takeRestored()
    this.unsubscribeStore = this.store.subscribe(() => {
      if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
        this.emitState()
      }
      this.render()
    })
    this.unsubscribeTheme = onThemeChange(() => this.render())
    this.unsubscribeActions = this.host.onAction(action => this.dispatch(action))
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      this.startDevtools()
    }
    this.unsubscribeDisplay = this.host.onDisplay?.(display => this.handleDisplay(display))
    this.unsubscribeLifecycle = this.host.onLifecycle?.(phase => this.handlePhase(phase))
    if (restored) {
      this.seedLevels()
    }
    // The first render is sent before start returns.
    this.scheduler.renderNow()
    if (restored) {
      // What an onEnter started did not survive the process: run each again,
      // from the bottom of the stack to the top, with its own frame's context.
      for (const frame of [...this.stack]) {
        this.runScreenHook('onEnter', frame)
      }
      return
    }
    // home is entered on start, symmetric with a pushed screen's onEnter.
    this.runScreenHook('onEnter', this.currentFrame())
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
    if (!def.canEnter) {
      return true
    }
    const context = `canEnter of screen "${screenId}"`
    let verdict: GuardResult<R>
    try {
      verdict = def.canEnter(this.contextFor(params))
    } catch (error) {
      reportError(error, context)
      return false
    }
    if (isThenable(verdict)) {
      reportRejection(verdict, context)
      reportError(new Error('a guard returned a promise; canEnter decides synchronously'), context)
      return false
    }
    return verdict
  }

  // The snapshot a shell left in `__WEAR_RESTORE__`, applied when it fits this
  // app. The global is always cleared: it is good for one start.
  private takeRestored(): boolean {
    const snapshot = takeSnapshot()
    if (this.restoreSeconds === undefined) {
      return false
    }
    const restored = readSnapshot(
      snapshot,
      this.definition.screens as Record<string, unknown>,
      this.definition.state as Record<string, unknown>,
    )
    if (!restored) {
      return false
    }
    const stack = restored.stack
    this.store.set(restored.state as Partial<S>)
    // The app saw onDim before this snapshot: it hears onWake once the screen is on.
    this.dimmed = restored.dimmed
    // Guards run again, since what they read may not be in the snapshot (a
    // wearx store, for one). The stack ends below the first screen whose
    // guard refuses or redirects.
    this.stack = [stack[0]]
    for (const frame of stack.slice(1)) {
      const verdict = this.guardVerdict(frame.screenId, frame.params)
      if (verdict === false || (verdict && typeof verdict === 'object')) {
        break
      }
      this.stack.push(frame)
    }
    return true
  }

  // The screens below the top, drawn without handlers, so the shell can keep
  // them for back and swipe-back without showing them.
  private seedLevels(): void {
    if (this.stack.length < 2 || !this.host?.seedLevels) {
      return
    }
    const payloads: RenderPayload[] = []
    for (let depth = 0; depth < this.stack.length - 1; depth++) {
      const frame = this.stack[depth]
      beginCollect()
      try {
        const authored = this.screenDef(frame.screenId).render(this.contextFor(frame.params))
        const screen = serializeScreen(authored, new HandlerRegistry())
        payloads.push(renderPayload(screen, depth > 0, ++this.renderCount, depth))
      } catch (error) {
        reportError(error, `render of screen "${frame.screenId}"`)
        return
      } finally {
        endCollect()
      }
    }
    this.host.seedLevels(payloads)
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
    this.unsubscribeTheme?.()
    this.registries.clear()
    this.lastSent = undefined
    this.scheduler.reset()
    for (const unsub of this.wearxUnsubs) {
      unsub()
    }
    this.wearxUnsubs = []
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
    this.enter(screenId, params, [])
  }

  // `chain` is the screen ids visited so far through guard redirects.
  private enter(screenId: string, params: RouteParams, chain: string[]): void {
    if (!(this.definition.screens as Record<string, unknown>)[screenId]) {
      throw new Error(`Unknown screen "${screenId}"`)
    }
    // The entry guard sees the target's params and can block or redirect
    // before anything is pushed.
    const verdict = this.guardVerdict(screenId, params)
    if (verdict === false) {
      if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
        this.emitNavigation('blocked')
      }
      return
    }
    if (verdict && typeof verdict === 'object') {
      const next = [...chain, screenId]
      if (next.length > MAX_REDIRECTS) {
        throw new Error(
          `Guard redirect loop: more than ${MAX_REDIRECTS} redirects (${next.join(' -> ')} -> ${verdict.redirect})`,
        )
      }
      if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
        this.emitNavigation('redirect')
      }
      this.enter(verdict.redirect, verdict.params ?? {}, next)
      return
    }
    const frame = { screenId, params }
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
    let reads: StoreReads[]
    // Track what the screen reads from wearx stores, then subscribe to
    // exactly those stores, so that only a change of a value it read
    // re-renders this screen.
    beginCollect()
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
      reads = endCollect()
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
    this.resubscribeWearx(built.reads)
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
      for (const { name, store } of getNamedStores()) {
        const current = store.getState()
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
      this.devtoolsUnsubs = [
        observeStores(change =>
          emitDevtools({
            type: 'state',
            scope: 'store',
            store: change.name,
            state: change.state,
            changedKeys: change.changedKeys,
          }),
        ),
        onDevtoolsCommand('dispatchAction', command =>
          this.dispatch({
            handlerId: command.handlerId,
            value: command.value as string | undefined,
            renderId: command.renderId,
          }),
        ),
        onDevtoolsCommand('setState', command => this.setState(command.partial as Partial<S>)),
        onDevtoolsCommand('patchStore', command => {
          const target = getNamedStores().find(entry => entry.name === command.store)
          if (!target) {
            throw new Error(`Unknown store "${command.store}"`)
          }
          target.store.setState(command.partial)
        }),
        onDevtoolsCommand('navigate', command =>
          this.go(command.screenId, (command.params ?? {}) as RouteParams),
        ),
        onDevtoolsCommand('back', () => this.back()),
        onDevtoolsCommand('setTheme', command => defineTheme(command.theme as GlanceTheme)),
        onDevtoolsCommand('requestSnapshot', () => this.emitSnapshot()),
      ]
    }
  }

  // A write to a store the screen read renders it again when a value the
  // last render read differs now. During a render every write to such a
  // store renders again: the pass that runs may have read a value the write
  // replaces, even when the write puts back the value the last render read.
  private resubscribeWearx(reads: StoreReads[]): void {
    for (const unsub of this.wearxUnsubs) {
      unsub()
    }
    this.wearxUnsubs = reads.map(read =>
      read.store.subscribe(() => {
        if (this.scheduler.isRendering() || read.changed()) {
          this.render()
        }
      }),
    )
  }

  private dispatch(action: ActionPayload): void {
    // Renders caused by the handler are sent once, when it returns.
    this.scheduler.runAction(() => this.run(action))
  }

  private traceAction(action: ActionPayload, outcome: ActionOutcome): void {
    if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
      emitDevtools({
        type: 'action',
        handlerId: action.handlerId,
        value: action.value,
        renderId: action.renderId,
        outcome,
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
    this.traceAction(action, outcome)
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
    console.log(JSON.stringify(payload, null, 2))
  },
  onAction: () => () => undefined,
})
