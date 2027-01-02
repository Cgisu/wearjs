import {
  createBridgePlugin,
  describePlugin,
  invalidArgument,
  registerPlugin,
  submitDevOpen,
} from '@wearjs/core'
import {
  widgetContent,
  type WidgetContent,
  type WidgetDeclaration,
  type WidgetIcon,
  type WidgetValues,
} from './content'
import { WIDGETS_FAILURES } from './failures'

export type {
  CountdownWidget,
  NumberName,
  ProgressWidget,
  ValueWidget,
  WidgetCommon,
  WidgetContent,
  WidgetDeclaration,
  WidgetIcon,
  WidgetOpen,
  WidgetValue,
  WidgetValues,
} from './content'

/** The calls the shells answer. An app uses {@link defineWidgets}, which makes them. */
export interface WidgetsPlugin {
  /** Stores what a widget shows and asks the system to draw it again. */
  publish(options: { id: string; content: WidgetContent }): Promise<void>
  /** Removes what was stored: the widget shows its declared values again. */
  clear(options: { id: string }): Promise<void>
}

/** Watch implementation: bridge calls handled by the shell. */
class BridgeWidgets implements WidgetsPlugin {
  private native = createBridgePlugin('Widgets')

  publish(options: { id: string; content: WidgetContent }): Promise<void> {
    return this.native.call('publish', options)
  }

  clear(options: { id: string }): Promise<void> {
    return this.native.call('clear', options)
  }
}

/** What the page of `wear dev` draws of one widget. */
export interface DevWidget {
  id: string
  name: string
  /** `#RRGGBB`. */
  tint: string
  icon?: WidgetIcon
  tile: boolean
  content: WidgetContent
}

/** The host a page of `wear dev` puts in the global scope; a watch has none. */
interface DevPage {
  showWidgets?(widgets: readonly DevWidget[], open: (id: string) => void): void
}

/**
 * Dev fallback: keeps what was published in {@link DevWidgets.contents}, and
 * shows it in the page of `wear dev`, under the watch.
 */
export class DevWidgets implements WidgetsPlugin {
  /** What each widget shows, by widget id; a widget without an entry shows its declared values. */
  readonly contents: Record<string, WidgetContent> = {}
  private readonly declared: Record<string, WidgetDeclaration> = {}

  async publish({ id, content }: { id: string; content: WidgetContent }): Promise<void> {
    this.contents[id] = content
    this.show()
  }

  async clear({ id }: { id: string }): Promise<void> {
    delete this.contents[id]
    this.show()
  }

  /** Takes the widgets of a `defineWidgets`. */
  declare(widgets: Record<string, WidgetDeclaration>): void {
    Object.assign(this.declared, widgets)
    this.show()
  }

  /** Simulates a tap on widget `id`: submits its open request, as a shell does. */
  tap(id: string): void {
    const open = this.declared[id]?.open
    submitDevOpen({
      v: 1,
      source: 'surface',
      ...(open === undefined ? {} : { route: open.route, params: open.params ?? {} }),
      detail: { widget: id },
    })
  }

  private show(): void {
    const page = (globalThis as { __WEAR_HOST__?: DevPage | null }).__WEAR_HOST__
    if (typeof page?.showWidgets !== 'function') return
    page.showWidgets(
      Object.keys(this.declared).map(id => {
        const widget = this.declared[id]
        return {
          id,
          name: widget.name,
          tint: widget.tint ?? DEFAULT_TINT,
          ...(widget.show.icon === undefined ? {} : { icon: widget.show.icon }),
          tile: widget.tile === true,
          content: this.contents[id] ?? widgetContent(widget, widget.values),
        }
      }),
      id => this.tap(id),
    )
  }
}

/** The color of a widget that declares none. */
const DEFAULT_TINT = '#4DDC8C'

export { BridgeWidgets }

/** Defined by the CLI: `true` in development bundles, `false` in release bundles. */
declare const __WEAR_DEV__: unknown

// A release bundle defines `__WEAR_DEV__` false and leaves the fallback out.
const dev =
  typeof __WEAR_DEV__ === 'undefined' || __WEAR_DEV__ !== false ? new DevWidgets() : undefined

/** The `Widgets` plugin: {@link BridgeWidgets} on watchOS and Wear OS, {@link DevWidgets} in development. */
export const Widgets = registerPlugin<WidgetsPlugin>('Widgets', {
  watchos: () => new BridgeWidgets(),
  wearos: () => new BridgeWidgets(),
  dev: dev && (() => dev),
})

/** The most text one content may hold, in characters of its JSON. */
export const MAX_CONTENT_CHARACTERS = 1000

/** One widget of {@link defineWidgets}. */
export interface Widget<V> {
  /** The id: the key the widget has in the declaration. */
  readonly id: string
  readonly declaration: WidgetDeclaration<V>
  /**
   * Shows these values from now on, also after the app has closed. Every
   * value of the declaration is given. Resolves when the watch has stored
   * them; the system decides when it draws the widget again.
   */
  publish(values: V): Promise<void>
  /** Shows the declared values again, for example after a sign-out. */
  clear(): Promise<void>
}

/**
 * Declares the app's widgets. The CLI reads the declaration when it builds
 * the app, so it stands in a file of its own, `widgets.ts` beside the app's
 * entry, exported as `widgets`, and holds data only.
 *
 * ```ts
 * export const widgets = defineWidgets({
 *   water: {
 *     name: 'Water',
 *     template: 'progress',
 *     values: { cups: 0, goal: 8 },
 *     show: { value: 'cups', max: 'goal', text: '{cups} of {goal}', icon: 'drop' },
 *   },
 * })
 *
 * await widgets.water.publish({ cups: 4, goal: 8 })
 * ```
 *
 * The key of a widget is its id. Once an app is published, an id stays: a
 * renamed widget disappears from the watch faces that show it.
 */
export function defineWidgets<V extends Record<string, WidgetValues>>(widgets: {
  [K in keyof V]: WidgetDeclaration<V[K]>
}): { readonly [K in keyof V]: Widget<V[K]> } {
  const made: Record<string, Widget<WidgetValues>> = {}
  for (const id of Object.keys(widgets)) {
    const declaration = widgets[id] as unknown as WidgetDeclaration
    made[id] = {
      id,
      declaration,
      // Async: a refused value rejects, as a failure of the watch does.
      publish: async values => {
        const content = widgetContent(declaration, checkValues(id, declaration.values, values))
        const size = JSON.stringify(content).length
        if (size > MAX_CONTENT_CHARACTERS) {
          invalidArgument(
            `Widgets.publish: the content of ${id} is ${size} characters as JSON; the limit is ${MAX_CONTENT_CHARACTERS}`,
          )
        }
        await Widgets.publish({ id, content })
      },
      clear: () => Widgets.clear({ id }),
    }
  }
  dev?.declare(widgets as unknown as Record<string, WidgetDeclaration>)
  return made as unknown as { readonly [K in keyof V]: Widget<V[K]> }
}

/** Every declared value is given, with the type it was declared with. */
function checkValues(id: string, declared: WidgetValues, values: unknown): WidgetValues {
  const given = (values ?? {}) as WidgetValues
  for (const name of Object.keys(declared)) {
    const value = given[name]
    if (typeof value !== typeof declared[name] || (typeof value === 'number' && !isFinite(value))) {
      invalidArgument(
        `Widgets.publish: the value ${name} of ${id} must be a ${typeof declared[name]}`,
      )
    }
  }
  return given
}

// A development build describes the plugin to the developer tools, which can
// then answer its calls as a shell would; a release bundle leaves this out.
if (typeof __WEAR_DEV__ !== 'undefined' && __WEAR_DEV__ === true) {
  describePlugin({
    failures: WIDGETS_FAILURES,
    capability: 'widgets',
  })
}

export { WIDGETS_FAILURES }
