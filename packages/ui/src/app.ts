import { getBridge, getPlatform, isWatch } from '@wearjs/core'
import { beginCollect, endCollect } from '@wearjs/wearx'
import type { AuthoredScreen } from './builders'
import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import { BACK_ACTION, type ActionPayload, type RenderPayload } from './schema/nodes'
import { Store } from './store'

/** What a screen function receives. */
export interface ScreenContext<S extends object> {
  state: Readonly<S>
  /** Merge state; triggers a re-render of the current screen. */
  set(partial: Partial<S>): void
  /** Push another screen onto the navigation stack. */
  navigate(screenId: string): void
  /** Pop the navigation stack (no-op at the root). */
  back(): void
}

export type ScreenFn<S extends object> = (ctx: ScreenContext<S>) => AuthoredScreen

export interface AppDefinition<S extends object> {
  /** Initial state. */
  state: S
  /** Screen functions by id; `home` is required and is the root screen. */
  screens: Record<string, ScreenFn<S>> & { home: ScreenFn<S> }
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
  private stack: string[] = ['home']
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

  navigate(screenId: string): void {
    if (!this.definition.screens[screenId]) {
      throw new Error(`Unknown screen "${screenId}"`)
    }
    this.stack.push(screenId)
    this.render()
  }

  back(): void {
    if (this.stack.length > 1) {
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
    return this.stack[this.stack.length - 1]
  }

  private context(): ScreenContext<S> {
    return {
      state: this.store.get(),
      set: partial => this.store.set(partial),
      navigate: screenId => this.navigate(screenId),
      back: () => this.back(),
    }
  }

  private render(): void {
    if (!this.host) {
      return
    }
    const screenFn = this.definition.screens[this.currentScreen()]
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
