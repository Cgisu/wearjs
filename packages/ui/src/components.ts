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
export const WText = text
export const WMetric = metric
export const WList = list
export const WButton = button
export const WProgressRing = progressRing
export const WSpacer = spacer
export const WToggle = toggle
export const WCard = card
export const WSectionHeader = sectionHeader
export const WDivider = divider
export const WIcon = icon
export const WImage = image
export const WSlider = slider
export const WStepper = stepper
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
