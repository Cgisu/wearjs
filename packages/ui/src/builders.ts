import type {
  BodyNode,
  ButtonNode,
  GlanceColor,
  ListItem,
  ListNode,
  MetricNode,
  ProgressRingNode,
  ScreenNode,
  SpacerNode,
  TextNode,
  TextRole,
} from './schema/nodes'

/**
 * DSL builders produce "authored" nodes: identical to schema nodes except
 * that interaction props are functions. Serialization swaps functions for
 * handler ids (see serialize.ts).
 */

export type SelectHandler = (itemId: string) => void
export type TapHandler = () => void

export interface AuthoredList extends Omit<ListNode, 'onSelect'> {
  onSelect?: SelectHandler
}

export interface AuthoredButton extends Omit<ButtonNode, 'onTap'> {
  onTap: TapHandler
}

export type AuthoredBodyNode =
  TextNode | MetricNode | AuthoredList | AuthoredButton | ProgressRingNode | SpacerNode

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

export type BodyNodes = BodyNode[]
