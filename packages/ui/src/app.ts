import {
  devtoolsEnabled,
  emitDevtools,
  getBridge,
  getPlatform,
  isWatch,
  onDevtoolsCommand,
  reportError,
} from '@wearjs/core'
import { DEVTOOLS_PROTOCOL_VERSION, type ActionOutcome } from '@wearjs/core/devtools'
import { beginCollect, endCollect, getNamedStores, observeStores } from '@wearjs/wearx'
import type { AuthoredScreen } from './builders'
import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import {
  BACK_ACTION,
  SCHEMA_VERSION,
  type ActionPayload,
  type GlanceTheme,
  type RenderPayload,
} from './schema/nodes'
import { Store } from './store'
import { defineTheme, onThemeChange } from './theme'

// How many past renders keep their handler tables, so a tap on a tree that is
// one or two renders behind still reaches the handler it was drawn from.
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

/** What a screen function receives. */
export interface ScreenContext<S extends object, R = DefaultRoutes, K extends keyof R = keyof R> {
  state: Readonly<S>
  /**
   * Route params passed to this screen by the `navigate` that pushed it —
   * `{}` at the root and whenever a screen is entered without params. Restored
   * from the stack frame on back, so a screen sees the same params each visit.
   */
  params: Readonly<ParamsOf<R, K>>
  /** Merge state; triggers a re-render of the current screen. */
  set(partial: Partial<S>): void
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
 * covered.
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
  const bridge = getBridge(getPlatform())
  return {
    render: payload => {
      void bridge.call('Ui', 'render', payload)
    },
    onAction: listener => {
      const handle = bridge.addListener('Ui', 'action', data => {
        listener(data as ActionPayload)
      })
      return () => handle.remove()
    },
  }
}

export class WearApp<S extends object, R extends RoutesBase = DefaultRoutes> {
  private store: Store<S>
  private stack: StackFrame[] = [{ screenId: 'home', params: {} }]
  // Handler tables of the most recent renders, oldest first, keyed by renderId.
  private registries = new Map<number, { registry: HandlerRegistry; frame: StackFrame }>()
  private renderCount = 0
  // > 0 while a native action is being dispatched: renders are deferred and
  // flushed once, when the handler returns.
  private actionDepth = 0
  // Identifies the dispatch in progress to the timer that checks it ended.
  private dispatchCount = 0
  private renderPending = false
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

  constructor(private definition: AppDefinition<S, R>) {
    this.store = new Store(definition.state)
  }

  /** Start rendering. Uses the native bridge on watches unless a host is injected. */
  start(host?: UiHost): void {
    if (this.host) {
      return
    }
    this.host = host ?? (isWatch() ? bridgeHost() : (injectedHost() ?? consoleHost()))
    this.unsubscribeStore = this.store.subscribe(() => {
      if (devtoolsEnabled()) {
        this.emitState()
      }
      this.render()
    })
    this.unsubscribeTheme = onThemeChange(() => this.render())
    this.unsubscribeActions = this.host.onAction(action => this.dispatch(action))
    if (devtoolsEnabled()) {
      this.startDevtools()
    }
    this.render()
    // home is entered on start, symmetric with a pushed screen's onEnter.
    this.screenDef(this.currentFrame().screenId).onEnter?.(this.context())
  }

  stop(): void {
    this.unsubscribeStore?.()
    this.unsubscribeActions?.()
    this.unsubscribeTheme?.()
    this.registries.clear()
    this.renderPending = false
    this.actionDepth = 0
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

  navigate(screenId: string, params: RouteParams = {}): void {
    this.enter(screenId, params, [])
  }

  // `chain` is the screen ids visited so far through guard redirects.
  private enter(screenId: string, params: RouteParams, chain: string[]): void {
    if (!(this.definition.screens as Record<string, unknown>)[screenId]) {
      throw new Error(`Unknown screen "${screenId}"`)
    }
    const def = this.screenDef(screenId)
    // The entry guard sees the target's params and can block or redirect
    // before anything is pushed.
    if (def.canEnter) {
      const verdict = def.canEnter(this.contextFor(params))
      if (verdict === false) {
        if (devtoolsEnabled()) {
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
        if (devtoolsEnabled()) {
          this.emitNavigation('redirect')
        }
        this.enter(verdict.redirect, verdict.params ?? {}, next)
        return
      }
    }
    this.stack.push({ screenId, params })
    if (devtoolsEnabled()) {
      this.emitNavigation('push')
    }
    this.render()
    // Render first so the screen shows immediately, then let onEnter load its
    // data (a set() inside re-renders through the store subscription).
    def.onEnter?.(this.context())
  }

  back(): void {
    if (this.stack.length > 1) {
      // The leaving screen's onLeave runs with its own context, before the pop.
      const leaving = this.currentFrame()
      this.screenDef(leaving.screenId).onLeave?.(this.context())
      this.stack.pop()
      if (devtoolsEnabled()) {
        this.emitNavigation('back')
      }
      this.render()
    }
  }

  /**
   * Merge state from outside a screen handler and re-render — for async
   * sources like sensor streams, timers, and fetch. Inside a screen use the
   * `set` from its context; this is the same store, reachable anywhere.
   */
  setState(partial: Partial<S>): void {
    this.store.set(partial)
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

  private context(): ScreenContext<S, R, keyof R> {
    return this.contextFor(this.currentFrame().params)
  }

  // The routes generic is enforced at the authoring boundary (the screens
  // object); the engine runs on string ids, so context is built loosely and
  // presented at the screen's typed shape. `params` is passed in so a guard
  // can see the target screen's params before it is pushed.
  private contextFor(params: RouteParams): ScreenContext<S, R, keyof R> {
    const navigate = ((screenId: string, next?: RouteParams) =>
      this.navigate(screenId, next ?? {})) as NavigateFn<R>
    return {
      state: this.store.get(),
      params: params as Readonly<ParamsOf<R, keyof R>>,
      set: partial => this.store.set(partial),
      navigate,
      back: () => this.back(),
    }
  }

  private render(): void {
    if (!this.host) {
      return
    }
    if (this.actionDepth > 0) {
      this.renderPending = true
      return
    }
    const started = devtoolsEnabled() ? Date.now() : 0
    const screenId = this.currentFrame().screenId
    const screenFn = this.screenDef(screenId).render
    const registry = new HandlerRegistry()
    let authored: AuthoredScreen
    let stores: ReturnType<typeof endCollect>
    // Track which wearx stores the screen reads, then subscribe to exactly
    // those so an unrelated store's change never re-renders this screen.
    beginCollect()
    try {
      authored = screenFn(this.context())
    } catch (error) {
      // Keep what is on screen (and its handlers) and report the failure.
      reportError(error, `render of screen "${screenId}"`)
      return
    } finally {
      stores = endCollect()
    }
    this.resubscribeWearx(stores)
    const screen = serializeScreen(authored, registry)
    // Each render gets its own handler table; native echoes the renderId back
    // so an action is dispatched against the tree it was tapped on.
    const renderId = ++this.renderCount
    this.registries.set(renderId, { registry, frame: this.currentFrame() })
    this.registries.delete(renderId - RENDER_HISTORY)
    const payload = renderPayload(screen, this.stack.length > 1, renderId, this.stack.length - 1)
    if (devtoolsEnabled()) {
      this.lastRender = {
        type: 'render',
        screenId,
        renderId,
        depth: this.stack.length - 1,
        payload,
        durationMs: Date.now() - started,
        bytes: JSON.stringify(payload).length,
      }
    }
    this.host.render(payload)
    if (this.lastRender) {
      emitDevtools(this.lastRender)
    }
  }

  private emitNavigation(reason: 'push' | 'back' | 'redirect' | 'blocked' | 'snapshot'): void {
    emitDevtools({
      type: 'navigation',
      stack: this.stack.map(frame => ({ screenId: frame.screenId, params: frame.params })),
      reason,
    })
  }

  private emitState(): void {
    const next = this.store.get()
    const previous = this.lastState as Record<string, unknown> | undefined
    const current = next as Record<string, unknown>
    const changedKeys = Object.keys(current).filter(
      key => previous === undefined || !Object.is(previous[key], current[key]),
    )
    this.lastState = next
    emitDevtools({ type: 'state', scope: 'app', state: next, changedKeys })
  }

  private emitSnapshot(): void {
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

  // Dev builds only: announce the app, forward store changes, and accept
  // commands from tools until stop().
  private startDevtools(): void {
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
        this.navigate(command.screenId, (command.params ?? {}) as RouteParams),
      ),
      onDevtoolsCommand('back', () => this.back()),
      onDevtoolsCommand('setTheme', command => defineTheme(command.theme as GlanceTheme)),
      onDevtoolsCommand('requestSnapshot', () => this.emitSnapshot()),
    ]
  }

  private resubscribeWearx(stores: { subscribe(listener: () => void): () => void }[]): void {
    for (const unsub of this.wearxUnsubs) {
      unsub()
    }
    this.wearxUnsubs = stores.map(store => store.subscribe(() => this.render()))
  }

  private dispatch(action: ActionPayload): void {
    // An engine that stops a handler at its execution limit unwinds without
    // running `finally` blocks, so the depth raised below would stay raised
    // and every later render would wait for a dispatch that never ends. An
    // action never arrives inside another one, so a raised depth here is
    // such a leftover.
    if (this.actionDepth > 0) {
      this.recoverFromStoppedHandler()
    }
    const token = ++this.dispatchCount
    // The same leftover, noticed as soon as the engine is free again: a timer
    // cannot fire while a handler runs, so if it finds this dispatch still
    // open, the handler never returned.
    const watch =
      typeof setTimeout === 'function'
        ? setTimeout(() => {
            if (this.actionDepth > 0 && this.dispatchCount === token) {
              this.recoverFromStoppedHandler()
            }
          }, 0)
        : undefined
    // Renders caused by the handler are deferred and sent once at the end.
    this.actionDepth++
    try {
      this.run(action)
    } finally {
      this.actionDepth--
      if (watch !== undefined) {
        clearTimeout(watch)
      }
      if (this.actionDepth === 0 && this.renderPending) {
        this.renderPending = false
        this.render()
      }
    }
  }

  /** Close a dispatch whose handler the engine stopped, and show the state it left. */
  private recoverFromStoppedHandler(): void {
    this.actionDepth = 0
    reportError(
      new Error('a handler did not return; the engine stopped it at its execution limit'),
      `handler on screen "${this.currentFrame().screenId}"`,
    )
    if (this.renderPending) {
      this.renderPending = false
      this.render()
    }
  }

  private traceAction(action: ActionPayload, outcome: ActionOutcome): void {
    if (devtoolsEnabled()) {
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
      this.back()
      return
    }
    const rendered =
      action.renderId === undefined
        ? this.registries.get(this.renderCount)
        : this.registries.get(action.renderId)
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
      if (!rendered.registry.dispatch(action.handlerId, action.value)) {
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
