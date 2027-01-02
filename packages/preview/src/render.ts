import { SCHEMA_VERSION, type BodyNode, type ListItem, type RenderPayload } from '@wearjs/ui'
import { resolveSize, type PreviewOptions, type Skin } from './devices'
import { ICON_DRAWINGS } from './icons'
import { layoutChildren } from './layout'
import { MOTION_ATTR, motionValue } from './motion'
import {
  formatNumber,
  indexOfValue,
  pickerColumn,
  sliderGrid,
  stepperGrid,
  textAtIndex,
  type Grid,
} from './steps'
import { themeVariables } from './theme'
import type { PreviewAction, PreviewNode } from './vnode'

/** Reserved handler id for the back affordance and the Escape key. */
export const BACK_HANDLER = '__back'

const COLORS: readonly string[] = ['default', 'accent', 'positive', 'warning', 'critical', 'muted']
const TEXT_ROLES: readonly string[] = ['title', 'body', 'caption']
const BUTTON_ROLES: readonly string[] = ['primary', 'destructive']
const ICON_SIZES: readonly string[] = ['small', 'medium', 'large']
const IMAGE_FITS: readonly string[] = ['contain', 'cover']
const GAPS: readonly string[] = ['none', 'small', 'medium', 'large']
const STACK_ALIGNMENTS: readonly string[] = ['start', 'center', 'end']
const ROW_ALIGNMENTS: readonly string[] = ['top', 'center', 'bottom']
const ROW_ARRANGEMENTS: readonly string[] = ['equal', 'start', 'center', 'end']

/**
 * The rule for an image `src`. A copy of `IMAGE_SRC_PATTERN` from the schema,
 * kept literal so the browser bundle needs nothing from the schema modules; a
 * test pins it to the schema's constant.
 */
export const IMAGE_SRC_PATTERN =
  '^assets(?:/[A-Za-z0-9][A-Za-z0-9._-]*)+\\.(?:[pP][nN][gG]|[jJ][pP][eE]?[gG])$'
const IMAGE_SRC = new RegExp(IMAGE_SRC_PATTERN)

export const UPDATE_MESSAGE =
  'This app was built for another wear.js version than this preview. Install one version of every @wearjs package.'

export const node = (
  tag: string,
  classes: string[],
  path = '',
  extra: Partial<
    Pick<
      PreviewNode,
      | 'attrs'
      | 'text'
      | 'children'
      | 'action'
      | 'keys'
      | 'wheel'
      | 'entry'
      | 'opens'
      | 'confirms'
      | 'closes'
    >
  > = {},
): PreviewNode => {
  const attrs: Record<string, string> = {}
  if (path) {
    attrs['data-wear-path'] = path
  }
  Object.assign(attrs, extra.attrs)
  return {
    tag,
    attrs,
    classes,
    text: extra.text,
    children: extra.children ?? [],
    action: extra.action,
    keys: extra.keys,
    ...(extra.wheel ? { wheel: extra.wheel } : {}),
    ...(extra.entry ? { entry: extra.entry } : {}),
    ...(extra.opens !== undefined ? { opens: extra.opens } : {}),
    ...(extra.confirms ? { confirms: true } : {}),
    ...(extra.closes ? { closes: true } : {}),
    path,
  }
}

const str = (value: unknown): string => (value === undefined || value === null ? '' : String(value))

const pick = (value: unknown, allowed: readonly string[], fallback: string): string =>
  typeof value === 'string' && allowed.includes(value) ? value : fallback

const colorClass = (color: unknown): string => `wear-color-${pick(color, COLORS, 'default')}`

/**
 * An inline SVG glyph, or undefined for a name the preview has no drawing for.
 * `label` names a standalone icon for assistive technology; a glyph beside a
 * label is decorative.
 */
export const glyph = (
  name: unknown,
  classes: string[],
  path = '',
  label?: string,
): PreviewNode | undefined => {
  const drawing =
    typeof name === 'string' && Object.prototype.hasOwnProperty.call(ICON_DRAWINGS, name)
      ? ICON_DRAWINGS[name]
      : undefined
  if (!drawing) {
    return undefined
  }
  return node('svg', ['wear-icon', ...classes], path, {
    attrs: {
      viewBox: '0 0 24 24',
      ...(label === undefined ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': label }),
    },
    children: [
      node('path', [drawing.fill ? 'wear-icon-fill' : 'wear-icon-stroke'], '', {
        attrs: drawing.fillRule
          ? { d: drawing.d, 'fill-rule': drawing.fillRule }
          : { d: drawing.d },
      }),
    ],
  })
}

/** The glyph before the label of a button or list row; none for an unknown name. */
const inlineGlyph = (name: unknown): PreviewNode[] => {
  const drawn = name === undefined ? undefined : glyph(name, ['wear-icon-inline'])
  return drawn ? [drawn] : []
}

const clampWhole = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : undefined

/**
 * A bundled picture. With an asset base it is an `<img>` of that URL; without
 * one, or for a source the rule rejects, a labelled box, so nothing requests a
 * URL that cannot exist. Without `alt` the picture is decorative: an empty
 * `alt` and no accessible name.
 */
const renderImage = (
  n: NodeOf<'image'>,
  path: string,
  assetBase: string | undefined,
): PreviewNode => {
  const src = str(n.src)
  const name = src.slice(src.lastIndexOf('/') + 1)
  const alt = n.alt === undefined ? undefined : str(n.alt)
  const height = clampWhole(n.height, 16, 200)
  const radius = clampWhole(n.radius, 0, 32)
  const classes = [
    'wear-image',
    ...(height === undefined ? [] : [`wear-image-${pick(n.fit, IMAGE_FITS, 'contain')}`]),
  ]
  const style = styleOf({
    ...(height === undefined ? {} : { height: `${height}px` }),
    ...(radius ? { 'border-radius': `${radius}px` } : {}),
  })
  const common = { ...(style ? { style } : {}) }
  if (!IMAGE_SRC.test(src)) {
    return node('div', ['wear-unsupported'], path, { text: `unsupported: image ${name}` })
  }
  if (assetBase === undefined) {
    return node('div', [...classes, 'wear-image-placeholder'], path, {
      attrs: {
        ...common,
        ...(alt === undefined ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': alt }),
      },
      text: alt || name,
    })
  }
  return node('img', classes, path, {
    attrs: { ...common, src: `${assetBase}${src}`, alt: alt ?? '' },
  })
}

type NodeOf<T extends BodyNode['type']> = Extract<BodyNode, { type: T }>
/**
 * What a renderer needs besides the node: the URL prefix of bundled images,
 * when there is one, and whether the node is inside a row, where it is drawn
 * in its compact form.
 */
interface Context {
  assetBase?: string
  inRow?: boolean
  skin?: Skin
  /** The payload path of the picker whose surface is open. */
  surface?: string
  /** Where the picker or picker group of the open surface is put when the walk finds it. */
  found?: { node?: NodeOf<'picker'> | NodeOf<'pickerGroup'> }
  /** True for the pickers of a picker group, whose field shows their values. */
  inGroup?: boolean
  /** The dimmed screen: the nodes' `dimmed` hints apply. */
  dimmed?: boolean
}

/**
 * A node as the dimmed screen draws it: with the `placeholder` hint, a text
 * or a metric shows `--` in place of its value, as the shells draw it.
 */
export const dimmedNode = (value: unknown, dimmed: boolean | undefined): unknown => {
  const n = value as { type?: unknown; dimmed?: unknown } | null
  if (
    dimmed !== true ||
    n === null ||
    typeof n !== 'object' ||
    n.dimmed !== 'placeholder' ||
    (n.type !== 'text' && n.type !== 'metric')
  ) {
    return value
  }
  return { ...n, value: '--' }
}
type Renderers = {
  [T in BodyNode['type']]: (n: NodeOf<T>, path: string, ctx: Context) => PreviewNode
}

const renderList = (n: NodeOf<'list'>, path: string): PreviewNode => {
  const items: ListItem[] = Array.isArray(n.items) ? n.items : []
  const rows = items.map((item, i) => {
    const rowPath = `${path}.items.${i}`
    const kids = [node('span', ['wear-row-label'], '', { text: str(item?.label) })]
    if (item?.detail !== undefined) {
      kids.push(node('span', ['wear-row-detail'], '', { text: str(item.detail) }))
    }
    const leading = inlineGlyph(item?.icon)
    const content =
      leading.length > 0
        ? [...leading, node('span', ['wear-row-text'], '', { children: kids })]
        : kids
    const action: PreviewAction | undefined = n.onSelect
      ? { handlerId: n.onSelect, value: str(item?.id) }
      : undefined
    return node(
      action ? 'button' : 'div',
      ['wear-row', ...(leading.length > 0 ? ['wear-row-icon'] : [])],
      rowPath,
      {
        attrs: action ? { type: 'button' } : {},
        children: content,
        action,
      },
    )
  })
  return node('div', ['wear-list'], path, { children: rows })
}

const renderRing = (n: NodeOf<'progressRing'>, path: string): PreviewNode => {
  const value = Math.min(1, Math.max(0, Number(n.value) || 0))
  const circle = (cls: string, extra: Record<string, string> = {}) =>
    node('circle', [cls], '', {
      attrs: { cx: '18', cy: '18', r: '15', fill: 'none', pathLength: '100', ...extra },
    })
  const svg = node('svg', ['wear-ring-svg'], '', {
    attrs: { viewBox: '0 0 36 36', 'aria-hidden': 'true' },
    children: [
      circle('wear-ring-track'),
      circle('wear-ring-value', {
        'stroke-dasharray': `${Math.round(value * 1000) / 10} 100`,
        transform: 'rotate(-90 18 18)',
      }),
    ],
  })
  const children = [svg]
  if (n.label !== undefined) {
    children.push(node('span', ['wear-ring-label'], '', { text: str(n.label) }))
  }
  return node('div', ['wear-ring', colorClass(n.color)], path, {
    attrs: {
      role: 'progressbar',
      'aria-valuemin': '0',
      'aria-valuemax': '100',
      'aria-valuenow': String(Math.round(value * 100)),
    },
    children,
  })
}

const isChip = (value: unknown): boolean => (value as { type?: unknown } | null)?.type === 'chip'

/** Longest node key the schema accepts. */
const KEY_MAX_LENGTH = 64

/**
 * The path segment of each node of a body: `k:<key>` for the first node with
 * a given key (a string of 1 to 64 characters), its index otherwise. In the
 * key, `%`, `.`, `-` and white space are percent-encoded, so a segment never
 * contains the path separator and the inspector's row ids stay distinct. The
 * inspector outline (`@wearjs/devtools`, `model/tree.ts`) uses the same rule.
 */
export const bodySegments = (nodes: readonly unknown[]): { segment: string; key?: string }[] => {
  const seen = new Set<string>()
  return nodes.map((child, i) => {
    const key = (child as { key?: unknown } | null)?.key
    if (
      typeof key !== 'string' ||
      key.length === 0 ||
      key.length > KEY_MAX_LENGTH ||
      seen.has(key)
    ) {
      return { segment: String(i) }
    }
    seen.add(key)
    const escaped = key.replace(/[%.\-\s]/g, c =>
      c === '.' ? '%2E' : c === '-' ? '%2D' : encodeURIComponent(c),
    )
    return { segment: `k:${escaped}`, key }
  })
}

/**
 * The nodes of a body. Consecutive chips are drawn inside one row element, which
 * scrolls sideways in the watchOS skin and wraps in the Wear OS skin (the shells
 * do the same); each chip keeps its own payload path. A child that its
 * `container` cannot hold is drawn as unsupported, at its own path.
 */
const renderChildren = (
  nodes: unknown,
  path: string,
  ctx: Context,
  container = 'body',
): PreviewNode[] => {
  const out: PreviewNode[] = []
  let row: PreviewNode | undefined
  const list = Array.isArray(nodes) ? nodes : []
  const segments = bodySegments(list)
  layoutChildren(container, list, ctx.inRow === true).forEach(({ index, node: child, refused }) => {
    const { segment, key } = segments[index]
    const childPath = `${path}.${segment}`
    const rendered =
      refused === undefined
        ? renderBody(dimmedNode(child, ctx.dimmed), childPath, ctx)
        : node('div', ['wear-unsupported'], childPath, { text: `unsupported: ${refused}` })
    if (key !== undefined) {
      rendered.attrs['data-wear-key'] = key
    }
    // The payload's value, not the dimmed placeholder: what a change is measured by.
    const moving = refused === undefined ? motionValue(child, childPath) : undefined
    if (moving !== undefined) {
      rendered.attrs[MOTION_ATTR] = moving
    }
    const hint = (child as { dimmed?: unknown } | null)?.dimmed
    if (hint === 'hide' || hint === 'placeholder') {
      rendered.attrs['data-wear-dimmed'] = hint
      if (ctx.dimmed === true && hint === 'hide') {
        // The node keeps its space and draws nothing, also for a screen reader.
        rendered.classes.push('wear-dimmed-hide')
        rendered.attrs['aria-hidden'] = 'true'
      }
    }
    if (refused !== undefined || !isChip(child)) {
      row = undefined
      out.push(rendered)
    } else if (row) {
      row.children.push(rendered)
    } else {
      row = node('div', ['wear-chip-row'], '', { children: [rendered] })
      out.push(row)
    }
  })
  return out
}

/** A finite number from a payload value, or a fallback for anything else. */
const num = (value: unknown, fallback: number): number =>
  typeof value === 'number' && isFinite(value) ? value : fallback

/** A minus or plus button of a control; without an action it is disabled. */
const stepButton = (
  glyphText: string,
  name: string,
  direction: 'decrease' | 'increase',
  action: PreviewAction | undefined,
): PreviewNode =>
  node('button', ['wear-step-button', `wear-step-${direction}`], '', {
    attrs: {
      type: 'button',
      'aria-label': `${direction === 'decrease' ? 'Decrease' : 'Increase'} ${name}`,
      ...(action ? {} : { disabled: '' }),
    },
    text: glyphText,
    action,
  })

/** What the buttons and the arrow keys of a control send, one step down and up. */
const stepActions = (
  handlerId: string,
  grid: Grid | undefined,
  k: number,
): { down?: PreviewAction; up?: PreviewAction } => {
  if (!grid) return {}
  const at = (index: number): PreviewAction => ({ handlerId, value: textAtIndex(grid, index) })
  return {
    down: grid.lowest === undefined || k > grid.lowest ? at(k - 1) : undefined,
    up: grid.highest === undefined || k < grid.highest ? at(k + 1) : undefined,
  }
}

/**
 * A slider: a track filled up to the value between a minus and a plus button.
 * The buttons and the left and right arrow keys of the focused track send the
 * decimal text of the neighbouring grid value, as the shells do.
 */
const renderSlider = (n: NodeOf<'slider'>, path: string): PreviewNode => {
  const grid = sliderGrid(n)
  const name = n.label === undefined ? 'Slider' : str(n.label)
  const k = grid ? indexOfValue(grid, num(n.value, 0)) : 0
  const highest = grid?.highest ?? 0
  const shown = grid ? Number(textAtIndex(grid, k)) : 0
  const { down, up } = stepActions(str(n.onChange), grid, k)
  const children: PreviewNode[] = []
  if (n.label !== undefined) {
    children.push(node('span', ['wear-control-label'], '', { text: str(n.label) }))
  }
  children.push(
    node('div', ['wear-slider-row'], '', {
      children: [
        stepButton('\u2212', name, 'decrease', down),
        node('div', ['wear-slider-track'], '', {
          attrs: {
            role: 'slider',
            tabindex: '0',
            'data-wear-focus': path,
            'aria-label': name,
            'aria-valuemin': formatNumber(num(n.min, 0)),
            'aria-valuemax': formatNumber(num(n.max, 1)),
            'aria-valuenow': formatNumber(shown),
            'aria-valuetext': formatNumber(shown),
          },
          keys: { ...(down ? { ArrowLeft: down } : {}), ...(up ? { ArrowRight: up } : {}) },
          children: [
            node('span', ['wear-slider-fill'], '', {
              attrs: { style: `width:${highest > 0 ? Math.round((k / highest) * 1000) / 10 : 0}%` },
            }),
          ],
        }),
        stepButton('+', name, 'increase', up),
      ],
    }),
  )
  return node('div', ['wear-slider', colorClass(n.color ?? 'accent')], path, {
    attrs: { role: 'group', 'aria-label': name },
    children,
  })
}

/** A stepper: minus, the value with its unit, plus; arrow keys move it by one step. */
const renderStepper = (n: NodeOf<'stepper'>, path: string): PreviewNode => {
  const value = num(n.value, 0)
  const grid = stepperGrid({ ...n, value })
  const name = n.label === undefined ? 'Stepper' : str(n.label)
  const { down, up } = stepActions(str(n.onChange), grid, grid ? indexOfValue(grid, value) : 0)
  const unit = n.unit === undefined ? '' : ` ${str(n.unit)}`
  const shown = `${formatNumber(value)}${unit}`
  const children: PreviewNode[] = []
  if (n.label !== undefined) {
    children.push(node('span', ['wear-control-label'], '', { text: str(n.label) }))
  }
  children.push(
    node('div', ['wear-stepper-row'], '', {
      children: [
        stepButton('\u2212', name, 'decrease', down),
        node('span', ['wear-stepper-value'], '', {
          attrs: {
            role: 'spinbutton',
            tabindex: '0',
            'data-wear-focus': path,
            'aria-label': name,
            'aria-valuenow': formatNumber(value),
            'aria-valuetext': shown,
            ...(typeof n.min === 'number' ? { 'aria-valuemin': formatNumber(n.min) } : {}),
            ...(typeof n.max === 'number' ? { 'aria-valuemax': formatNumber(n.max) } : {}),
          },
          keys: { ...(down ? { ArrowLeft: down } : {}), ...(up ? { ArrowRight: up } : {}) },
          text: shown,
        }),
        stepButton('+', name, 'increase', up),
      ],
    }),
  )
  return node('div', ['wear-stepper'], path, {
    attrs: { role: 'group', 'aria-label': name },
    children,
  })
}

/** A pill button; the selected one is filled and reports `aria-pressed`. */
const renderChip = (n: NodeOf<'chip'>, path: string): PreviewNode => {
  const leading = inlineGlyph(n.icon)
  const selected = n.selected === true
  return node('button', ['wear-chip', selected ? 'wear-chip-selected' : 'wear-chip-plain'], path, {
    attrs: { type: 'button', 'aria-pressed': selected ? 'true' : 'false' },
    children: [...leading, node('span', ['wear-chip-label'], '', { text: str(n.label) })],
    action: { handlerId: str(n.onTap) },
  })
}

/** A picker's wheel: the previous, the current and the next value, which the DOM mount turns. */
const wheelNode = (n: NodeOf<'picker'>, id: string, wrap: boolean): PreviewNode => {
  const column = pickerColumn(n)
  const index = column.indexOf(n.value)
  const shown = index ?? 0
  const at = (k: number): string => {
    if (wrap && column.count > 0)
      return column.text(((k % column.count) + column.count) % column.count)
    return k >= 0 && k < column.count ? column.text(k) : ''
  }
  const values: string[] = []
  const texts: string[] = []
  for (let k = 0; k < column.count; k++) {
    values.push(column.value(k))
    texts.push(column.text(k))
  }
  const name = str(n.label)
  const range = !Array.isArray(n.options)
  const role: Record<string, string> = range
    ? {
        role: 'spinbutton',
        'aria-valuenow': column.count > 0 ? column.value(shown) : '',
        'aria-valuetext': column.count > 0 ? column.text(shown) : '',
      }
    : { role: 'listbox' }
  const row = (cls: string, text: string, current: boolean): PreviewNode =>
    node('div', ['wear-wheel-row', cls], '', {
      attrs: range ? {} : { role: 'option', 'aria-selected': current ? 'true' : 'false' },
      text,
    })
  return node('div', ['wear-wheel'], '', {
    attrs: { ...role, tabindex: '0', 'aria-label': name, 'data-wear-focus': id },
    children: [
      row('wear-wheel-prev', at(shown - 1), false),
      row('wear-wheel-current', column.count > 0 ? column.text(shown) : '', true),
      row('wear-wheel-next', at(shown + 1), false),
    ],
    wheel: {
      id,
      handlerId: str(n.onChange),
      values,
      texts,
      payload: str(n.value),
      ...(index === undefined ? {} : { index }),
      wrap,
    },
  })
}

/**
 * A picker: a field with the label and the value, and a click opens the
 * picker on a surface over the screen (`renderSurface`), as each shell does.
 * A picker without values cannot be opened. A picker of a group is its value
 * in the group's field.
 */
const renderPicker = (n: NodeOf<'picker'>, path: string, ctx: Context): PreviewNode => {
  const column = pickerColumn(n)
  const name = str(n.label)
  const index = column.indexOf(n.value) ?? 0
  const shown = column.count > 0 ? column.text(index) : ''
  if (ctx.inGroup) {
    return node('span', ['wear-picker', 'wear-picker-in-group'], path, {
      attrs: { role: 'group', 'aria-label': name },
      children: [node('span', ['wear-picker-value'], '', { text: shown })],
    })
  }
  if (ctx.surface === path && ctx.found && column.count > 0) {
    ctx.found.node = n
  }
  return node('button', ['wear-picker-field'], path, {
    attrs: {
      type: 'button',
      'aria-label': `${name}, ${shown}`,
      ...(column.count > 0 ? {} : { disabled: '' }),
    },
    children: [
      node('span', ['wear-picker-field-label'], '', { text: name }),
      node('span', ['wear-picker-field-value'], '', { text: shown }),
    ],
    ...(column.count > 0 ? { opens: path } : {}),
  })
}

/**
 * An input: a field with the label above a text field that shows the value,
 * or the placeholder while the value is empty. Where each shell opens the
 * system's text input, the preview takes typing: Enter sends the text once
 * (`PreviewEntry`), and Escape or leaving the field sends nothing.
 */
const renderInput = (n: NodeOf<'input'>, path: string): PreviewNode => {
  const label = n.label === undefined ? undefined : str(n.label)
  const placeholder = n.placeholder === undefined ? undefined : str(n.placeholder)
  const maxLength = typeof n.maxLength === 'number' ? n.maxLength : undefined
  const field = node('input', ['wear-input-text'], '', {
    attrs: {
      type: 'text',
      value: str(n.value),
      'aria-label': label ?? placeholder ?? '',
      'data-wear-focus': `input:${path}`,
      enterkeyhint: 'done',
      ...(placeholder === undefined ? {} : { placeholder }),
      ...(maxLength === undefined ? {} : { maxlength: String(maxLength) }),
    },
    entry: {
      id: `input:${path}`,
      handlerId: str(n.onChange),
      payload: str(n.value),
      ...(maxLength === undefined ? {} : { maxLength }),
    },
  })
  return node('label', ['wear-input-field'], path, {
    children: [
      ...(label === undefined ? [] : [node('span', ['wear-input-label'], '', { text: label })]),
      field,
    ],
  })
}

/** The pickers of a group with their paths, as the renderers draw them: pickers with values only. */
const groupPickers = (n: NodeOf<'pickerGroup'>, path: string): [NodeOf<'picker'>, string][] => {
  const list = Array.isArray(n.body) ? n.body : []
  const segments = bodySegments(list)
  const out: [NodeOf<'picker'>, string][] = []
  layoutChildren('pickerGroup', list).forEach(({ index, node: child, refused }) => {
    const picker = child as NodeOf<'picker'>
    if (refused === undefined && pickerColumn(picker).count > 0) {
      out.push([picker, `${path}.body.${segments[index].segment}`])
    }
  })
  return out
}

/** The text between the pickers of a group. */
const separatorNode = (n: NodeOf<'pickerGroup'>): PreviewNode =>
  node('span', ['wear-picker-separator'], '', {
    attrs: { 'aria-hidden': 'true' },
    text: n.separator === undefined ? ' ' : str(n.separator),
  })

/** The children of a picker group with the separator between each two. */
const withSeparators = (n: NodeOf<'pickerGroup'>, children: PreviewNode[]): PreviewNode[] =>
  children.flatMap((child, index) => (index === 0 ? [child] : [separatorNode(n), child]))

/**
 * A picker group: one field with its label and each picker's value, with the
 * separator between them, and a click opens the pickers together on a
 * surface (`renderGroupSurface`).
 */
const renderPickerGroup = (n: NodeOf<'pickerGroup'>, path: string, ctx: Context): PreviewNode => {
  const name = str(n.label)
  const children = renderChildren(n.body, `${path}.body`, { ...ctx, inGroup: true }, 'pickerGroup')
  const row = node('div', ['wear-picker-group-row'], '', { children: withSeparators(n, children) })
  const pickers = groupPickers(n, path)
  if (ctx.surface === path && ctx.found && pickers.length > 0) {
    ctx.found.node = n
  }
  return node('button', ['wear-picker-field', 'wear-picker-group'], path, {
    attrs: {
      type: 'button',
      'aria-label': name,
      ...(pickers.length > 0 ? {} : { disabled: '' }),
    },
    children: [node('span', ['wear-picker-field-label'], '', { text: name }), row],
    ...(pickers.length > 0 ? { opens: path } : {}),
  })
}

/**
 * What every surface has: the dialog with its label, then the given wheels,
 * then the confirm button. In the watchOS skin a close button stands at the
 * top, as the sheet of the watchOS shell has one; Escape closes a surface in
 * either skin, without an action.
 */
const surfaceNode = (
  label: string,
  path: string,
  skin: Skin | undefined,
  wheels: PreviewNode,
): PreviewNode =>
  node('div', ['wear-surface'], '', {
    attrs: { role: 'dialog', 'aria-label': label, 'data-wear-surface': path },
    children: [
      ...(skin === 'wearos'
        ? []
        : [
            node('button', ['wear-surface-close'], '', {
              attrs: { type: 'button', 'aria-label': 'Close' },
              text: '\u00d7',
              closes: true,
            }),
          ]),
      node('span', ['wear-surface-label'], '', { text: label }),
      wheels,
      node('button', ['wear-surface-confirm'], '', {
        attrs: { type: 'button', 'aria-label': 'Confirm' },
        text: '\u2713',
        confirms: true,
      }),
    ],
  })

/**
 * The surface of an open picker group: a wheel per picker with the separator
 * between them, and a confirm button that sends one action for each wheel
 * that does not rest on its payload's value. In the Wear OS skin each wheel
 * repeats its values with its own `wrap`; the watchOS shell does not read it.
 */
const renderGroupSurface = (n: NodeOf<'pickerGroup'>, path: string, skin?: Skin): PreviewNode =>
  surfaceNode(
    str(n.label),
    path,
    skin,
    node('div', ['wear-picker-group-row'], '', {
      children: withSeparators(
        n,
        groupPickers(n, path).map(([picker, childPath]) =>
          wheelNode(picker, `surface:${childPath}`, skin === 'wearos' && picker.wrap === true),
        ),
      ),
    }),
  )

/**
 * The surface of an open picker: the wheel and a confirm button that sends the
 * value it rests on when that is not the payload's, and closes the surface.
 * In the Wear OS skin the values repeat with `wrap`.
 */
const renderSurface = (n: NodeOf<'picker'>, path: string, skin?: Skin): PreviewNode =>
  surfaceNode(
    str(n.label),
    path,
    skin,
    wheelNode(n, `surface:${path}`, skin === 'wearos' && n.wrap === true),
  )

const RENDERERS: Renderers = {
  text: (n, path) =>
    node(
      'p',
      ['wear-text', `wear-role-${pick(n.role, TEXT_ROLES, 'body')}`, colorClass(n.color)],
      path,
      {
        text: str(n.value),
      },
    ),
  metric: (n, path) => {
    const row = [node('span', ['wear-metric-value'], '', { text: str(n.value) })]
    if (n.unit !== undefined) {
      row.push(node('span', ['wear-metric-unit'], '', { text: str(n.unit) }))
    }
    return node('div', ['wear-metric', colorClass(n.color)], path, {
      children: [
        node('span', ['wear-metric-label'], '', { text: str(n.label) }),
        node('div', ['wear-metric-row'], '', { children: row }),
      ],
    })
  },
  list: renderList,
  button: (n, path) => {
    const leading = inlineGlyph(n.icon)
    // The glyph alone only with iconOnly and a glyph the preview can draw; the
    // label stays the accessible name.
    const glyphOnly = n.iconOnly === true && leading.length > 0
    const classes = [
      'wear-button',
      `wear-button-${pick(n.role, BUTTON_ROLES, 'default')}`,
      ...(n.primaryAction === true ? ['wear-primary-action'] : []),
      ...(leading.length > 0 ? ['wear-button-icon'] : []),
      ...(glyphOnly ? ['wear-button-glyph'] : []),
    ]
    return node('button', classes, path, {
      attrs: {
        type: 'button',
        ...(glyphOnly ? { 'aria-label': str(n.label) } : {}),
        ...(n.primaryAction === true
          ? { title: 'Primary action: Double Tap on watchOS, the multifunction button on Wear OS' }
          : {}),
      },
      ...(glyphOnly
        ? { children: leading }
        : leading.length > 0
          ? { children: [...leading, node('span', [], '', { text: str(n.label) })] }
          : { text: str(n.label) }),
      action: { handlerId: str(n.onTap) },
    })
  },
  progressRing: renderRing,
  spacer: (_n, path) => node('div', ['wear-spacer'], path),
  card: (n, path, ctx) =>
    node('div', ['wear-card'], path, { children: renderChildren(n.body, `${path}.body`, ctx) }),
  stack: (n, path, ctx) =>
    node(
      'div',
      [
        'wear-stack',
        `wear-gap-${pick(n.gap, GAPS, 'medium')}`,
        `wear-align-${pick(n.align, STACK_ALIGNMENTS, 'center')}`,
      ],
      path,
      { children: renderChildren(n.body, `${path}.body`, ctx, 'stack') },
    ),
  // The children side by side; after the frame is in the page, the DOM mount
  // runs rowPlan over their measured widths and draws a row that does not fit
  // top to bottom (`wear-row-stacked`).
  row: (n, path, ctx) =>
    node(
      'div',
      [
        'wear-layout-row',
        `wear-gap-${pick(n.gap, GAPS, 'medium')}`,
        `wear-align-${pick(n.align, ROW_ALIGNMENTS, 'center')}`,
        `wear-arrange-${pick(n.arrange, ROW_ARRANGEMENTS, 'equal')}`,
      ],
      path,
      { children: renderChildren(n.body, `${path}.body`, { ...ctx, inRow: true }, 'row') },
    ),
  toggle: (n, path) =>
    node('button', ['wear-toggle', n.value ? 'wear-on' : 'wear-off'], path, {
      attrs: { type: 'button', role: 'switch', 'aria-checked': n.value ? 'true' : 'false' },
      children: [
        node('span', ['wear-toggle-label'], '', { text: str(n.label) }),
        node('span', ['wear-toggle-track'], '', {
          children: [node('span', ['wear-toggle-thumb'])],
        }),
      ],
      action: { handlerId: str(n.onChange), value: String(!n.value) },
    }),
  sectionHeader: (n, path) => node('h2', ['wear-section-header'], path, { text: str(n.label) }),
  divider: (_n, path) => node('hr', ['wear-divider'], path),
  icon: (n, path) =>
    glyph(
      n.name,
      [`wear-icon-${pick(n.size, ICON_SIZES, 'medium')}`, colorClass(n.color)],
      path,
      str(n.name).replace(/-/g, ' '),
    ) ?? node('div', ['wear-unsupported'], path, { text: `unsupported: icon ${str(n.name)}` }),
  image: (n, path, ctx) => renderImage(n, path, ctx.assetBase),
  slider: renderSlider,
  stepper: renderStepper,
  chip: renderChip,
  picker: renderPicker,
  pickerGroup: renderPickerGroup,
  input: renderInput,
}

const renderBody = (value: unknown, path: string, ctx: Context): PreviewNode => {
  const type = (value as { type?: unknown } | null)?.type
  if (typeof type === 'string' && Object.prototype.hasOwnProperty.call(RENDERERS, type)) {
    const render = RENDERERS[type as BodyNode['type']] as (
      n: unknown,
      path: string,
      ctx: Context,
    ) => PreviewNode
    return render(value, path, ctx)
  }
  return node('div', ['wear-unsupported'], path, { text: `unsupported: ${str(type)}` })
}

/** The node types this renderer draws, besides the `screen` root. */
export const RENDERED_NODE_TYPES: readonly string[] = Object.keys(RENDERERS)

const styleOf = (declarations: Record<string, string>): string =>
  Object.keys(declarations)
    .map(name => `${name}:${declarations[name]}`)
    .join(';')

/** What the DOM mount keeps between draws and the virtual tree shows. */
export interface PreviewState {
  /** The payload path of the picker whose surface is open. */
  surface?: string
}

/**
 * Turn a render payload into a virtual tree: the device frame, an optional back
 * button, the screen title and the body, and over them the surface of an open
 * picker when `state` names one the payload has. Pure; no DOM needed.
 */
export const renderPreview = (
  payload: RenderPayload,
  options: PreviewOptions,
  state: PreviewState = {},
): PreviewNode => {
  const size = resolveSize(options)
  const frameClasses = [
    'wear-device',
    `wear-skin-${options.skin === 'wearos' ? 'wearos' : 'watchos'}`,
    size.round ? 'wear-shape-round' : 'wear-shape-rect',
    ...(options.dimmed === true ? ['wear-dimmed'] : []),
  ]
  const style = styleOf({
    width: `${size.width}px`,
    height: `${size.height}px`,
    ...themeVariables(payload.theme),
  })
  const frame = (children: PreviewNode[]) =>
    node('div', frameClasses, '', { attrs: { style }, children })

  if (payload.version !== SCHEMA_VERSION) {
    return frame([
      node('div', ['wear-screen'], '', {
        children: [node('p', ['wear-update-message'], '', { text: UPDATE_MESSAGE })],
      }),
    ])
  }

  const screen = payload.screen
  const content: PreviewNode[] = []
  if (screen?.title) {
    content.push(node('h1', ['wear-title'], '', { text: screen.title }))
  }
  const skin: Skin = options.skin === 'wearos' ? 'wearos' : 'watchos'
  const found: { node?: NodeOf<'picker'> | NodeOf<'pickerGroup'> } = {}
  content.push(
    node('div', ['wear-body'], '', {
      children: renderChildren(screen?.body, 'body', {
        assetBase: options.assetBase,
        skin,
        surface: state.surface,
        found,
        dimmed: options.dimmed === true,
      }),
    }),
  )

  const children: PreviewNode[] = []
  if (payload.canGoBack) {
    children.push(
      node('button', ['wear-back'], '', {
        attrs: { type: 'button', 'aria-label': 'Back' },
        text: '‹',
        action: { handlerId: BACK_HANDLER },
      }),
    )
  }
  children.push(node('div', ['wear-screen'], 'screen', { children: content }))
  if (found.node && state.surface !== undefined) {
    children.push(
      found.node.type === 'pickerGroup'
        ? renderGroupSurface(found.node, state.surface, skin)
        : renderSurface(found.node, state.surface, skin),
    )
  }
  return frame(children)
}
