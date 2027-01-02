/** A value an app publishes for a widget: a text or a number. */
export type WidgetValue = string | number

/** The values of one widget, by name. */
export type WidgetValues = Record<string, WidgetValue>

/** The names of the values that are numbers; any name where the values are not known. */
export type NumberName<V> = string extends keyof V
  ? string
  : { [K in keyof V & string]: V[K] extends number ? K : never }[keyof V & string]

/** The icons a widget can show: names of the icon set that every place can draw. */
export type WidgetIcon =
  | 'pause'
  | 'stop'
  | 'minus'
  | 'timer'
  | 'flame'
  | 'bolt'
  | 'walk'
  | 'run'
  | 'bike'
  | 'moon'
  | 'sun'
  | 'cloud'
  | 'drop'
  | 'music'
  | 'battery'
  | 'clock'
  | 'message'

/**
 * The screen a tap on the widget opens: an open request with the source
 * `surface`. The screen must declare `open`, which checks `params` as they
 * arrive.
 */
export interface WidgetOpen {
  /** A screen id of the app's routes, at most 64 characters. */
  route: string
  /** The raw params the screen's `open` checks, as JSON data. They are fixed when the app is built. */
  params?: Record<string, unknown>
}

/** What every widget declares. */
export interface WidgetCommon<V> {
  /** The name people see when they choose a widget, at most 30 characters. */
  name: string
  /** One sentence for the same place, at most 80 characters. Default: the name. */
  description?: string
  /** What the widget shows until the app publishes, and the names and types `publish` takes. */
  values: V
  /** The screen a tap opens. Without it, a tap opens the app. */
  open?: WidgetOpen
  /** Wear OS: also a tile, a full screen beside the watch face. Default: false. */
  tile?: boolean
  /** The color of the ring, the bar or the number, as `#RRGGBB`. Default: `#4DDC8C`. */
  tint?: string
  /**
   * Marks the values as private: watchOS can hide them while the watch is
   * locked or dimmed. Wear OS has no counterpart. Default: false.
   */
  sensitive?: boolean
}

/** A value on its way to a goal: a ring, a gauge or a bar. */
export interface ProgressWidget<V> extends WidgetCommon<V> {
  template: 'progress'
  show: {
    /** The name of the value. */
    value: NumberName<V>
    /** The name of the goal. */
    max: NumberName<V>
    /** The text beside the ring; `{name}` is replaced by that value. */
    text: string
    /** A line above the text, where there is room. Default: the widget's name. */
    label?: string
    icon?: WidgetIcon
  }
}

/** One number or short text. */
export interface ValueWidget<V> extends WidgetCommon<V> {
  template: 'value'
  show: {
    /** The text; `{name}` is replaced by that value. */
    text: string
    /** A short unit after the text, where there is room. */
    unit?: string
    /** A line above the text, where there is room. Default: the widget's name. */
    label?: string
    icon?: WidgetIcon
  }
}

/** The time left until a moment. The watch counts without the app. */
export interface CountdownWidget<V> extends WidgetCommon<V> {
  template: 'countdown'
  show: {
    /** The name of the end: milliseconds since 1970, as `Date.now()` counts; 0 for no countdown. */
    endsAt: NumberName<V>
    /** The text while no countdown runs; `{name}` is replaced by that value. */
    done: string
    /** A line above the time, where there is room. Default: the widget's name. */
    label?: string
    icon?: WidgetIcon
  }
}

/** One widget of `defineWidgets`. */
export type WidgetDeclaration<V = WidgetValues> =
  ProgressWidget<V> | ValueWidget<V> | CountdownWidget<V>

/** What a shell stores and draws: texts that are ready, a fraction, an end time. */
export type WidgetContent =
  | { text: string; label: string; progress: number }
  | { text: string; label: string; unit?: string }
  | { endsAt: number; label: string; done: string }

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g

/** The names a pattern such as `{cups} of {goal}` refers to. */
export const namesIn = (pattern: string): string[] =>
  (pattern.match(PLACEHOLDER) ?? []).map(name => name.slice(1, -1))

/** The content of a widget for these values. */
export function widgetContent(widget: WidgetDeclaration, values: WidgetValues): WidgetContent {
  const fill = (pattern: string): string =>
    pattern.replace(PLACEHOLDER, (whole: string, name: string) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole,
    )
  const label = fill(widget.show.label ?? widget.name)
  if (widget.template === 'progress') {
    const part = Number(values[widget.show.value]) / Number(values[widget.show.max])
    return {
      text: fill(widget.show.text),
      label,
      // A goal of 0 is an empty ring.
      progress: part > 0 && part < Infinity ? Math.min(1, part) : 0,
    }
  }
  if (widget.template === 'countdown') {
    return {
      endsAt: Math.max(0, Math.round(Number(values[widget.show.endsAt]))),
      label,
      done: fill(widget.show.done),
    }
  }
  const { unit } = widget.show
  return {
    text: fill(widget.show.text),
    label,
    ...(unit === undefined ? {} : { unit: fill(unit) }),
  }
}
