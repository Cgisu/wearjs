import {
  button,
  card,
  chip,
  divider,
  icon,
  image,
  input,
  list,
  metric,
  picker,
  pickerGroup,
  progressRing,
  row,
  screen,
  sectionHeader,
  slider,
  spacer,
  stack,
  stepper,
  text,
  toggle,
} from './builders'

/*
 * The `W*` components are the public builders of the render tree. Call them
 * like components (`WMetric({ label, value })`) and compose by nesting. Each
 * is the internal node builder of `builders.ts` under its component name;
 * the lowercase builders are not exported from the package.
 */

/** The root of a render tree: an optional `title` and the `body` nodes, top to bottom. */
export const WScreen = screen
/** A line of text: the value first, then an optional `role` and `color`. */
export const WText = text
/** A labelled value with an optional unit; a number `value` is converted to a string. */
export const WMetric = metric
/** Tappable rows; `onSelect` receives the id of the row the user chose. */
export const WList = list
/**
 * A button; `onTap` runs when it is tapped. `primaryAction` gives it a
 * hardware button, and `iconOnly` draws its `icon` without the label.
 */
export const WButton = button
/** A ring that fills from 0 to 1; values outside that range are clamped. */
export const WProgressRing = progressRing
/** Empty space between two nodes. */
export const WSpacer = spacer
/** An on/off row; `onChange` receives the new value as a boolean. */
export const WToggle = toggle
/** A rounded group of nodes. */
export const WCard = card
/**
 * Nodes top to bottom as one group, without a card's surface, with a `gap`
 * and an `align` given by name. It holds every node except a stack, a card
 * and a list.
 */
export const WStack = stack
/**
 * Nodes side by side, or top to bottom when they do not fit on one line, with
 * a `gap`, an `align` and an `arrange` given by name. At most three nodes
 * besides spacers; a `WSpacer` in a row pushes its neighbours apart.
 */
export const WRow = row
/** A heading above a group of rows: the label first, then an optional `{ key }`. */
export const WSectionHeader = sectionHeader
/** A thin line between two groups. */
export const WDivider = divider
/** A symbol from the icon table, drawn by the platform's own icon set. */
export const WIcon = icon
/**
 * A picture bundled with the app: `src` is `assets/<file>` relative to the app
 * directory. The component does not check `src`; `validatePayload` does, and
 * the shells check it again before opening a file.
 */
export const WImage = image
/**
 * Pick a number in a range. `onChange` receives a number on the step grid
 * from `min`; `validatePayload` checks the range.
 */
export const WSlider = slider
/** Raise or lower a number one step at a time; a bound left out leaves that side open. */
export const WStepper = stepper
/** A compact pill that is tapped, optionally drawn as selected. */
export const WChip = chip
/**
 * One value chosen with the platform's picker: one of `options`, whose
 * `onChange` receives the option id, or a number from `min` to `max`, whose
 * `onChange` receives a number on the grid. `label` names the value.
 */
export const WPicker = picker
/**
 * Pickers side by side that choose the parts of one value, such as hours,
 * minutes and seconds, with a `separator` between them: at most three, each
 * with its own value and `onChange`. `label` names the value.
 */
export const WPickerGroup = pickerGroup
/**
 * One line of text entered with the system's text input (dictation,
 * Scribble or a keyboard on watchOS, voice, a keyboard or emoji on Wear OS).
 * The field shows `value`, or `placeholder` while it is empty; `onChange`
 * receives the text once the user confirms it. Not for passwords.
 */
export const WInput = input

/** Options for {@link defineGlance}. */
export interface GlanceOptions<P extends object, R> {
  /** Produce the render tree from props. */
  render: (props: P) => R
}

// One node of a body: an object with a node type, not a screen.
const isBodyNode = (value: unknown): value is { type: string } =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as { type?: unknown }).type === 'string' &&
  (value as { type: string }).type !== 'screen'

/**
 * Define a reusable component — a Glance. Props in, render tree out; compose
 * by nesting. A Glance is a typed function, not a stateful instance: it holds
 * no local state (keep state in wearx or the screen), which is what lets it
 * stay Proxy-free and need no reconciler.
 *
 * A `key` given to the call names the node the Glance returns among its
 * siblings, and replaces a key the render gave that node. `render` receives
 * it among the props. A render that returns a screen or an array is left as
 * it is.
 *
 * ```ts
 * const WorkoutStat = defineGlance({
 *   render: ({ title, value }: { title: string; value: number }) =>
 *     WMetric({ label: title, value, unit: 'bpm', color: 'accent' }),
 * })
 * WScreen({ body: [WorkoutStat({ key: 'hr', title: 'Heart rate', value: hr })] })
 * ```
 */
export function defineGlance<P extends object, R>(
  options: GlanceOptions<P, R>,
): (props: P & { key?: string }) => R {
  return (props: P & { key?: string }) => {
    const result = options.render(props)
    const key: unknown = props === undefined || props === null ? undefined : props.key
    if (key === undefined || key === null || !isBodyNode(result)) {
      return result
    }
    // A copy: a render may return the same node object to every call.
    return { ...result, key: String(key) } as R
  }
}
