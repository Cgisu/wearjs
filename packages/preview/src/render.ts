import type { BodyNode, ListItem, RenderPayload } from '@wearjs/ui'
import { resolveSize, type PreviewOptions } from './devices'
import { ICON_DRAWINGS } from './icons'
import { themeVariables } from './theme'
import type { PreviewAction, PreviewNode } from './vnode'

/**
 * The newest schema version this renderer draws. Kept as a literal so the
 * browser bundle needs nothing from the schema modules; a test pins it to the
 * schema's own constant.
 */
export const SUPPORTED_SCHEMA_VERSION = 1

/** Reserved handler id for the back affordance and the Escape key. */
export const BACK_HANDLER = '__back'

const COLORS: readonly string[] = ['default', 'accent', 'positive', 'warning', 'critical', 'muted']
const TEXT_ROLES: readonly string[] = ['title', 'body', 'caption']
const BUTTON_ROLES: readonly string[] = ['primary', 'destructive']
const ICON_SIZES: readonly string[] = ['small', 'medium', 'large']

export const UPDATE_MESSAGE =
  'This app was built for a newer wear.js than this preview supports. Update @wearjs/preview.'

const node = (
  tag: string,
  classes: string[],
  path = '',
  extra: Partial<Pick<PreviewNode, 'attrs' | 'text' | 'children' | 'action'>> = {},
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
const glyph = (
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
        attrs: { d: drawing.d },
      }),
    ],
  })
}

/** The glyph before the label of a button or list row; none for an unknown name. */
const inlineGlyph = (name: unknown): PreviewNode[] => {
  const drawn = name === undefined ? undefined : glyph(name, ['wear-icon-inline'])
  return drawn ? [drawn] : []
}

type NodeOf<T extends BodyNode['type']> = Extract<BodyNode, { type: T }>
type Renderers = { [T in BodyNode['type']]: (n: NodeOf<T>, path: string) => PreviewNode }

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

const renderChildren = (nodes: unknown, path: string): PreviewNode[] =>
  (Array.isArray(nodes) ? nodes : []).map((child, i) => renderBody(child, `${path}.${i}`))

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
    const classes = ['wear-button', `wear-button-${pick(n.role, BUTTON_ROLES, 'default')}`]
    return node('button', leading.length > 0 ? [...classes, 'wear-button-icon'] : classes, path, {
      attrs: { type: 'button' },
      ...(leading.length > 0
        ? { children: [...leading, node('span', [], '', { text: str(n.label) })] }
        : { text: str(n.label) }),
      action: { handlerId: str(n.onTap) },
    })
  },
  progressRing: renderRing,
  spacer: (_n, path) => node('div', ['wear-spacer'], path),
  card: (n, path) =>
    node('div', ['wear-card'], path, { children: renderChildren(n.body, `${path}.body`) }),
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
}

const renderBody = (value: unknown, path: string): PreviewNode => {
  const type = (value as { type?: unknown } | null)?.type
  if (typeof type === 'string' && Object.prototype.hasOwnProperty.call(RENDERERS, type)) {
    const render = RENDERERS[type as BodyNode['type']] as (n: unknown, path: string) => PreviewNode
    return render(value, path)
  }
  return node('div', ['wear-unsupported'], path, { text: `unsupported: ${str(type)}` })
}

/** The node types this renderer draws, besides the `screen` root. */
export const RENDERED_NODE_TYPES: readonly string[] = Object.keys(RENDERERS)

const styleOf = (declarations: Record<string, string>): string =>
  Object.keys(declarations)
    .map(name => `${name}:${declarations[name]}`)
    .join(';')

/**
 * Turn a render payload into a virtual tree: the device frame, an optional back
 * button, the screen title and the body. Pure; no DOM needed.
 */
export const renderPreview = (payload: RenderPayload, options: PreviewOptions): PreviewNode => {
  const size = resolveSize(options)
  const frameClasses = [
    'wear-device',
    `wear-skin-${options.skin === 'wearos' ? 'wearos' : 'watchos'}`,
    size.round ? 'wear-shape-round' : 'wear-shape-rect',
  ]
  const style = styleOf({
    width: `${size.width}px`,
    height: `${size.height}px`,
    ...themeVariables(payload.theme),
  })
  const frame = (children: PreviewNode[]) =>
    node('div', frameClasses, '', { attrs: { style }, children })

  if (payload.version > SUPPORTED_SCHEMA_VERSION) {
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
  content.push(node('div', ['wear-body'], '', { children: renderChildren(screen?.body, 'body') }))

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
  return frame(children)
}
