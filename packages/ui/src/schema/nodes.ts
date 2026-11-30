/**
 * The render-tree schema — the contract between the Glance DSL and every
 * native renderer (SwiftUI on watchOS, Compose on Wear OS).
 *
 * RULES OF CHANGE
 * - This file is the single source of truth. New node types or props start
 *   here, then the DSL builder, the golden fixtures, BOTH shell renderers,
 *   and the docs table land in the same commit.
 * - Renderers must ignore unknown props and render a placeholder for
 *   unknown node types (forward compatibility), and `version` bumps on any
 *   breaking change.
 */

export const SCHEMA_VERSION = 1

/** Semantic colors — each renderer maps them to platform palettes. */
export const GLANCE_COLORS = [
  'default',
  'accent',
  'positive',
  'warning',
  'critical',
  'muted',
] as const
export type GlanceColor = (typeof GLANCE_COLORS)[number]

/** Text roles — mapped to platform type scales, never raw font sizes. */
export const TEXT_ROLES = ['title', 'body', 'caption'] as const
export type TextRole = (typeof TEXT_ROLES)[number]

/** Button roles — mapped to platform button styles. */
export const BUTTON_ROLES = ['primary', 'destructive'] as const
export type ButtonRole = (typeof BUTTON_ROLES)[number]

export interface TextNode {
  type: 'text'
  value: string
  role?: TextRole
  color?: GlanceColor
}

/** A labelled value — the workhorse of glanceable watch UIs. */
export interface MetricNode {
  type: 'metric'
  label: string
  value: string
  unit?: string
  color?: GlanceColor
}

export interface ListItem {
  id: string
  label: string
  detail?: string
}

export interface ListNode {
  type: 'list'
  items: ListItem[]
  /** Handler id; native sends an action with the selected item id. */
  onSelect?: string
}

export interface ButtonNode {
  type: 'button'
  label: string
  /** Handler id; native sends an action when tapped. */
  onTap: string
  role?: ButtonRole
}

export interface ProgressRingNode {
  type: 'progressRing'
  /** 0..1 */
  value: number
  label?: string
  color?: GlanceColor
}

export interface SpacerNode {
  type: 'spacer'
}

/** A grouped container that holds child nodes — the layout building block. */
export interface CardNode {
  type: 'card'
  /** Child nodes (the default slot). */
  body: BodyNode[]
}

/** An on/off switch row. */
export interface ToggleNode {
  type: 'toggle'
  label: string
  value: boolean
  /** Handler id; native sends the new boolean (as a string) on flip. */
  onChange: string
}

/** A group heading above a run of items — the list-section label. */
export interface SectionHeaderNode {
  type: 'sectionHeader'
  label: string
}

/** A hairline separator between items. */
export interface DividerNode {
  type: 'divider'
}

export type BodyNode =
  | TextNode
  | MetricNode
  | ListNode
  | ButtonNode
  | ProgressRingNode
  | SpacerNode
  | ToggleNode
  | CardNode
  | SectionHeaderNode
  | DividerNode

export interface ScreenNode {
  type: 'screen'
  title?: string
  body: BodyNode[]
}

/**
 * App-level overrides for the semantic palette, as hex strings. Each maps a
 * {@link GlanceColor} name to a concrete color; renderers fall back to their
 * built-in brand defaults for any name left unset. Optional and additive —
 * a renderer without theme support simply ignores it.
 */
export interface GlanceTheme {
  accent?: string
  positive?: string
  warning?: string
  critical?: string
  muted?: string
}

/** The payload sent to the native renderer on every render. */
export interface RenderPayload {
  version: number
  screen: ScreenNode
  /** True when the JS navigation stack has somewhere to pop to. */
  canGoBack: boolean
  /** App theme overrides; absent means use the renderer's brand defaults. */
  theme?: GlanceTheme
  /**
   * Monotonic id of this render. Renderers echo it with each action so JS can
   * route the action to the handlers of the tree the user actually tapped.
   */
  renderId?: number
  /**
   * Number of screens below this one on the navigation stack (0 at the root).
   * Renderers use it to mirror the stack with native navigation; absent from
   * older apps.
   */
  depth?: number
}

/** The payload native sends back when the user acts. */
export interface ActionPayload {
  /** Handler id from the tree, or the reserved `__back` action. */
  handlerId: string
  /** e.g. the selected list item id. */
  value?: string
  /** The `renderId` of the render this action came from, when the shell sent one. */
  renderId?: number
}

/** Reserved handler id native uses for the platform back gesture/button. */
export const BACK_ACTION = '__back'
