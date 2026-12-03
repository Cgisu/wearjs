import {
  button,
  card,
  chip,
  divider,
  icon,
  image,
  list,
  metric,
  progressRing,
  screen,
  sectionHeader,
  slider,
  spacer,
  stepper,
  text,
  toggle,
} from './builders'

/**
 * The built-in `W*` component layer — the blessed authoring surface. Each
 * `W*` component is a node builder under a branded, PascalCase name; call
 * them like components (`WMetric({ label, value })`) and compose by nesting.
 * The lowercase builders remain the internal node primitives.
 */
export const WScreen = screen
/** {@link text} under its component name. */
export const WText = text
/** {@link metric} under its component name. */
export const WMetric = metric
/** {@link list} under its component name. */
export const WList = list
/** {@link button} under its component name. */
export const WButton = button
/** {@link progressRing} under its component name. */
export const WProgressRing = progressRing
/** {@link spacer} under its component name. */
export const WSpacer = spacer
/** {@link toggle} under its component name. */
export const WToggle = toggle
/** {@link card} under its component name. */
export const WCard = card
/** {@link sectionHeader} under its component name. */
export const WSectionHeader = sectionHeader
/** {@link divider} under its component name. */
export const WDivider = divider
/** {@link icon} under its component name. */
export const WIcon = icon
/** {@link image} under its component name. */
export const WImage = image
/** {@link slider} under its component name. */
export const WSlider = slider
/** {@link stepper} under its component name. */
export const WStepper = stepper
/** {@link chip} under its component name. */
export const WChip = chip

/** Options for {@link defineGlance}. */
export interface GlanceOptions<P extends object, R> {
  /** Optional prop names, for docs and future runtime validation. */
  props?: Record<string, unknown>
  /** Produce the render tree from props. */
  render: (props: P) => R
}

/**
 * Define a reusable component — a Glance. Props in, render tree out; compose
 * by nesting. A Glance is a typed function, not a stateful instance: it holds
 * no local state (keep state in wearx or the screen), which is what lets it
 * stay Proxy-free and need no reconciler.
 *
 * ```ts
 * const WorkoutStat = defineGlance({
 *   render: ({ title, value }: { title: string; value: number }) =>
 *     WMetric({ label: title, value, unit: 'bpm', color: 'accent' }),
 * })
 * WScreen({ body: [WorkoutStat({ title: 'Heart rate', value: hr })] })
 * ```
 */
export function defineGlance<P extends object, R>(options: GlanceOptions<P, R>): (props: P) => R {
  return (props: P) => options.render(props)
}
