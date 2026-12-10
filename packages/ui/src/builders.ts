import type {
  AnimateHint,
  BodyNode,
  ButtonNode,
  DimmedHint,
  CardNode,
  ChipNode,
  DividerNode,
  Gap,
  GlanceColor,
  IconName,
  IconNode,
  IconSize,
  ImageFit,
  ImageNode,
  InputNode,
  ListItem,
  ListNode,
  MetricNode,
  PickerGroupNode,
  PickerNode,
  PickerOption,
  ProgressRingNode,
  RowAlignment,
  RowArrangement,
  RowNode,
  ScreenNode,
  SectionHeaderNode,
  SliderNode,
  SpacerNode,
  StackAlignment,
  StackNode,
  StepperNode,
  TextNode,
  TextRole,
  ToggleNode,
} from './schema/nodes'
import { formatNumber } from './stepping'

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
/** Receives the id of the option a picker's user chose; only ids of the picker's options arrive. */
export type OptionChangeHandler = (id: string) => void
/** Receives the text the user confirmed in an input: one line, cut to the input's `maxLength`. */
export type TextChangeHandler = (text: string) => void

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

/**
 * A picker with its handler: it receives the option id in the options form
 * and a number on the grid in the range form.
 */
export interface AuthoredPicker extends Omit<PickerNode, 'onChange'> {
  onChange: OptionChangeHandler | NumberChangeHandler
}

/** An input with its handler, which receives the confirmed text. */
export interface AuthoredInput extends Omit<InputNode, 'onChange'> {
  onChange: TextChangeHandler
}

/** A picker group whose pickers are authored nodes (serialized recursively). */
export interface AuthoredPickerGroup extends Omit<PickerGroupNode, 'body'> {
  body: AuthoredBodyNode[]
}

/** The props every picker takes. */
interface PickerCommon {
  label: string
  /** The values form a cycle; honoured on Wear OS only. */
  wrap?: boolean
  key?: string
  dimmed?: 'hide'
}

/**
 * The props of `WPicker`: the options form, with an option id as value, or
 * the range form, with a number. The forms do not mix: options with a
 * number handler, or `min` beside `options`, do not compile.
 */
export type PickerProps =
  | (PickerCommon & {
      options: PickerOption[]
      value: string
      onChange: OptionChangeHandler
      min?: never
      max?: never
      step?: never
      minDigits?: never
      unit?: never
    })
  | (PickerCommon & {
      min: number
      max: number
      step?: number
      minDigits?: number
      unit?: string
      value: number
      onChange: NumberChangeHandler
      options?: never
    })

/** A card whose children are authored nodes (serialized recursively). */
export interface AuthoredCard extends Omit<CardNode, 'body'> {
  body: AuthoredBodyNode[]
}

/** A stack whose children are authored nodes (serialized recursively). */
export interface AuthoredStack extends Omit<StackNode, 'body'> {
  body: AuthoredBodyNode[]
}

/** A row whose children are authored nodes (serialized recursively). */
export interface AuthoredRow extends Omit<RowNode, 'body'> {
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
  | AuthoredStack
  | AuthoredRow
  | SectionHeaderNode
  | DividerNode
  | IconNode
  | ImageNode
  | AuthoredSlider
  | AuthoredStepper
  | AuthoredChip
  | AuthoredPicker
  | AuthoredPickerGroup
  | AuthoredInput

export interface AuthoredScreen extends Omit<ScreenNode, 'body'> {
  body: AuthoredBodyNode[]
}

// App data often puts a number where the schema wants text, and a division
// by zero gives NaN. The watchOS decoder drops the whole frame on either, so
// the builders turn the text props they are given into strings (absent ones
// stay absent; `key` is one of them) and a required number that is not finite
// into the low end of its range.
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

/**
 * The key of a text or a metric, and its motion hint: `animate` is taken
 * only beside a `key`, since the renderers compare a node with the same
 * node of the render before, by its key.
 */
export type KeyedMotion =
  { key?: string; animate?: undefined } | { key: string; animate: AnimateHint }

/** The props of a text (`WText(value, props)`). */
export type TextProps = { role?: TextRole; color?: GlanceColor; dimmed?: DimmedHint } & KeyedMotion

/** The props of a metric (`WMetric(props)`). */
export type MetricProps = {
  label: string
  value: string | number
  unit?: string
  color?: GlanceColor
  dimmed?: DimmedHint
} & KeyedMotion

export const text = (value: string, props: TextProps = {}): TextNode =>
  withText<TextNode>(
    {
      type: 'text',
      value: String(value),
      ...props,
    },
    ['key'],
  )

export const metric = (props: MetricProps): MetricNode =>
  withText<MetricNode>(
    {
      type: 'metric',
      ...props,
      value: String(props.value),
    },
    ['label', 'unit', 'key'],
  )

export const list = (props: {
  items: ListItem[]
  onSelect?: SelectHandler
  key?: string
  dimmed?: 'hide'
}): AuthoredList =>
  withText<AuthoredList>(
    {
      type: 'list',
      ...props,
      items: Array.isArray(props.items)
        ? props.items.map(item => withText<ListItem>({ ...item }, ['id', 'label', 'detail']))
        : props.items,
    },
    ['key'],
  )

export const button = (props: {
  label: string
  onTap: TapHandler
  role?: 'primary' | 'destructive'
  icon?: IconName
  primaryAction?: boolean
  iconOnly?: boolean
  key?: string
  dimmed?: 'hide'
}): AuthoredButton => withText<AuthoredButton>({ type: 'button', ...props }, ['label', 'key'])

export const progressRing = (props: {
  value: number
  label?: string
  color?: GlanceColor
  key?: string
  dimmed?: 'hide'
}): ProgressRingNode =>
  withText<ProgressRingNode>(
    {
      type: 'progressRing',
      ...props,
      value: Math.min(1, Math.max(0, finiteOr(props.value, 0))),
    },
    ['label', 'key'],
  )

// The key and the dimmed hint of a builder whose only props object is
// optional. Anything but an object is ignored, so `labels.map(WSectionHeader)`
// (which passes the index as the second argument) keeps working.
const keyOnly = (props: unknown): { key?: string; dimmed?: 'hide' } => {
  if (typeof props !== 'object' || props === null) return {}
  const { key, dimmed } = props as { key?: unknown; dimmed?: unknown }
  return {
    ...(key === undefined || key === null ? {} : { key: String(key) }),
    ...(dimmed === undefined || dimmed === null ? {} : { dimmed: dimmed as 'hide' }),
  }
}

export const spacer = (props: { key?: string; dimmed?: 'hide' } = {}): SpacerNode => ({
  type: 'spacer',
  ...keyOnly(props),
})

export const toggle = (props: {
  label: string
  value: boolean
  onChange: ChangeHandler
  key?: string
  dimmed?: 'hide'
}): AuthoredToggle => withText<AuthoredToggle>({ type: 'toggle', ...props }, ['label', 'key'])

export const card = (props: {
  body: AuthoredBodyNode[]
  key?: string
  dimmed?: 'hide'
}): AuthoredCard => withText<AuthoredCard>({ type: 'card', ...props }, ['key'])

/**
 * Children top to bottom as one group, without a card's surface. A stack,
 * a card or a list in its body is reported once per screen and drawn as
 * unsupported.
 */
export const stack = (props: {
  body: AuthoredBodyNode[]
  gap?: Gap
  align?: StackAlignment
  key?: string
  dimmed?: 'hide'
}): AuthoredStack => withText<AuthoredStack>({ type: 'stack', ...props }, ['key'])

/**
 * Children side by side, or top to bottom when they do not fit on one line.
 * At most three nodes besides spacers; a node a row cannot hold is reported
 * once per screen and drawn as unsupported.
 */
export const row = (props: {
  body: AuthoredBodyNode[]
  gap?: Gap
  align?: RowAlignment
  arrange?: RowArrangement
  key?: string
  dimmed?: 'hide'
}): AuthoredRow => withText<AuthoredRow>({ type: 'row', ...props }, ['key'])

export const sectionHeader = (
  label: string,
  props: { key?: string; dimmed?: 'hide' } = {},
): SectionHeaderNode => ({
  type: 'sectionHeader',
  label: String(label),
  ...keyOnly(props),
})

export const divider = (props: { key?: string; dimmed?: 'hide' } = {}): DividerNode => ({
  type: 'divider',
  ...keyOnly(props),
})

export const icon = (props: {
  name: IconName
  color?: GlanceColor
  size?: IconSize
  key?: string
  dimmed?: 'hide'
}): IconNode => withText<IconNode>({ type: 'icon', ...props }, ['key'])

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
  key?: string
  dimmed?: 'hide'
}): ImageNode => withText<ImageNode>({ type: 'image', ...props }, ['alt', 'key'])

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
  key?: string
  dimmed?: 'hide'
}): AuthoredSlider =>
  withText<AuthoredSlider>(
    { type: 'slider', ...props, value: finiteOr(props.value, finiteOr(props.min, 0)) },
    ['label', 'key'],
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
  key?: string
  dimmed?: 'hide'
}): AuthoredStepper =>
  withText<AuthoredStepper>(
    { type: 'stepper', ...props, value: finiteOr(props.value, finiteOr(props.min, 0)) },
    ['label', 'unit', 'key'],
  )

/** A compact pill that is tapped, optionally drawn as selected. */
export const chip = (props: {
  label: string
  selected?: boolean
  icon?: IconName
  onTap: TapHandler
  key?: string
  dimmed?: 'hide'
}): AuthoredChip => withText<AuthoredChip>({ type: 'chip', ...props }, ['label', 'key'])

/**
 * One value chosen from `options`, or a number from `min` to `max` on a grid
 * of whole steps. In the range form the value is written as plain decimal
 * text, and a value that is not finite becomes `min`.
 */
export const picker = (props: PickerProps): AuthoredPicker => {
  const node: AuthoredPicker = { type: 'picker', ...(props as Omit<AuthoredPicker, 'type'>) }
  if (Array.isArray(props.options)) {
    node.options = props.options.map(option =>
      withText<PickerOption>({ ...option }, ['id', 'label']),
    )
    node.value = String(props.value)
  } else {
    node.value = formatNumber(finiteOr(props.value, finiteOr(props.min, 0)))
  }
  return withText<AuthoredPicker>(node, ['label', 'unit', 'key'])
}

/**
 * Pickers side by side that choose the parts of one value, with `separator`
 * between them: at most three. Any other node in the body is reported once
 * per screen and drawn as unsupported.
 */
export const pickerGroup = (props: {
  label: string
  separator?: string
  body: AuthoredPicker[]
  key?: string
  dimmed?: 'hide'
}): AuthoredPickerGroup =>
  withText<AuthoredPickerGroup>({ type: 'pickerGroup', ...props }, ['label', 'separator', 'key'])

/**
 * One line of text entered with the system's text input. `value` is the text
 * the field holds; the handler receives the confirmed text.
 */
export const input = (props: {
  value: string
  placeholder?: string
  label?: string
  maxLength?: number
  onChange: TextChangeHandler
  key?: string
  dimmed?: 'hide'
}): AuthoredInput =>
  withText<AuthoredInput>(
    { type: 'input', ...props, value: props.value === undefined ? '' : String(props.value) },
    ['placeholder', 'label', 'key'],
  )

export type BodyNodes = BodyNode[]
