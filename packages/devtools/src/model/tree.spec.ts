import * as fs from 'fs'
import * as path from 'path'
import { renderPreview } from '@wearjs/preview'
import type { PreviewNode } from '@wearjs/preview'
import type { RenderPayload } from '@wearjs/ui'
import { ICON_NAMES, NODE_SPECS } from '@wearjs/ui/schema'
import {
  bodySegments,
  describeNode,
  buildTree,
  findNode,
  pathTo,
  resolveSelection,
  visibleNodes,
} from './tree'
import { ACTION_VALUES, LABEL_RULES, labelFor, numberCommand } from './tree'
import {
  LIST_ITEM_TYPE,
  PICKER_OPTION_TYPE,
  handlerProps,
  nodeReference,
  platformSupport,
} from './reference'
import type { NodeAction, TreeNode } from './types'
import { nodeWarnings } from './warnings'

const allNodes = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'ui', 'src', 'fixtures', 'all-nodes.json'),
    'utf8',
  ),
) as RenderPayload

const flatten = (node: TreeNode): TreeNode[] => [node, ...node.children.flatMap(flatten)]
const tree = buildTree(allNodes) as TreeNode
const at = (p: string): TreeNode => findNode(tree, p) as TreeNode

describe('outline of all-nodes.json', () => {
  it('has the same paths as the elements the preview renders', () => {
    const previewPaths = new Set<string>()
    const walk = (node: PreviewNode): void => {
      if (node.path) {
        previewPaths.add(node.path)
      }
      node.children.forEach(walk)
    }
    walk(renderPreview(allNodes, { skin: 'wearos' }))
    expect(previewPaths.size).toBeGreaterThan(10)
    // The options of a picker are values of its wheel, which the preview draws
    // without a path of their own.
    const outlined = flatten(tree).filter(node => node.type !== PICKER_OPTION_TYPE)
    expect(new Set(outlined.map(node => node.path))).toEqual(previewPaths)
  })

  it('maps the same paths to the same actions as the preview', () => {
    const actions = new Map<string, unknown>()
    const walk = (node: PreviewNode): void => {
      if (node.path && node.action) {
        actions.set(node.path, node.action)
      }
      node.children.forEach(walk)
    }
    walk(renderPreview(allNodes, { skin: 'watchos' }))
    const mine = new Map(
      flatten(tree)
        // A slider or stepper is operated by the buttons inside it, a picker by
        // its wheel, which the preview draws without a path, and an input by its
        // text field; the inspector reaches them through their Change control and
        // the rows of the options.
        .filter(
          node =>
            node.action &&
            ['slider', 'stepper', 'picker', 'input', PICKER_OPTION_TYPE].indexOf(node.type) < 0,
        )
        .map(node => [
          node.path,
          node.action?.value === undefined
            ? { handlerId: node.action?.handlerId }
            : { handlerId: node.action?.handlerId, value: node.action?.value },
        ]),
    )
    expect(mine).toEqual(actions)
  })

  it('covers every node type of the fixture and gives each a label', () => {
    const types = new Set(flatten(tree).map(node => node.type))
    for (const type of Object.keys(NODE_SPECS)) {
      expect(types).toContain(type)
    }
    expect(at('screen').label).toBe('Everything')
    expect(at('body.0').label).toBe('Summary')
    expect(at('body.1').label).toBe('Hello')
    expect(at('body.2').label).toBe('Heart rate: 72 bpm')
    expect(at('body.3').label).toBe('Daily goal 65%')
    expect(at('body.5').label).toBe('2 rows')
    expect(at('body.5.items.0').label).toBe('Outdoor Run · 5.2 km')
    expect(at('body.6').label).toBe('Stop')
    expect(at('body.7').label).toBe('Haptics (on)')
    expect(at('body.k:settings').label).toBe('3 children')
    expect(at('body.k:settings.body.2.body.k:alert').label).toBe('Alert: 9')
    expect(at('body.10').label).toBe('heart')
    expect(at('body.11').label).toBe('Route map')
  })

  it('labels an icon node by its name and lists the names in the reference', () => {
    expect(labelFor('icon', { type: 'icon', name: 'chevron-right' })).toBe('chevron-right')
    const details = describeNode(at('body.10'))
    expect(details.known).toBe(true)
    const name = details.reference?.props.find(prop => prop.name === 'name')
    expect(name?.values).toEqual(ICON_NAMES)
    expect(details.props.map(prop => prop.name)).toEqual(['name', 'color', 'size'])
    // The icon prop of buttons and rows is documented from the same table.
    expect(nodeReference('button')?.props.find(prop => prop.name === 'icon')?.values).toEqual(
      ICON_NAMES,
    )
    expect(nodeReference(LIST_ITEM_TYPE)?.props.find(prop => prop.name === 'icon')?.values).toEqual(
      ICON_NAMES,
    )
    expect(at('body.10').action).toBeUndefined()
  })

  it('labels an image by its alt text, or by its file name when it has none', () => {
    expect(labelFor('image', { type: 'image', src: 'assets/sub/a.png', alt: 'Map' })).toBe('Map')
    expect(labelFor('image', { type: 'image', src: 'assets/sub/a.png' })).toBe('a.png')
    expect(labelFor('image', { type: 'image', src: 'assets/b.jpg', alt: '' })).toBe('b.jpg')
    const details = describeNode(at('body.11'))
    expect(details.known).toBe(true)
    expect(details.props.map(prop => prop.name)).toEqual(['src', 'alt', 'height', 'fit', 'radius'])
    expect(details.missing).toEqual([])
    expect(details.reference).toMatchObject({ component: 'WImage' })
    expect(details.reference).not.toHaveProperty('builder')
    expect(at('body.11').action).toBeUndefined()
  })

  it('gives buttons, list rows and toggles the command that triggers them', () => {
    expect(at('body.6').action).toMatchObject({
      verb: 'Tap',
      prop: 'onTap',
      handlerId: 'h2',
      command: { type: 'dispatchAction', handlerId: 'h2', renderId: 4 },
    })
    expect(at('body.6').action?.command).not.toHaveProperty('value')
    expect(at('body.5.items.1').action).toMatchObject({
      verb: 'Select',
      handlerId: 'h1',
      value: 'swim',
      command: { handlerId: 'h1', value: 'swim', renderId: 4 },
    })
    expect(at('body.7').action).toMatchObject({
      verb: 'Change',
      handlerId: 'h3',
      value: 'false',
      command: { value: 'false' },
    })
    expect(at('body.k:settings.body.k:inner').action?.handlerId).toBe('k:settings/inner#onTap')
    expect(at('body.5').action).toBeUndefined()
    const withAction = flatten(tree).filter(node => node.action)
    expect(withAction.map(node => node.path)).toEqual([
      'body.5.items.0',
      'body.5.items.1',
      'body.6',
      'body.7',
      'body.k:settings.body.k:inner',
      'body.k:volume',
      'body.13',
      'body.14',
      'body.15',
      'body.k:controls.body.k:pause',
      'body.k:sport.options.0',
      'body.k:sport.options.1',
      'body.k:minutes',
      'body.k:time.body.k:h',
      'body.k:time.body.k:m',
      'body.k:note',
    ])
  })

  it('labels the number controls and chips', () => {
    expect(at('body.k:volume').label).toBe('Volume 0.4')
    expect(at('body.13').label).toBe('3 reps')
    expect(at('body.14').label).toBe('Run (selected)')
    expect(at('body.15').label).toBe('Swim')
    expect(labelFor('slider', { type: 'slider', value: 0.30000000000000004 })).toBe('0.3')
    expect(labelFor('stepper', { type: 'stepper', value: -2.5 })).toBe('-2.5')
    expect(labelFor('chip', { type: 'chip', label: 'A', selected: false })).toBe('A')
  })

  it('gives a slider and a stepper a number input and a suggested value', () => {
    expect(at('body.k:volume').action).toMatchObject({
      verb: 'Change',
      handlerId: 'k:volume#onChange',
      value: '0.5',
      input: { min: 0, max: 1, step: 0.1 },
    })
    expect(at('body.13').action).toMatchObject({
      verb: 'Change',
      handlerId: 'h4',
      value: '4',
      input: { min: 0, max: 10, step: 1 },
    })
    expect(at('body.14').action).toMatchObject({ verb: 'Tap', handlerId: 'h5' })
    expect(at('body.14').action).not.toHaveProperty('input')
    // At the top the suggestion steps down; an unbounded stepper steps up.
    expect(ACTION_VALUES.slider({ value: 1 })).toBe('0.9')
    expect(ACTION_VALUES.stepper({ value: 7 })).toBe('8')
    expect(ACTION_VALUES.stepper({ value: 0.1, step: 0.1 })).toBe('0.2')
  })

  it('turns typed text into the command of a number control', () => {
    const action = at('body.k:volume').action as NodeAction
    expect(numberCommand(action, ' 0.30000000000000004 ')).toEqual({
      ok: true,
      value: {
        type: 'dispatchAction',
        handlerId: 'k:volume#onChange',
        renderId: 4,
        value: '0.30000000000000004',
      },
    })
    expect(numberCommand(action, '1')).toMatchObject({ ok: true })
    expect(numberCommand(action, '0')).toMatchObject({ ok: true })
    for (const bad of ['', 'abc', '1e0', '+1', '.5', '0.5x', 'NaN', '1.5', '-0.1']) {
      expect(numberCommand(action, bad)).toMatchObject({ ok: false })
    }
    const open = buildTree({
      version: 1,
      canGoBack: false,
      screen: { type: 'screen', body: [{ type: 'stepper', value: 1, onChange: 'h1' }] },
    } as unknown as RenderPayload) as TreeNode
    const unbounded = findNode(open, 'body.0')?.action as NodeAction
    expect(unbounded.input).toEqual({ min: undefined, max: undefined, step: 1 })
    expect(numberCommand(unbounded, '-1000000')).toMatchObject({ ok: true })
    expect(numberCommand(unbounded, '1.5')).toMatchObject({ ok: true })
    expect(numberCommand(at('body.6').action as NodeAction, '1')).toEqual({
      ok: false,
      message: 'This node does not take a number.',
    })
  })

  it('shows the options of a picker as rows that send their id', () => {
    expect(at('body.k:sport').label).toBe('Sport: Swim')
    expect(at('body.k:sport').action).toBeUndefined()
    const option = at('body.k:sport.options.0')
    expect(option.type).toBe(PICKER_OPTION_TYPE)
    expect(option.label).toBe('Run')
    expect(option.action).toMatchObject({
      verb: 'Change',
      handlerId: 'k:sport#onChange',
      value: 'run',
    })
    expect(option.action).not.toHaveProperty('input')
    expect(nodeReference(PICKER_OPTION_TYPE)?.props.map(prop => prop.name)).toEqual(['id', 'label'])
  })

  it('labels a picker group by its label and the number of its pickers', () => {
    expect(at('body.k:time').label).toBe('Duration: 2 pickers')
    expect(at('body.k:time').action).toBeUndefined()
    expect(at('body.k:time.body.k:m').action).toMatchObject({
      handlerId: 'k:time/m#onChange',
      value: '31',
      input: { min: 0, max: 59, step: 1 },
    })
  })

  it('gives the range form of a picker a number input and a suggested value', () => {
    expect(at('body.k:minutes').label).toBe('Minutes: 5 min')
    expect(at('body.k:minutes').action).toMatchObject({
      verb: 'Change',
      handlerId: 'k:minutes#onChange',
      value: '6',
      input: { min: 0, max: 59, step: 1 },
    })
    expect(ACTION_VALUES.picker({ min: 0, max: 9, value: '9' })).toBe('8')
  })

  it('gives a list without onSelect no actions', () => {
    const payload = {
      ...allNodes,
      screen: {
        type: 'screen',
        body: [{ type: 'list', items: [{ id: 'a', label: 'A' }] }],
      },
    }
    const plain = buildTree(payload) as TreeNode
    expect(flatten(plain).some(node => node.action)).toBe(false)
  })

  it('takes the render id from the argument before the payload', () => {
    const own = buildTree(allNodes, 9) as TreeNode
    expect(findNode(own, 'body.6')?.action?.command.renderId).toBe(9)
    const bare = buildTree({ ...allNodes, renderId: undefined }) as TreeNode
    expect(findNode(bare, 'body.6')?.action?.command).not.toHaveProperty('renderId')
  })
})

describe('schema coverage', () => {
  it('has a label rule for every node type in the schema', () => {
    for (const type of Object.keys(NODE_SPECS)) {
      expect(Object.keys(LABEL_RULES)).toContain(type)
    }
    expect(Object.keys(LABEL_RULES)).toContain(LIST_ITEM_TYPE)
    expect(Object.keys(LABEL_RULES)).toContain(PICKER_OPTION_TYPE)
  })

  it('has an action value rule for every node type with a handler prop', () => {
    const handlers = Object.keys(NODE_SPECS).filter(type => handlerProps(type).length > 0)
    expect(handlers.sort()).toEqual([
      'button',
      'chip',
      'input',
      'list',
      'picker',
      'slider',
      'stepper',
      'toggle',
    ])
    for (const type of handlers) {
      expect(Object.keys(ACTION_VALUES)).toContain(type)
    }
  })

  it('derives handler props from the schema', () => {
    expect(handlerProps('button')).toEqual(['onTap'])
    expect(handlerProps('list')).toEqual(['onSelect'])
    expect(handlerProps('toggle')).toEqual(['onChange'])
    expect(handlerProps('text')).toEqual([])
    expect(handlerProps('nope')).toEqual([])
  })

  it('has no label for a type without a rule', () => {
    expect(labelFor('hologram', { value: 'x' })).toBe('')
    expect(labelFor('constructor', {})).toBe('')
  })
})

describe('node details', () => {
  it('shows the schema reference beside a node', () => {
    const details = describeNode(at('body.6'))
    expect(details.known).toBe(true)
    expect(details.reference).toMatchObject({
      summary: 'A tappable button.',
      component: 'WButton',
      interactive: true,
    })
    expect(details.props.map(prop => [prop.name, prop.kind, prop.handler, prop.unknown])).toEqual([
      ['label', 'string', false, false],
      ['onTap', 'handler', true, false],
      ['role', 'enum', false, false],
      ['icon', 'enum', false, false],
    ])
    expect(details.props[0].doc).toBe('Text of the button.')
    expect(details.missing).toEqual([])
    expect(details.support.map(item => [item.platform, item.supported])).toEqual([
      ['watchos', true],
      ['wearos', true],
    ])
  })

  it('flags props the schema does not have and required props that are absent', () => {
    const payload = {
      screen: {
        type: 'screen',
        body: [{ type: 'button', onTap: 'h1', glow: true }],
      },
    }
    const node = findNode(buildTree(payload), 'body.0') as TreeNode
    const details = describeNode(node)
    expect(details.props.filter(prop => prop.unknown).map(prop => prop.name)).toEqual(['glow'])
    expect(details.missing).toEqual(['label'])
  })

  it('describes list rows from the item schema', () => {
    const details = describeNode(at('body.5.items.0'))
    expect(details.known).toBe(true)
    expect(details.props.map(prop => prop.name)).toEqual(['id', 'label', 'detail', 'icon'])
    expect(nodeReference(LIST_ITEM_TYPE)?.props.map(prop => prop.name)).toEqual([
      'id',
      'label',
      'detail',
      'icon',
    ])
  })

  it('treats a type outside the schema as unknown and unsupported', () => {
    const payload = { screen: { type: 'screen', body: [{ type: 'hologram', depth: 3 }] } }
    const node = findNode(buildTree(payload), 'body.0') as TreeNode
    const details = describeNode(node)
    expect(details).toMatchObject({ type: 'hologram', known: false, reference: undefined })
    expect(details.props).toEqual([{ name: 'depth', value: 3, handler: false, unknown: true }])
    expect(platformSupport('hologram').every(item => !item.supported)).toBe(true)
  })
})

describe('selection and visible rows', () => {
  it('lists rows in order and skips collapsed branches', () => {
    expect(visibleNodes(tree, new Set()).length).toBe(flatten(tree).length)
    const collapsed = visibleNodes(tree, new Set(['body.k:settings']))
    expect(collapsed.map(row => row.node.path)).not.toContain('body.k:settings.body.0')
    expect(collapsed.find(row => row.node.path === 'body.k:settings')).toMatchObject({
      expandable: true,
      expanded: false,
      depth: 1,
    })
    expect(visibleNodes(null, new Set())).toEqual([])
  })

  it('finds the chain from the root to a node', () => {
    expect(pathTo(tree, 'body.k:settings.body.2.body.0').map(node => node.path)).toEqual([
      'screen',
      'body.k:settings',
      'body.k:settings.body.2',
      'body.k:settings.body.2.body.0',
    ])
    expect(pathTo(tree, 'body.99')).toEqual([])
  })

  it('keeps a selection only while the path holds the same type', () => {
    expect(resolveSelection(tree, { path: 'body.6', type: 'button' })).toBe('body.6')
    expect(resolveSelection(tree, { path: 'body.6', type: 'toggle' })).toBeNull()
    expect(resolveSelection(tree, { path: 'body.40', type: 'button' })).toBeNull()
    expect(resolveSelection(tree, null)).toBeNull()
    expect(resolveSelection(null, { path: 'screen', type: 'screen' })).toBeNull()
  })
})

describe('malformed payloads', () => {
  it('yields no tree without a screen and never throws', () => {
    expect(buildTree(null)).toBeNull()
    expect(buildTree({})).toBeNull()
    expect(buildTree({ screen: 'x' })).toBeNull()
    const odd = buildTree({
      screen: { type: 'screen', body: [null, 4, { type: 'card', body: 'x' }] },
    })
    expect(odd?.children.map(child => child.type)).toEqual(['unknown', 'unknown', 'card'])
  })
})

describe('keyed nodes', () => {
  const payload = (body: unknown[]): unknown => ({
    version: 1,
    screen: { type: 'screen', body },
    canGoBack: false,
  })
  const pathsOf = (value: unknown): string[] =>
    flatten(buildTree(value) as TreeNode).map(node => node.path)

  it('uses the key as the path segment, with the same rule as the preview', () => {
    const edge = payload([
      { type: 'text', value: 'A', key: 'a' },
      { type: 'text', value: 'B', key: 'a' },
      { type: 'text', value: 'C', key: '' },
      { type: 'text', value: 'D', key: 'x'.repeat(65) },
      { type: 'text', value: 'E', key: 3 },
      { type: 'spacer', key: 'a.body.0' },
      { type: 'spacer', key: 'a-b c%' },
      { type: 'card', key: 'a/b', body: [{ type: 'button', label: 'X', onTap: 'h1', key: 'x' }] },
      { type: 'list', key: 'l', items: [{ id: 'r', label: 'R' }], onSelect: 'h2' },
    ])
    const mine = pathsOf(edge)
    expect(mine).toEqual([
      'screen',
      'body.k:a',
      'body.1',
      'body.2',
      'body.3',
      'body.4',
      'body.k:a%2Ebody%2E0',
      'body.k:a%2Db%20c%25',
      'body.k:a/b',
      'body.k:a/b.body.k:x',
      'body.k:l',
      'body.k:l.items.0',
    ])
    const previewPaths: string[] = []
    const walk = (node: PreviewNode): void => {
      if (node.path) {
        previewPaths.push(node.path)
      }
      node.children.forEach(walk)
    }
    walk(renderPreview(edge as RenderPayload, { skin: 'watchos' }))
    expect(new Set(previewPaths)).toEqual(new Set(mine))
    expect(bodySegments([{ key: 'k' }, {}, { key: 'k' }])).toEqual(['k:k', '1', '2'])
  })

  it('keeps a keyed node selected when a node is inserted before it', () => {
    const before = buildTree(
      payload([{ type: 'toggle', label: 'T', value: true, onChange: 'h1', key: 't' }]),
    )
    const after = buildTree(
      payload([
        { type: 'text', value: 'New' },
        { type: 'toggle', label: 'T', value: true, onChange: 'h2', key: 't' },
      ]),
    )
    const selected = { path: 'body.k:t', type: 'toggle' }
    expect(findNode(before, selected.path)?.type).toBe('toggle')
    expect(resolveSelection(after, selected)).toBe('body.k:t')
    // Without a key, the selection follows the index.
    expect(resolveSelection(after, { path: 'body.0', type: 'toggle' })).toBeNull()
  })

  it('shows key as a known prop of a body node, with no platform warning', () => {
    const node = findNode(
      buildTree(payload([{ type: 'button', label: 'B', onTap: 'h1', key: 'b' }])),
      'body.k:b',
    ) as TreeNode
    const details = describeNode(node)
    expect(details.props.find(prop => prop.name === 'key')).toMatchObject({
      value: 'b',
      kind: 'string',
      unknown: false,
      handler: false,
    })
    expect(nodeWarnings(node)).toEqual([])
    expect(nodeReference('button')?.props.map(prop => prop.name)).toContain('key')
    expect(nodeReference('screen')?.props.map(prop => prop.name)).not.toContain('key')
    expect(nodeReference(LIST_ITEM_TYPE)?.props.map(prop => prop.name)).not.toContain('key')
  })

  it('shows what one platform draws differently, from the schema', () => {
    expect(nodeReference('stack')?.differences).toEqual([
      {
        platform: 'watchos',
        title: 'watchOS (SwiftUI)',
        text: NODE_SPECS.stack.differences.watchos,
      },
    ])
    expect(nodeReference('text')?.differences).toEqual([])
    expect(nodeReference(LIST_ITEM_TYPE)?.differences).toEqual([])
  })
})
