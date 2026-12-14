/**
 * The render-tree schema — the contract between the Glance DSL and every
 * native renderer (SwiftUI on watchOS, Compose on Wear OS).
 *
 * RULES OF CHANGE
 * - This file is the single source of truth. New node types or props start
 *   here, then the DSL builder, the golden fixtures, every shell renderer,
 *   and the docs table land in the same commit.
 * - Renderers must ignore unknown props and render a placeholder for
 *   unknown node types (forward compatibility), and `version` bumps on any
 *   breaking change.
 */

import { WEAR_VERSIONS } from '@wearjs/core'
import type { IconName } from './icons'

/**
 * The version of this schema (`WEAR_VERSIONS.schema` of `@wearjs/core`). A
 * renderer draws a payload only when its `version` equals this number.
 */
export const SCHEMA_VERSION: number = WEAR_VERSIONS.schema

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

/**
 * How a node is drawn while the screen is dimmed (the always-on display):
 * `hide` keeps its space and draws nothing; `placeholder` draws `--` in
 * place of the value, on text and metric only.
 */
export const DIMMED_HINTS = ['hide', 'placeholder'] as const
export type DimmedHint = (typeof DIMMED_HINTS)[number]

/**
 * What motion a node's change may draw. `value`, on text and metric only:
 * a change of the value is drawn with the platform's motion for a changing
 * value. The renderer applies it only on a node that has a key and whose
 * containers have keys too; it draws nothing with motion while the screen
 * is dimmed, when the system asks for reduced motion, on the first render
 * of a screen and on the render that follows a control's change.
 */
export const ANIMATE_HINTS = ['value'] as const
export type AnimateHint = (typeof ANIMATE_HINTS)[number]

/** Button roles — mapped to platform button styles. */
export const BUTTON_ROLES = ['primary', 'destructive'] as const
export type ButtonRole = (typeof BUTTON_ROLES)[number]

/** Icon sizes — mapped to a platform size per step, never to raw points. */
export const ICON_SIZES = ['small', 'medium', 'large'] as const
export type IconSize = (typeof ICON_SIZES)[number]

export type { IconName }

/** How an image fills its box when a `height` is set. */
export const IMAGE_FITS = ['contain', 'cover'] as const
export type ImageFit = (typeof IMAGE_FITS)[number]

/** Space between the children of a stack or a row; each renderer maps a name to a spacing of its own. */
export const GAPS = ['none', 'small', 'medium', 'large'] as const
export type Gap = (typeof GAPS)[number]

/**
 * Where the children of a stack sit across its width, and how the lines of
 * its texts align. `start` and `end` follow the layout direction.
 */
export const STACK_ALIGNMENTS = ['start', 'center', 'end'] as const
export type StackAlignment = (typeof STACK_ALIGNMENTS)[number]

/** Where the children of a row sit across its height. */
export const ROW_ALIGNMENTS = ['top', 'center', 'bottom'] as const
export type RowAlignment = (typeof ROW_ALIGNMENTS)[number]

/**
 * How a row gives out its width: `equal` shares in equal parts, each child
 * centred in its share; `start`, `center` and `end` give each child its own
 * width and place the group at the start, the centre or the end. `start` and
 * `end` follow the layout direction.
 */
export const ROW_ARRANGEMENTS = ['equal', 'start', 'center', 'end'] as const
export type RowArrangement = (typeof ROW_ARRANGEMENTS)[number]

/** Props every body node may carry. */
export interface NodeBase {
  /**
   * Identity of the node among its siblings, stable across renders. Nodes
   * with the same key in two renders are the same node to the renderer:
   * it moves, keeps its place in the scroll and keeps its transient state.
   * 1 to 64 characters, unique among the nodes of one body. Optional; a node
   * without one is identified by its position.
   */
  key?: string
  /**
   * How the node is drawn while the screen is dimmed, applied by the
   * renderer in the same frame as the dimming. `hide` keeps the node's
   * space and draws nothing there; `placeholder` (text and metric only)
   * draws `--` in place of the value. Without it the node is drawn as the
   * renderer dims every node. Optional.
   */
  dimmed?: DimmedHint
}

export interface TextNode extends NodeBase {
  type: 'text'
  value: string
  role?: TextRole
  color?: GlanceColor
  /**
   * `value`: a change of the text is drawn with motion (see
   * `ANIMATE_HINTS`). Needs `key` on the node and on every container above
   * it. Optional; without it a new value is drawn at once.
   */
  animate?: AnimateHint
}

/** A labelled value — the workhorse of glanceable watch UIs. */
export interface MetricNode extends NodeBase {
  type: 'metric'
  label: string
  value: string
  unit?: string
  color?: GlanceColor
  /**
   * `value`: a change of the value is drawn with motion (see
   * `ANIMATE_HINTS`). Needs `key` on the node and on every container above
   * it. Optional; without it a new value is drawn at once.
   */
  animate?: AnimateHint
}

export interface ListItem {
  /** Sent back as the action value on selection; also the row's identity, unique within the list. */
  id: string
  label: string
  detail?: string
  /** Leading glyph of the row, by semantic name (see `ICONS` in the schema entry). */
  icon?: IconName
}

export interface ListNode extends NodeBase {
  type: 'list'
  items: ListItem[]
  /** Handler id; native sends an action with the selected item id. */
  onSelect?: string
}

export interface ButtonNode extends NodeBase {
  type: 'button'
  label: string
  /** Handler id; native sends an action when tapped. */
  onTap: string
  role?: ButtonRole
  /** Glyph drawn before the label, by semantic name. */
  icon?: IconName
  /**
   * The screen's primary action, at most one per screen: Double Tap triggers
   * it on watchOS 11 and later (Apple Watch Series 9, Ultra 2 and later). On
   * Wear OS the first multifunction button (`KEYCODE_STEM_1`) does, and, on a
   * Wear OS 7 watch that has one, the one-handed gesture.
   */
  primaryAction?: boolean
  /**
   * Draw the glyph of `icon` alone; the label stays the name assistive
   * technology reads. Needs `icon`. A renderer that does not know the icon
   * draws the label. False when omitted, in a row too.
   */
  iconOnly?: boolean
}

export interface ProgressRingNode extends NodeBase {
  type: 'progressRing'
  /** 0..1 */
  value: number
  label?: string
  color?: GlanceColor
}

export interface SpacerNode extends NodeBase {
  type: 'spacer'
}

/** A grouped container that holds child nodes — the layout building block. */
export interface CardNode extends NodeBase {
  type: 'card'
  /** Child nodes (the default slot). */
  body: BodyNode[]
}

/**
 * Children top to bottom as one group, without the surface of a card. A stack
 * at the top of a screen is one row of the screen's list. It holds every body
 * node except a stack, a card and a list; inside a row, only the nodes a row
 * draws side by side (see `layout.ts`).
 */
export interface StackNode extends NodeBase {
  type: 'stack'
  /** Child nodes, top to bottom. */
  body: BodyNode[]
  /** Space between the children; `medium` when omitted. */
  gap?: Gap
  /** Where the children sit across the width; `center` when omitted. */
  align?: StackAlignment
}

/**
 * Children side by side, or top to bottom when they do not fit on one line
 * (`rowPlan` in each renderer). A row at the top of a screen is one row of the
 * screen's list. It holds at most three nodes besides spacers (a row of more
 * draws the first three and one `unsupported` placeholder for the rest), a
 * spacer is flexible space, and a metric is drawn smaller (see
 * `layout.ts`).
 */
export interface RowNode extends NodeBase {
  type: 'row'
  /** Child nodes, from the start edge. */
  body: BodyNode[]
  /** Space between the children; `medium` when omitted. */
  gap?: Gap
  /** Where the children sit across the row's height; `center` when omitted. */
  align?: RowAlignment
  /** How the row gives out its width; `equal` when omitted. */
  arrange?: RowArrangement
}

/** An on/off switch row. */
export interface ToggleNode extends NodeBase {
  type: 'toggle'
  label: string
  value: boolean
  /** Handler id; native sends the new boolean (as a string) on flip. */
  onChange: string
}

/** A group heading above a run of items — the list-section label. */
export interface SectionHeaderNode extends NodeBase {
  type: 'sectionHeader'
  label: string
}

/** A hairline separator between items. */
export interface DividerNode extends NodeBase {
  type: 'divider'
}

/**
 * A glyph from the cross-platform icon set, drawn with the platform's own
 * symbols (SF Symbols on watchOS, Material icons or vectors of its own on Wear OS). A renderer that
 * does not know the name shows its "unsupported" treatment.
 */
export interface IconNode extends NodeBase {
  type: 'icon'
  name: IconName
  color?: GlanceColor
  /** Defaults to `medium`. */
  size?: IconSize
}

/**
 * A picture bundled with the app (a file under `<appDir>/assets/`, copied into
 * each shell by `wear sync`), drawn by the platform's own image view. Network
 * images are not supported.
 */
export interface ImageNode extends NodeBase {
  type: 'image'
  /** Path of the file relative to the app directory; see `IMAGE_SRC_PATTERN`. */
  src: string
  /** Description for assistive technology; without it the image is decorative. */
  alt?: string
  /** Height in points (dp), 16 to 200; without it the image takes its own aspect ratio. */
  height?: number
  /** Meaningful with `height`; `contain` when omitted. */
  fit?: ImageFit
  /** Corner radius in points (dp), 0 to 32; 0 when omitted. */
  radius?: number
}

/**
 * Pick a number in a range. On a watch it is the platform's slider: a bar with
 * decrease and increase buttons. The value moves on a grid of whole steps from
 * `min` (see `stepping.ts`); the last grid value below `max` is the highest.
 */
export interface SliderNode extends NodeBase {
  type: 'slider'
  /** Current value, from `min` to `max`. */
  value: number
  /** Lowest value; 0 when omitted. */
  min?: number
  /** Highest value; 1 when omitted. */
  max?: number
  /** Distance between values; a tenth of the range when omitted. */
  step?: number
  /** Shown above the control and announced by assistive technology. */
  label?: string
  /** Semantic color of the filled part of the bar. */
  color?: GlanceColor
  /** Handler id; native sends the new value as a decimal string. */
  onChange: string
}

/**
 * Raise or lower a number one step at a time, showing the value. A bound that
 * is left out leaves that side open.
 */
export interface StepperNode extends NodeBase {
  type: 'stepper'
  /** Current value; between `min` and `max` where those are given. */
  value: number
  min?: number
  max?: number
  /** Distance between values; 1 when omitted. */
  step?: number
  /** Describes the value; announced by assistive technology. */
  label?: string
  /** Shown after the value. */
  unit?: string
  /** Handler id; native sends the new value as a decimal string. */
  onChange: string
}

/**
 * A compact pill that is tapped, optionally drawn as selected. Consecutive
 * chips form one row that scrolls sideways (watchOS) or wraps (Wear OS).
 */
export interface ChipNode extends NodeBase {
  type: 'chip'
  label: string
  /** Drawn as selected; false when omitted. */
  selected?: boolean
  /** Glyph drawn before the label, by semantic name. */
  icon?: IconName
  /** Handler id; native sends an action when tapped. */
  onTap: string
}

/** One choice of a picker. */
export interface PickerOption {
  /** Sent back as the action value when the option is chosen; unique within the picker. */
  id: string
  label: string
}

/**
 * One value chosen from `options`, or a number from `min` to `max` on a grid
 * of whole steps from `min` (see `stepping.ts`). A picker takes one form
 * only. Each renderer draws a field that opens the picker: watchOS SwiftUI's
 * wheel picker in a sheet, Wear OS the Wear Material 3 picker on a surface of
 * its own. Each renderer sends one action per choice.
 */
export interface PickerNode extends NodeBase {
  type: 'picker'
  /** Names the value: shown with the picker and read by assistive technology. */
  label: string
  /** Options form: the choices in order, 1 to 100. */
  options?: PickerOption[]
  /** Range form: the lowest value; required with `max`. */
  min?: number
  /** Range form: the highest value; required with `min`. */
  max?: number
  /** Range form: the distance between values; 1 when omitted. */
  step?: number
  /** Range form: the least number of whole digits shown, padded with zeros; 1 to 4. */
  minDigits?: number
  /** Range form: shown after the value. */
  unit?: string
  /** The id of the chosen option, or the number as plain decimal text. */
  value: string
  /** The values form a cycle; the Wear OS picker repeats them, the watchOS shell does not read it. */
  wrap?: boolean
  /** Handler id; native sends the chosen option id, or the number as plain decimal text. */
  onChange: string
}

/**
 * Pickers side by side that choose the parts of one value, such as hours,
 * minutes and seconds: at most three pickers, with `separator` between them.
 * Each renderer draws one field that opens them together: watchOS in a
 * sheet, Wear OS on a surface. Each picker keeps its own value and handler.
 */
export interface PickerGroupNode extends NodeBase {
  type: 'pickerGroup'
  /** Names the value the pickers choose together. */
  label: string
  /** Text drawn between two pickers, 1 to 3 characters, such as `:`. */
  separator?: string
  /** The pickers, from the start edge; any other node is drawn as unsupported. */
  body: BodyNode[]
}

/**
 * One line of text the user enters with the system's own text input: on
 * watchOS the text input of the system (dictation, Scribble, or a keyboard
 * where the watch has one), on Wear OS the system's remote input (voice, a
 * keyboard, emoji). The field shows `value`, or `placeholder` while the value
 * is empty, and a tap opens the system input. The handler receives the text
 * once the user confirms it, never per keystroke; a cancelled input sends
 * nothing. There is no secure or password form: no password is typed on the
 * watch, so the node is not for credentials.
 */
export interface InputNode extends NodeBase {
  type: 'input'
  /** The text the field holds, one line; empty for none. */
  value: string
  /** Shown while the value is empty, and as the prompt of the system input. */
  placeholder?: string
  /** Names the value: shown above it and read by assistive technology. */
  label?: string
  /**
   * The most UTF-16 code units (JavaScript string length) the text holds, 1
   * to 1000. The confirmed text is cut to it, never inside a character of two
   * units. No limit when omitted.
   */
  maxLength?: number
  /**
   * Handler id; native sends the confirmed text, one action per confirm, with
   * each line break turned into a space and the text cut to `maxLength`.
   */
  onChange: string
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
  | StackNode
  | RowNode
  | SectionHeaderNode
  | DividerNode
  | IconNode
  | ImageNode
  | SliderNode
  | StepperNode
  | ChipNode
  | PickerNode
  | PickerGroupNode
  | InputNode

export interface ScreenNode {
  type: 'screen'
  title?: string
  body: BodyNode[]
}

/**
 * App-level overrides for the semantic palette, as hex strings. Each maps a
 * {@link GlanceColor} name to a concrete color; renderers fall back to their
 * built-in brand defaults for any name left unset. Optional and additive —
 * a renderer without theme support ignores it.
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
   * Required: a renderer does not draw a payload without it.
   */
  renderId: number
  /**
   * Number of screens below this one on the navigation stack (0 at the root).
   * Renderers use it to mirror the stack with native navigation. Required: a
   * renderer does not draw a payload without it.
   */
  depth: number
}

/** The payload native sends back when the user acts. */
export interface ActionPayload {
  /** Handler id from the tree, or the reserved `__back` action. */
  handlerId: string
  /** e.g. the selected list item id. */
  value?: string
  /**
   * The `renderId` of the render this action came from. An action without
   * one is dropped as stale.
   */
  renderId?: number
}

/** Reserved handler id native uses for the platform back gesture/button. */
export const BACK_ACTION = '__back'
