import { getBridge, getPlatform, isWatch } from '@wearjs/core'
import { beginCollect, endCollect } from '@wearjs/wearx'
import type { AuthoredScreen } from './builders'
import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import { BACK_ACTION, type ActionPayload, type RenderPayload } from './schema/nodes'
import { Store } from './store'

/**
 * Route params carried on a navigation stack frame — the data one screen
 * hands the next. Untyped for now; typed routes come with `wear-router`.
 */
export type RouteParams = Record<string, unknown>

/** What a screen function receives. */
export interface ScreenContext<S extends object> {
  state: Readonly<S>
  /**
   * Route params passed to this screen by the `navigate` that pushed it —
   * `{}` at the root and whenever a screen is entered without params. Restored
   * from the stack frame on back, so a screen sees the same params each visit.
   */
  params: Readonly<RouteParams>
  /** Merge state; triggers a re-render of the current screen. */
  set(partial: Partial<S>): void
  /** Push a screen onto the navigation stack, optionally with route params. */
  navigate(screenId: string, params?: RouteParams): void
  /** Pop the navigation stack (no-op at the root). */
  back(): void
}

/** One entry on the navigation stack: which screen, and the params it got. */
interface StackFrame {
  screenId: string
  params: RouteParams
}

export type ScreenFn<S extends object> = (ctx: ScreenContext<S>) => AuthoredScreen

/**
 * A screen with lifecycle hooks. `onEnter` fires when the screen is pushed
 * onto the stack (and once for `home` on start); `onLeave` fires when it is
 * popped off by `back` (including the platform back gesture). Both receive the
 * same context as `render` — use `onEnter` to load the screen's data and
 * `onLeave` to tear down what it started. Returning to a screen via back does
 * not re-fire `onEnter`: it was never left, only covered.
 */
export interface ScreenDefinition<S extends object> {
  render: ScreenFn<S>
  onEnter?(ctx: ScreenContext<S>): void
  onLeave?(ctx: ScreenContext<S>): void
}

/** A screen is a bare render function, or one with lifecycle hooks. */
export type Screen<S extends object> = ScreenFn<S> | ScreenDefinition<S>

export interface AppDefinition<S extends object> {
  /** Initial state. */
  state: S
  /** Screens by id; `home` is required and is the root screen. */
  screens: Record<string, Screen<S>> & { home: Screen<S> }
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

export class WearApp<S extends object> {
  private store: Store<S>
  private stack: StackFrame[] = [{ screenId: 'home', params: {} }]
  private registry = new HandlerRegistry()
  private host?: UiHost
  private unsubscribeStore?: () => void
  private unsubscribeActions?: () => void
  // Re-subscribed each render to exactly the wearx stores the screen read.
  private wearxUnsubs: (() => void)[] = []

  constructor(private definition: AppDefinition<S>) {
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
    if (!this.definition.screens[screenId]) {
      throw new Error(`Unknown screen "${screenId}"`)
    }
    this.stack.push({ screenId, params })
    this.render()
    // Render first so the screen shows immediately, then let onEnter load its
    // data (a set() inside re-renders through the store subscription).
    this.screenDef(screenId).onEnter?.(this.context())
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
  private screenDef(screenId: string): ScreenDefinition<S> {
    const screen = this.definition.screens[screenId]
    return typeof screen === 'function' ? { render: screen } : screen
  }

  private context(): ScreenContext<S> {
    return {
      state: this.store.get(),
      params: this.currentFrame().params,
      set: partial => this.store.set(partial),
      navigate: (screenId, params) => this.navigate(screenId, params),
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
export function defineApp<S extends object>(definition: AppDefinition<S>): WearApp<S> {
  return new WearApp(definition)
}

/* Dev fallback host: logs payloads so `node app/app.js` runs anywhere. */
const consoleHost = (): UiHost => ({
  render: payload => {
    console.log(JSON.stringify(payload, null, 2))
  },
  onAction: () => () => undefined,
})
