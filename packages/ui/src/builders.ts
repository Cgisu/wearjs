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

export const screen = (props: { title?: string; body: AuthoredBodyNode[] }): AuthoredScreen => ({
  type: 'screen',
  ...props,
})

export const text = (
  value: string,
  props: { role?: TextRole; color?: GlanceColor } = {},
): TextNode => ({
  type: 'text',
  value,
  ...props,
})

export const metric = (props: {
  label: string
  value: string | number
  unit?: string
  color?: GlanceColor
}): MetricNode => ({
  type: 'metric',
  ...props,
  value: String(props.value),
})

export const list = (props: { items: ListItem[]; onSelect?: SelectHandler }): AuthoredList => ({
  type: 'list',
  ...props,
})

export const button = (props: {
  label: string
  onTap: TapHandler
  role?: 'primary' | 'destructive'
  icon?: IconName
  primaryAction?: boolean
}): AuthoredButton => ({
  type: 'button',
  ...props,
})

export const progressRing = (props: {
  value: number
  label?: string
  color?: GlanceColor
}): ProgressRingNode => ({
  type: 'progressRing',
  ...props,
  value: Math.min(1, Math.max(0, props.value)),
})

export const spacer = (): SpacerNode => ({ type: 'spacer' })

export const toggle = (props: {
  label: string
  value: boolean
  onChange: ChangeHandler
}): AuthoredToggle => ({ type: 'toggle', ...props })

export const card = (props: { body: AuthoredBodyNode[] }): AuthoredCard => ({
  type: 'card',
  ...props,
})

export const sectionHeader = (label: string): SectionHeaderNode => ({
  type: 'sectionHeader',
  label,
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
}): ImageNode => ({ type: 'image', ...props })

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
}): AuthoredSlider => ({ type: 'slider', ...props })

/** Raise or lower a number one step at a time; a bound left out leaves that side open. */
export const stepper = (props: {
  value: number
  min?: number
  max?: number
  step?: number
  label?: string
  unit?: string
  onChange: NumberChangeHandler
}): AuthoredStepper => ({ type: 'stepper', ...props })

/** A compact pill that is tapped, optionally drawn as selected. */
export const chip = (props: {
  label: string
  selected?: boolean
  icon?: IconName
  onTap: TapHandler
}): AuthoredChip => ({ type: 'chip', ...props })

export type BodyNodes = BodyNode[]
