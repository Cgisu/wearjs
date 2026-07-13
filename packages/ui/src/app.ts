import { getBridge, getPlatform, isWatch } from '@wearjs/core'
import { beginCollect, endCollect } from '@wearjs/wearx'
import type { AuthoredScreen } from './builders'
import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import { BACK_ACTION, type ActionPayload, type RenderPayload } from './schema/nodes'
import { Store } from './store'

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
 */
export interface UiHost {
  render(payload: RenderPayload): void
  /** Wire native → JS actions; returns an unsubscribe. */
  onAction(listener: (action: ActionPayload) => void): () => void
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
  private registry = new HandlerRegistry()
  private host?: UiHost
  private unsubscribeStore?: () => void
  private unsubscribeActions?: () => void
  // Re-subscribed each render to exactly the wearx stores the screen read.
  private wearxUnsubs: (() => void)[] = []

  constructor(private definition: AppDefinition<S, R>) {
    this.store = new Store(definition.state)
  }

  /** Start rendering. Uses the native bridge on watches unless a host is injected. */
  start(host?: UiHost): void {
    if (this.host) {
      return
    }
    this.host = host ?? (isWatch() ? bridgeHost() : consoleHost())
    this.unsubscribeStore = this.store.subscribe(() => this.render())
    this.unsubscribeActions = this.host.onAction(action => this.dispatch(action))
    this.render()
    // home is entered on start, symmetric with a pushed screen's onEnter.
    this.screenDef(this.currentFrame().screenId).onEnter?.(this.context())
  }

  stop(): void {
    this.unsubscribeStore?.()
    this.unsubscribeActions?.()
    for (const unsub of this.wearxUnsubs) {
      unsub()
    }
    this.wearxUnsubs = []
    this.host = undefined
  }

  navigate(screenId: string, params: RouteParams = {}): void {
    if (!(this.definition.screens as Record<string, unknown>)[screenId]) {
      throw new Error(`Unknown screen "${screenId}"`)
    }
    const def = this.screenDef(screenId)
    // The entry guard sees the target's params and can block or redirect
    // before anything is pushed.
    if (def.canEnter) {
      const verdict = def.canEnter(this.contextFor(params))
      if (verdict === false) {
        return
      }
      if (verdict && typeof verdict === 'object') {
        this.navigate(verdict.redirect, verdict.params ?? {})
        return
      }
    }
    this.stack.push({ screenId, params })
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
    const screenFn = this.screenDef(this.currentFrame().screenId).render
    // Rebuild the registry per render so stale handler ids cannot fire.
    this.registry = new HandlerRegistry()
    // Track which wearx stores the screen reads, then subscribe to exactly
    // those so an unrelated store's change never re-renders this screen.
    beginCollect()
    const authored = screenFn(this.context())
    this.resubscribeWearx(endCollect())
    const screen = serializeScreen(authored, this.registry)
    this.host.render(renderPayload(screen, this.stack.length > 1))
  }

  private resubscribeWearx(stores: { subscribe(listener: () => void): () => void }[]): void {
    for (const unsub of this.wearxUnsubs) {
      unsub()
    }
    this.wearxUnsubs = stores.map(store => store.subscribe(() => this.render()))
  }

  private dispatch(action: ActionPayload): void {
    if (action.handlerId === BACK_ACTION) {
      this.back()
      return
    }
    this.registry.dispatch(action.handlerId, action.value)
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
