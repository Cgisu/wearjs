import type {
  BodyNode,
  ButtonNode,
  CardNode,
  ChipNode,
  DividerNode,
  GlanceColor,
  IconName,
  IconNode,
  IconSize,
  ImageFit,
  ImageNode,
  ListItem,
  ListNode,
  MetricNode,
  ProgressRingNode,
  ScreenNode,
  SectionHeaderNode,
  SliderNode,
  SpacerNode,
  StepperNode,
  TextNode,
  TextRole,
  ToggleNode,
} from './schema/nodes'

/**
 * DSL builders produce "authored" nodes: identical to schema nodes except
 * that interaction props are functions. Serialization swaps functions for
 * handler ids (see serialize.ts).
 */

export type SelectHandler = (itemId: string) => void
export type TapHandler = () => void
export type ChangeHandler = (value: boolean) => void
/** Receives the new value of a slider or stepper, already parsed and snapped to the step grid. */
export type NumberChangeHandler = (value: number) => void

export interface AuthoredList extends Omit<ListNode, 'onSelect'> {
  onSelect?: SelectHandler
}

export interface AuthoredButton extends Omit<ButtonNode, 'onTap'> {
  onTap: TapHandler
}

export interface AuthoredToggle extends Omit<ToggleNode, 'onChange'> {
  onChange: ChangeHandler
}

export interface AuthoredSlider extends Omit<SliderNode, 'onChange'> {
  onChange: NumberChangeHandler
}

export interface AuthoredStepper extends Omit<StepperNode, 'onChange'> {
  onChange: NumberChangeHandler
}

export interface AuthoredChip extends Omit<ChipNode, 'onTap'> {
  onTap: TapHandler
}

/** A card whose children are authored nodes (serialized recursively). */
export interface AuthoredCard extends Omit<CardNode, 'body'> {
  body: AuthoredBodyNode[]
}

export type AuthoredBodyNode =
  | TextNode
  | MetricNode
  | AuthoredList
  | AuthoredButton
  | ProgressRingNode
  | SpacerNode
  | AuthoredToggle
  | AuthoredCard
  | SectionHeaderNode
  | DividerNode
  | IconNode
  | ImageNode
  | AuthoredSlider
  | AuthoredStepper
  | AuthoredChip

export interface AuthoredScreen extends Omit<ScreenNode, 'body'> {
  body: AuthoredBodyNode[]
}

// App data often puts a number where the schema wants text, and a division
// by zero gives NaN. The watchOS decoder drops the whole frame on either, so
// the builders turn the text props they are given into strings (absent ones
// stay absent) and a required number that is not finite into the low end of
// its range.
function withText<T extends object>(node: T, keys: (keyof T)[]): T {
  for (const key of keys) {
    const value = node[key]
    if (value !== undefined && value !== null && typeof value !== 'string') {
      node[key] = String(value) as T[keyof T]
    }
  }
  return node
}

const finiteOr = (value: unknown, fallback: number): number => {
  const number = Number(value)
  // The global isFinite, on a number already, runs on every engine.
  return isFinite(number) ? number : fallback
}

export const screen = (props: { title?: string; body: AuthoredBodyNode[] }): AuthoredScreen =>
  withText<AuthoredScreen>({ type: 'screen', ...props }, ['title'])

export const text = (
  value: string,
  props: { role?: TextRole; color?: GlanceColor } = {},
): TextNode => ({
  type: 'text',
  value: String(value),
  ...props,
})

export const metric = (props: {
  label: string
  value: string | number
  unit?: string
  color?: GlanceColor
}): MetricNode =>
  withText<MetricNode>(
    {
      type: 'metric',
      ...props,
      value: String(props.value),
    },
    ['label', 'unit'],
  )

export const list = (props: { items: ListItem[]; onSelect?: SelectHandler }): AuthoredList => ({
  type: 'list',
  ...props,
  items: Array.isArray(props.items)
    ? props.items.map(item => withText<ListItem>({ ...item }, ['id', 'label', 'detail']))
    : props.items,
})

export const button = (props: {
  label: string
  onTap: TapHandler
  role?: 'primary' | 'destructive'
  icon?: IconName
  primaryAction?: boolean
}): AuthoredButton => withText<AuthoredButton>({ type: 'button', ...props }, ['label'])

export const progressRing = (props: {
  value: number
  label?: string
  color?: GlanceColor
}): ProgressRingNode =>
  withText<ProgressRingNode>(
    {
      type: 'progressRing',
      ...props,
      value: Math.min(1, Math.max(0, finiteOr(props.value, 0))),
    },
    ['label'],
  )

export const spacer = (): SpacerNode => ({ type: 'spacer' })

export const toggle = (props: {
  label: string
  value: boolean
  onChange: ChangeHandler
}): AuthoredToggle => withText<AuthoredToggle>({ type: 'toggle', ...props }, ['label'])

export const card = (props: { body: AuthoredBodyNode[] }): AuthoredCard => ({
  type: 'card',
  ...props,
})

export const sectionHeader = (label: string): SectionHeaderNode => ({
  type: 'sectionHeader',
  label: String(label),
})

export const divider = (): DividerNode => ({ type: 'divider' })

export const icon = (props: {
  name: IconName
  color?: GlanceColor
  size?: IconSize
}): IconNode => ({ type: 'icon', ...props })

/**
 * A picture bundled with the app: `src` is `assets/<file>` relative to the app
 * directory. The builder does not check `src`; `validatePayload` does, and the
 * shells re-check it before opening a file.
 */
export const image = (props: {
  src: string
  alt?: string
  height?: number
  fit?: ImageFit
  radius?: number
}): ImageNode => withText<ImageNode>({ type: 'image', ...props }, ['alt'])

/**
 * Pick a number in a range. `onChange` receives a number on the step grid
 * from `min` (see `stepping.ts`); `validatePayload` checks the range.
 */
export const slider = (props: {
  value: number
  min?: number
  max?: number
  step?: number
  label?: string
  color?: GlanceColor
  onChange: NumberChangeHandler
}): AuthoredSlider =>
  withText<AuthoredSlider>(
    { type: 'slider', ...props, value: finiteOr(props.value, finiteOr(props.min, 0)) },
    ['label'],
  )

/** Raise or lower a number one step at a time; a bound left out leaves that side open. */
export const stepper = (props: {
  value: number
  min?: number
  max?: number
  step?: number
  label?: string
  unit?: string
  onChange: NumberChangeHandler
}): AuthoredStepper =>
  withText<AuthoredStepper>(
    { type: 'stepper', ...props, value: finiteOr(props.value, finiteOr(props.min, 0)) },
    ['label', 'unit'],
  )

/** A compact pill that is tapped, optionally drawn as selected. */
export const chip = (props: {
  label: string
  selected?: boolean
  icon?: IconName
  onTap: TapHandler
}): AuthoredChip => withText<AuthoredChip>({ type: 'chip', ...props }, ['label'])

export type BodyNodes = BodyNode[]
