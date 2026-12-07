import type { BodyNode, RenderPayload } from '@wearjs/ui'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  ICONS,
  ICON_NAMES,
  IMAGE_SRC_PATTERN as SCHEMA_IMAGE_SRC,
  NODE_KEY_MAX_LENGTH,
  NODE_SPECS,
} from '@wearjs/ui/schema'
import {
  BACK_ACTION,
  BUTTON_ROLES,
  GLANCE_COLORS,
  ICON_SIZES,
  SCHEMA_VERSION,
  TEXT_ROLES,
} from '../../ui/src/schema/nodes'
import {
  BACK_HANDLER,
  DEFAULT_THEME,
  ICON_DRAWINGS,
  DEVICE_SIZES,
  IMAGE_SRC_PATTERN,
  PREVIEW_CSS,
  RENDERED_NODE_TYPES,
  renderPreview,
  toHtml,
  type PreviewNode,
} from './index'
import { bodySegments, dimmedNode } from './render'

const payload = JSON.parse(
  readFileSync(join(__dirname, '../../ui/src/fixtures/all-nodes.json'), 'utf8'),
) as RenderPayload
const options = { skin: 'watchos' } as const

const walk = (node: PreviewNode, visit: (n: PreviewNode) => void): void => {
  visit(node)
  node.children.forEach(child => walk(child, visit))
}
const all = (node: PreviewNode): PreviewNode[] => {
  const out: PreviewNode[] = []
  walk(node, n => out.push(n))
  return out
}
const byClass = (node: PreviewNode, cls: string): PreviewNode[] =>
  all(node).filter(n => n.classes.includes(cls))
const textOf = (node: PreviewNode): string =>
  (node.text ?? '') + node.children.map(textOf).join(' ')
const withBody = (body: unknown[], extra: Partial<RenderPayload> = {}): RenderPayload =>
  ({ version: 1, screen: { type: 'screen', body }, canGoBack: false, ...extra }) as RenderPayload

// `screen` is the payload's screen node; every other path is relative to it. A
// `k:<key>` segment is the first node of the body with that key.
const resolve = (root: RenderPayload, path: string): unknown =>
  (path === 'screen' ? [] : path.split('.')).reduce<unknown>((acc, segment) => {
    if (segment.startsWith('k:') && Array.isArray(acc)) {
      const key = decodeURIComponent(segment.slice(2))
      return acc.find(node => (node as { key?: unknown } | null)?.key === key)
    }
    return (acc as Record<string, unknown>)?.[segment]
  }, root.screen)

describe('constants stay in step with the schema', () => {
  it('pins the reserved back id', () => {
    expect(BACK_HANDLER).toBe(BACK_ACTION)
  })

  it('matches the schema enums used for class names', () => {
    const tree = renderPreview(
      withBody(
        GLANCE_COLORS.map(color => ({ type: 'text', value: color, color })).concat(
          TEXT_ROLES.map(role => ({ type: 'text', value: role, role })) as never,
        ),
      ),
      options,
    )
    expect(byClass(tree, 'wear-text').map(n => n.classes.join(' '))).toEqual(
      expect.arrayContaining([
        ...GLANCE_COLORS.map(c => expect.stringContaining(`wear-color-${c}`)),
        ...TEXT_ROLES.map(r => expect.stringContaining(`wear-role-${r}`)),
      ]),
    )
    const buttons = renderPreview(
      withBody(BUTTON_ROLES.map(role => ({ type: 'button', label: role, onTap: 'h', role }))),
      options,
    )
    BUTTON_ROLES.forEach(role => expect(byClass(buttons, `wear-button-${role}`)).toHaveLength(1))
  })
})

describe('node coverage', () => {
  it('has a renderer for every node type in NODE_SPECS', () => {
    const types = Object.keys(NODE_SPECS).filter(t => t !== 'screen')
    expect([...RENDERED_NODE_TYPES].sort()).toEqual(types.sort())
    for (const type of types) {
      // An icon needs a name and an image a source; every other node renders from its type alone.
      const sample =
        type === 'icon'
          ? { type, name: ICON_NAMES[0] }
          : type === 'image'
            ? { type, src: 'assets/a.png' }
            : { type }
      const tree = renderPreview(withBody([sample]), options)
      expect(byClass(tree, 'wear-unsupported')).toHaveLength(0)
      expect(all(tree).some(n => n.path === 'body.0')).toBe(true)
    }
  })

  it('renders every fixture node with its class and text', () => {
    const tree = renderPreview(payload, options)
    const at = (path: string) => all(tree).find(n => n.path === path) as PreviewNode
    expect(at('screen').classes).toContain('wear-screen')
    expect(textOf(byClass(tree, 'wear-title')[0])).toBe('Everything')
    expect(at('body.0').classes).toContain('wear-section-header')
    expect(at('body.0').text).toBe('Summary')
    expect(at('body.1').classes).toEqual(
      expect.arrayContaining(['wear-text', 'wear-role-title', 'wear-color-accent']),
    )
    expect(at('body.1').text).toBe('Hello')
    expect(at('body.2').classes).toEqual(
      expect.arrayContaining(['wear-metric', 'wear-color-positive']),
    )
    expect(textOf(at('body.2'))).toContain('Heart rate')
    expect(textOf(at('body.2'))).toContain('72')
    expect(textOf(at('body.2'))).toContain('bpm')
    expect(at('body.3').classes).toEqual(
      expect.arrayContaining(['wear-ring', 'wear-color-warning']),
    )
    expect(at('body.3').attrs['aria-valuenow']).toBe('65')
    expect(textOf(at('body.3'))).toContain('Daily goal')
    expect(at('body.4').classes).toContain('wear-divider')
    expect(at('body.5').classes).toContain('wear-list')
    expect(textOf(at('body.5.items.0'))).toContain('Outdoor Run')
    expect(textOf(at('body.5.items.0'))).toContain('5.2 km')
    expect(at('body.6').classes).toEqual(
      expect.arrayContaining(['wear-button', 'wear-button-destructive']),
    )
    expect(textOf(at('body.6')).trim()).toBe('Stop')
    expect(at('body.6').children[0].classes).toContain('wear-icon-inline')
    expect(at('body.7').classes).toEqual(expect.arrayContaining(['wear-toggle', 'wear-on']))
    expect(at('body.7').attrs['aria-checked']).toBe('true')
    expect(at('body.8').classes).toContain('wear-spacer')
    expect(at('body.k:settings').classes).toContain('wear-card')
    expect(at('body.k:settings').attrs['data-wear-key']).toBe('settings')
    expect(at('body.k:settings.body.0').classes).toContain('wear-role-caption')
    expect(at('body.k:settings.body.0').attrs).not.toHaveProperty('data-wear-key')
    expect(at('body.k:settings.body.k:inner').classes).toContain('wear-button-primary')
    expect(at('body.k:settings.body.k:inner').classes).toContain('wear-primary-action')
    expect(at('body.6').classes).not.toContain('wear-primary-action')
    expect(at('body.k:settings.body.2.body.k:alert').classes).toContain('wear-color-critical')
    expect(at('body.10').classes).toEqual(
      expect.arrayContaining(['wear-icon', 'wear-icon-large', 'wear-color-critical']),
    )
    expect(at('body.5.items.0').classes).toContain('wear-row-icon')
  })

  it('gives each source node a unique path that resolves in the payload', () => {
    const tree = renderPreview(payload, options)
    const paths = all(tree)
      .map(n => n.path)
      .filter(Boolean)
    expect(new Set(paths).size).toBe(paths.length)
    for (const path of paths) {
      expect(resolve(payload, path)).toBeDefined()
      const html = toHtml(all(tree).find(n => n.path === path) as PreviewNode)
      expect(html).toContain(`data-wear-path="${path}"`)
    }
    expect(paths).toEqual(
      expect.arrayContaining(['screen', 'body.5.items.1', 'body.k:settings.body.2.body.0']),
    )
  })
})

describe('the dimmed screen', () => {
  const body = [
    { type: 'text', value: '5:12', dimmed: 'placeholder' },
    { type: 'metric', label: 'HR', value: '72', unit: 'bpm', dimmed: 'placeholder' },
    { type: 'button', label: 'Stop', onTap: 'h1', dimmed: 'hide' },
    { type: 'text', value: 'Plain' },
  ]

  it('draws the hints only while dimmed, and marks the frame', () => {
    const on = renderPreview(withBody(body), options)
    expect(textOf(on)).toContain('5:12')
    expect(byClass(on, 'wear-dimmed-hide')).toHaveLength(0)
    expect(byClass(on, 'wear-device')[0].classes).not.toContain('wear-dimmed')

    const dimmed = renderPreview(withBody(body), { ...options, dimmed: true })
    expect(byClass(dimmed, 'wear-device')[0].classes).toContain('wear-dimmed')
    expect(textOf(dimmed)).not.toContain('5:12')
    expect(textOf(dimmed)).not.toContain('72')
    expect(byClass(dimmed, 'wear-metric-value').map(textOf)).toEqual(['--'])
    const hidden = byClass(dimmed, 'wear-dimmed-hide')
    expect(hidden).toHaveLength(1)
    expect(hidden[0].attrs['aria-hidden']).toBe('true')
    expect(hidden[0].attrs['data-wear-dimmed']).toBe('hide')
    expect(textOf(dimmed)).toContain('Plain')
  })

  it('draws a placeholder only on text and metric', () => {
    expect(dimmedNode({ type: 'button', label: 'B', dimmed: 'placeholder' }, true)).toEqual({
      type: 'button',
      label: 'B',
      dimmed: 'placeholder',
    })
    expect(dimmedNode({ type: 'text', value: 'x', dimmed: 'placeholder' }, false)).toEqual({
      type: 'text',
      value: 'x',
      dimmed: 'placeholder',
    })
  })
})

describe('actions', () => {
  const tree = renderPreview(payload, options)
  const at = (path: string) => all(tree).find(n => n.path === path) as PreviewNode

  it('button sends its handler id', () => {
    expect(at('body.6').action).toEqual({ handlerId: 'h2' })
  })

  it('list rows send the item id', () => {
    expect(at('body.5.items.0').action).toEqual({ handlerId: 'h1', value: 'run' })
    expect(at('body.5.items.1').action).toEqual({ handlerId: 'h1', value: 'swim' })
  })

  it('toggle sends the flipped boolean as a string', () => {
    expect(at('body.7').action).toEqual({ handlerId: 'h3', value: 'false' })
    const off = renderPreview(
      withBody([{ type: 'toggle', label: 'x', value: false, onChange: 'h' }]),
      options,
    )
    expect(byClass(off, 'wear-toggle')[0].action).toEqual({ handlerId: 'h', value: 'true' })
  })

  it('back sends the reserved id only when the stack can pop', () => {
    expect(byClass(tree, 'wear-back')[0].action).toEqual({ handlerId: '__back' })
    const root = renderPreview({ ...payload, canGoBack: false }, options)
    expect(byClass(root, 'wear-back')).toHaveLength(0)
  })

  it('a list without onSelect has no action', () => {
    const list = renderPreview(
      withBody([{ type: 'list', items: [{ id: 'a', label: 'A' }] }]),
      options,
    )
    const rows = byClass(list, 'wear-row')
    expect(rows).toHaveLength(1)
    expect(rows[0].action).toBeUndefined()
    expect(rows[0].tag).toBe('div')
  })
})

describe('theme', () => {
  const styleOf = (p: RenderPayload) => renderPreview(p, options).attrs.style

  it('sets variables from the payload theme and falls back to brand defaults', () => {
    const themed = styleOf(payload)
    expect(themed).toContain('--wear-accent:#33aaff')
    expect(themed).toContain(`--wear-warning:${DEFAULT_THEME.warning}`)
    const plain = styleOf(withBody([]))
    expect(plain).toContain(`--wear-accent:${DEFAULT_THEME.accent}`)
    expect(plain).toContain(`--wear-muted:${DEFAULT_THEME.muted}`)
  })

  it('ignores malformed theme values', () => {
    const style = styleOf(withBody([], { theme: { accent: 'red;}</style>' } }))
    expect(style).toContain(`--wear-accent:${DEFAULT_THEME.accent}`)
    expect(style).not.toContain('red')
  })

  it('defines every semantic class in the stylesheet', () => {
    for (const color of GLANCE_COLORS) {
      expect(PREVIEW_CSS).toContain(`.wear-color-${color}`)
    }
  })
})

describe('toHtml', () => {
  it('escapes text and attribute values', () => {
    const tree = renderPreview(
      withBody([
        { type: 'button', label: `a <b> & "c" 'd'`, onTap: 'h' },
        { type: 'text', value: '</p><script>x</script>' },
      ]),
      options,
    )
    const html = toHtml(tree)
    expect(html).toContain('a &lt;b&gt; &amp; "c" \'d\'')
    expect(html).toContain('&lt;/p&gt;&lt;script&gt;')
    expect(html).not.toContain('<script>')
    const attr = toHtml({
      tag: 'div',
      attrs: { title: `"><i> & '` },
      classes: ['a"b'],
      children: [],
      path: '',
    })
    expect(attr).toBe(`<div class="a&quot;b" title="&quot;&gt;&lt;i&gt; &amp; &#39;"></div>`)
  })

  it('writes void elements without a closing tag', () => {
    const html = toHtml(renderPreview(withBody([{ type: 'divider' }]), options))
    expect(html).toContain('<hr class="wear-divider" data-wear-path="body.0">')
    expect(html).not.toContain('</hr>')
  })
})

describe('icons', () => {
  it('draws every name of the schema table, and only those', () => {
    const undrawn = ICON_NAMES.filter(
      name => !Object.prototype.hasOwnProperty.call(ICON_DRAWINGS, name),
    )
    expect(undrawn).toEqual([])
    expect(Object.keys(ICON_DRAWINGS).sort()).toEqual([...ICON_NAMES].sort())
    for (const [name, drawing] of Object.entries(ICON_DRAWINGS)) {
      expect(drawing.d).toMatch(/^M[-0-9A-Za-z .,]+$/)
      expect(drawing.d.length).toBeGreaterThan(8)
      expect(typeof drawing.fill).toBe('boolean')
      expect(name).toBe(name.toLowerCase())
    }
    // Two names never share a drawing, unless they differ in fill (outline versions).
    const keys = Object.values(ICON_DRAWINGS).map(d => `${d.d}|${d.fill}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('draws the names that have a path in the schema from that very path, filled', () => {
    const rows = ICON_NAMES.flatMap(name => {
      const glyph: { path?: string; fillRule?: string } = ICONS[name]
      return glyph.path === undefined ? [] : [[name, glyph] as const]
    })
    expect(rows).toHaveLength(17)
    for (const [name, glyph] of rows) {
      expect(ICON_DRAWINGS[name].d).toBe(glyph.path)
      expect(ICON_DRAWINGS[name].fill).toBe(true)
      expect(ICON_DRAWINGS[name].fillRule).toBe(glyph.fillRule)
      const tree = renderPreview(withBody([{ type: 'icon', name }]), options)
      const drawn = byClass(tree, 'wear-icon')[0].children[0]
      expect(drawn.classes).toContain('wear-icon-fill')
      expect(drawn.attrs.d).toBe(glyph.path)
      expect(drawn.attrs['fill-rule']).toBe(glyph.fillRule)
    }
    expect(rows.some(([, glyph]) => glyph.fillRule === 'evenodd')).toBe(true)
  })

  it('renders an icon node as an inline svg with size and semantic color classes', () => {
    for (const name of ICON_NAMES) {
      const tree = renderPreview(
        withBody([{ type: 'icon', name, color: 'warning', size: 'large' }]),
        options,
      )
      const svg = all(tree).find(n => n.path === 'body.0') as PreviewNode
      expect(svg.tag).toBe('svg')
      expect(svg.attrs.viewBox).toBe('0 0 24 24')
      expect(svg.attrs.role).toBe('img')
      expect(svg.attrs['aria-label']).toBe(name.replace(/-/g, ' '))
      expect(svg.classes).toEqual(
        expect.arrayContaining(['wear-icon', 'wear-icon-large', 'wear-color-warning']),
      )
      expect(svg.children).toHaveLength(1)
      expect(svg.children[0].tag).toBe('path')
      expect(svg.children[0].attrs.d).toBe(ICON_DRAWINGS[name].d)
    }
  })

  it('defaults to medium and default color, and maps every size to a class', () => {
    const plain = renderPreview(withBody([{ type: 'icon', name: 'heart' }]), options)
    expect(byClass(plain, 'wear-icon')[0].classes).toEqual(
      expect.arrayContaining(['wear-icon-medium', 'wear-color-default']),
    )
    for (const size of ICON_SIZES) {
      const tree = renderPreview(withBody([{ type: 'icon', name: 'heart', size }]), options)
      expect(byClass(tree, `wear-icon-${size}`)).toHaveLength(1)
      expect(PREVIEW_CSS).toContain(`.wear-icon-${size} {`)
    }
  })

  it('serializes to inline svg markup coloured through the CSS variables', () => {
    const html = toHtml(
      renderPreview(withBody([{ type: 'icon', name: 'star', color: 'accent' }]), options),
    )
    expect(html).toContain('<svg class="wear-icon wear-icon-medium wear-color-accent"')
    expect(html).toContain('<path class="wear-icon-fill" d="')
    expect(PREVIEW_CSS).toContain('.wear-color-accent { --wear-c: var(--wear-accent); }')
    expect(PREVIEW_CSS).toContain('color: var(--wear-c, currentColor)')
  })

  it('shows the unsupported placeholder for a name the preview does not draw', () => {
    const tree = renderPreview(
      withBody([{ type: 'icon', name: 'rocket' }, { type: 'icon' }] as never),
      options,
    )
    expect(byClass(tree, 'wear-unsupported').map(n => n.text)).toEqual([
      'unsupported: icon rocket',
      'unsupported: icon ',
    ])
  })

  it('draws the glyph before the label of a button and of a list row', () => {
    const tree = renderPreview(
      withBody([
        { type: 'button', label: 'Go', onTap: 'h1', icon: 'play' },
        { type: 'button', label: 'Plain', onTap: 'h2' },
        {
          type: 'list',
          onSelect: 'h3',
          items: [
            { id: 'a', label: 'A', detail: 'd', icon: 'home' },
            { id: 'b', label: 'B' },
            { id: 'c', label: 'C', icon: 'rocket' },
          ],
        },
      ] as never),
      options,
    )
    const at = (path: string) => all(tree).find(n => n.path === path) as PreviewNode
    const withIcon = at('body.0')
    expect(withIcon.classes).toContain('wear-button-icon')
    expect(withIcon.children.map(n => n.tag)).toEqual(['svg', 'span'])
    expect(withIcon.children[0].classes).toContain('wear-icon-inline')
    expect(withIcon.children[0].attrs['aria-hidden']).toBe('true')
    expect(textOf(withIcon).trim()).toBe('Go')
    expect(withIcon.action).toEqual({ handlerId: 'h1' })
    // Without an icon the button is unchanged.
    expect(at('body.1').text).toBe('Plain')
    expect(at('body.1').children).toEqual([])

    const row = at('body.2.items.0')
    expect(row.classes).toContain('wear-row-icon')
    expect(row.children[0].tag).toBe('svg')
    expect(textOf(row)).toContain('A')
    expect(textOf(row)).toContain('d')
    expect(at('body.2.items.1').classes).not.toContain('wear-row-icon')
    // An unknown name leaves the row without a glyph and keeps the label.
    expect(at('body.2.items.2').classes).not.toContain('wear-row-icon')
    expect(textOf(at('body.2.items.2'))).toBe('C')
    expect(ICONS.play.sf).toBe('play.fill')
  })
})

describe('fallbacks and frames', () => {
  it('shows a placeholder for an unknown node type', () => {
    const tree = renderPreview(withBody([{ type: 'hologram' }, null, 5] as BodyNode[]), options)
    const placeholders = byClass(tree, 'wear-unsupported')
    expect(placeholders.map(n => n.text)).toEqual([
      'unsupported: hologram',
      'unsupported: ',
      'unsupported: ',
    ])
  })

  it.each([SCHEMA_VERSION + 1, SCHEMA_VERSION - 1])(
    'replaces the tree with a mismatch message for schema version %p',
    version => {
      const tree = renderPreview({ ...payload, version }, options)
      expect(byClass(tree, 'wear-update-message')).toHaveLength(1)
      expect(textOf(tree)).toContain('Install one version of every @wearjs package')
      expect(all(tree).filter(n => n.path)).toHaveLength(0)
    },
  )

  it('produces skin and shape classes and sizes for both skins', () => {
    const rect = renderPreview(payload, { skin: 'watchos', size: 'watchos-41' })
    expect(rect.classes).toEqual(
      expect.arrayContaining(['wear-device', 'wear-skin-watchos', 'wear-shape-rect']),
    )
    expect(rect.attrs.style).toContain('width:176px;height:215px')
    const round = renderPreview(payload, { skin: 'wearos', size: 'wearos-small' })
    expect(round.classes).toEqual(
      expect.arrayContaining(['wear-device', 'wear-skin-wearos', 'wear-shape-round']),
    )
    expect(round.attrs.style).toContain('width:192px;height:192px')
  })

  it('defaults the size per skin', () => {
    expect(renderPreview(payload, { skin: 'watchos' }).classes).toContain('wear-shape-rect')
    expect(renderPreview(payload, { skin: 'wearos' }).classes).toContain('wear-shape-round')
  })

  it('lists sizes with a width, height and shape', () => {
    for (const size of Object.values(DEVICE_SIZES)) {
      expect(size.width).toBeGreaterThan(0)
      expect(size.height).toBeGreaterThan(0)
      expect(typeof size.round).toBe('boolean')
    }
    expect(Object.keys(DEVICE_SIZES)).toEqual(
      expect.arrayContaining(['watchos-41', 'watchos-45', 'watchos-49']),
    )
  })
})

describe('image nodes', () => {
  const image = (props: Record<string, unknown>) =>
    withBody([{ type: 'image', src: 'assets/route.png', ...props }])
  const first = (tree: PreviewNode, tag: string): PreviewNode =>
    all(tree).find(n => n.tag === tag) as PreviewNode

  it('keeps the source rule in step with the schema', () => {
    expect(IMAGE_SRC_PATTERN).toBe(SCHEMA_IMAGE_SRC)
  })

  it('draws an img of the asset base and the source, with sizing from the props', () => {
    const tree = renderPreview(image({ alt: 'Route map', height: 80, fit: 'cover', radius: 12 }), {
      ...options,
      assetBase: '/__wear/',
    })
    const img = first(tree, 'img')
    expect(img.attrs.src).toBe('/__wear/assets/route.png')
    expect(img.attrs.alt).toBe('Route map')
    expect(img.attrs.style).toBe('height:80px;border-radius:12px')
    expect(img.classes).toEqual(['wear-image', 'wear-image-cover'])
    expect(img.path).toBe('body.0')
    expect(toHtml(img)).toBe(
      '<img class="wear-image wear-image-cover" data-wear-path="body.0" style="height:80px;border-radius:12px" src="/__wear/assets/route.png" alt="Route map">',
    )
  })

  it('gives a decorative image an empty alt and the row width without a height', () => {
    const img = first(renderPreview(image({}), { ...options, assetBase: '/a/' }), 'img')
    expect(img.attrs.alt).toBe('')
    expect(img.attrs.style).toBeUndefined()
    expect(img.classes).toEqual(['wear-image'])
  })

  it('clamps height and radius to the schema ranges', () => {
    const img = first(
      renderPreview(image({ height: 900, radius: 99 }), { ...options, assetBase: '/a/' }),
      'img',
    )
    expect(img.attrs.style).toBe('height:200px;border-radius:32px')
    const small = first(
      renderPreview(image({ height: 2, radius: -4 }), { ...options, assetBase: '/a/' }),
      'img',
    )
    expect(small.attrs.style).toBe('height:16px')
  })

  it('draws a labelled box and requests nothing without an asset base', () => {
    const tree = renderPreview(image({ alt: 'Route map' }), options)
    expect(all(tree).some(n => n.tag === 'img')).toBe(false)
    const box = byClass(tree, 'wear-image-placeholder')[0]
    expect(box.text).toBe('Route map')
    expect(box.attrs.role).toBe('img')
    expect(box.attrs['aria-label']).toBe('Route map')
    expect(toHtml(tree)).not.toContain('src=')
    const decorative = byClass(renderPreview(image({}), options), 'wear-image-placeholder')[0]
    expect(decorative.text).toBe('route.png')
    expect(decorative.attrs['aria-hidden']).toBe('true')
  })

  it.each(['../a.png', '/etc/a.png', 'https://example.com/a.png', 'assets/a.gif', ''])(
    'never makes a request for the source %j',
    src => {
      const tree = renderPreview(image({ src }), { ...options, assetBase: '/__wear/' })
      expect(all(tree).some(n => n.tag === 'img')).toBe(false)
      expect(byClass(tree, 'wear-unsupported')).toHaveLength(1)
      expect(toHtml(tree)).not.toContain('src=')
    },
  )

  it('escapes the alt text and the asset base in the HTML', () => {
    const html = toHtml(
      renderPreview(image({ alt: '"><script>' }), { ...options, assetBase: '/x"y/' }),
    )
    expect(html).not.toContain('<script>')
    expect(html).toContain('alt="&quot;&gt;&lt;script&gt;"')
  })

  it('reaches images inside cards', () => {
    const tree = renderPreview(
      withBody([{ type: 'card', body: [{ type: 'image', src: 'assets/a.jpg' }] }]),
      { ...options, assetBase: '/__wear/' },
    )
    expect(first(tree, 'img').path).toBe('body.0.body.0')
  })
})

describe('keyed nodes', () => {
  it('addresses a keyed node by its key and an unkeyed one by its index', () => {
    const tree = renderPreview(
      withBody([
        { type: 'text', value: 'A', key: 'a' },
        { type: 'text', value: 'B' },
        { type: 'card', key: 'c', body: [{ type: 'button', label: 'X', onTap: 'h1', key: 'x' }] },
      ]),
      options,
    )
    const paths = all(tree)
      .map(n => n.path)
      .filter(path => path.startsWith('body'))
    expect(paths).toEqual(['body.k:a', 'body.1', 'body.k:c', 'body.k:c.body.k:x'])
    const keys = all(tree)
      .filter(n => n.path.startsWith('body'))
      .map(n => n.attrs['data-wear-key'])
    expect(keys).toEqual(['a', undefined, 'c', 'x'])
    expect(toHtml(tree)).toContain('data-wear-path="body.k:c.body.k:x"')
    expect(toHtml(tree)).toContain('data-wear-key="x"')
  })

  it('falls back to the index for a repeated, empty, overlong or non-string key', () => {
    expect(
      bodySegments([
        { key: 'a' },
        { key: 'a' },
        { key: '' },
        { key: 'x'.repeat(NODE_KEY_MAX_LENGTH + 1) },
        { key: 5 },
        null,
        { key: '__proto__' },
        { key: '__proto__' },
      ]),
    ).toEqual([
      { segment: 'k:a', key: 'a' },
      { segment: '1' },
      { segment: '2' },
      { segment: '3' },
      { segment: '4' },
      { segment: '5' },
      { segment: 'k:__proto__', key: '__proto__' },
      { segment: '7' },
    ])
  })

  it('escapes the path separator, the escape, hyphens and white space in a key', () => {
    expect(bodySegments([{ key: 'a.b-c 50%\u3000' }])).toEqual([
      { segment: 'k:a%2Eb%2Dc%2050%25%E3%80%80', key: 'a.b-c 50%\u3000' },
    ])
    // A key cannot make a path that equals a nested one.
    const tree = renderPreview(
      withBody([
        { type: 'card', key: 'a', body: [{ type: 'spacer' }] },
        { type: 'spacer', key: 'a.body.0' },
      ]),
      options,
    )
    const paths = all(tree)
      .map(n => n.path)
      .filter(Boolean)
    expect(new Set(paths).size).toBe(paths.length)
  })

  it('accepts keys up to the schema length', () => {
    expect(bodySegments([{ key: 'x'.repeat(NODE_KEY_MAX_LENGTH) }])[0].key).toHaveLength(64)
  })
})
