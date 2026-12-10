import * as fs from 'fs'
import * as path from 'path'
import { NODE_SPECS } from '@wearjs/ui/schema'
import { buildTree, describeNode, findNode } from './tree'
import { nodeReference } from './reference'
import { nodeWarnings, platformPropWarnings, treeWarnings, warningSummary } from './warnings'
import type { NodeReference, TreeNode } from './types'

const allNodes = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'ui', 'src', 'fixtures', 'all-nodes.json'),
    'utf8',
  ),
) as unknown

const treeOf = (body: unknown[]): TreeNode =>
  buildTree({ version: 1, screen: { type: 'screen', title: 'T', body }, canGoBack: false })!

const warningsAt = (tree: TreeNode, p: string) => nodeWarnings(findNode(tree, p)!)

describe('node warnings', () => {
  it('finds in the fixture that covers every node type one platform warning: wrap of a picker', () => {
    const found = treeWarnings(buildTree(allNodes))
    const platform = [...found.entries()].flatMap(([path, list]) =>
      list.filter(warning => warning.kind === 'platform').map(warning => [path, warning.prop]),
    )
    expect(platform).toEqual([['body.k:minutes', 'wrap']])
    expect(found.get('body.k:minutes')?.[0].message).toBe(
      '"wrap" is honoured on Wear OS only; watchOS ignores it.',
    )
  })

  it('marks the value of a picker that is not the id of an option', () => {
    const options = [
      { id: 'run', label: 'Run' },
      { id: 'swim', label: 'Swim' },
    ]
    const tree = treeOf([
      { type: 'picker', label: 'Sport', options, value: 'walk', onChange: 'h1' },
      { type: 'picker', label: 'Sport', options, value: 'run', onChange: 'h2' },
    ])
    expect(warningsAt(tree, 'body.0')).toEqual([
      {
        kind: 'platform',
        prop: 'value',
        message: '"walk" matches no option id; watchOS and Wear OS show the first option.',
      },
    ])
    expect(warningsAt(tree, 'body.1')).toEqual([])
  })

  it('marks a node type that is not in the schema as drawn by neither platform', () => {
    const tree = treeOf([{ type: 'gauge', value: 3 }])
    expect(warningsAt(tree, 'body.0')).toEqual([
      {
        kind: 'platform',
        message: '"gauge" is not in the render-tree schema: watchOS and Wear OS do not draw it.',
      },
    ])
  })

  it('marks a set prop that the schema records as honoured on some platforms only', () => {
    const toggle = nodeReference('toggle') as NodeReference
    const reference: NodeReference = {
      ...toggle,
      props: toggle.props.map(prop =>
        prop.name === 'value' ? { ...prop, platforms: ['Wear OS'] } : prop,
      ),
    }
    expect(platformPropWarnings(reference, { label: 'A', value: true })).toEqual([
      {
        kind: 'platform',
        prop: 'value',
        message: '"value" is honoured on Wear OS only; watchOS ignores it.',
      },
    ])
    expect(platformPropWarnings(reference, { label: 'A', value: false })).toEqual([])
    expect(platformPropWarnings(reference, { label: 'A' })).toEqual([])
    expect(platformPropWarnings(toggle, { label: 'A', value: true })).toEqual([])
  })

  it('marks a prop the schema does not have', () => {
    const tree = treeOf([{ type: 'text', value: 'Hi', weight: 'bold' }])
    expect(warningsAt(tree, 'body.0')).toEqual([
      {
        kind: 'platform',
        prop: 'weight',
        message: '"weight" is not a prop of text in the schema; watchOS and Wear OS ignore it.',
      },
    ])
  })

  it('marks a value outside the allowed list, such as an icon name the set does not have', () => {
    const tree = treeOf([
      { type: 'icon', name: 'rocket' },
      { type: 'text', value: 'x', color: 'purple' },
      { type: 'icon', name: 'heart', color: 'critical' },
    ])
    expect(warningsAt(tree, 'body.0').map(w => [w.kind, w.prop])).toEqual([['platform', 'name']])
    expect(warningsAt(tree, 'body.0')[0].message).toBe(
      '"rocket" is not a known value of "name"; watchOS and Wear OS fall back to a default or a placeholder.',
    )
    expect(warningsAt(tree, 'body.1').map(w => w.prop)).toEqual(['color'])
    expect(warningsAt(tree, 'body.2')).toEqual([])
  })

  it('marks a row icon outside the icon set', () => {
    const tree = treeOf([
      { type: 'list', items: [{ id: 'a', label: 'A', icon: 'nope' }], onSelect: 'h1' },
    ])
    expect(warningsAt(tree, 'body.0.items.0').map(w => w.prop)).toEqual(['icon'])
  })

  it('marks an interactive node without a label where its type has one', () => {
    const tree = treeOf([
      { type: 'slider', value: 0.5, onChange: 'h1' },
      { type: 'stepper', value: 2, label: '  ', onChange: 'h2' },
      { type: 'button', label: '', icon: 'play', onTap: 'h3' },
      { type: 'slider', value: 0.5, label: 'Volume', onChange: 'h4' },
      { type: 'list', items: [{ id: 'a', label: '' }], onSelect: 'h5' },
    ])
    const a11y = (p: string) => warningsAt(tree, p).filter(w => w.kind === 'accessibility')
    expect(a11y('body.0')).toEqual([
      {
        kind: 'accessibility',
        prop: 'label',
        message: 'No label: VoiceOver and TalkBack have no name to read for this slider.',
      },
    ])
    expect(a11y('body.1')).toHaveLength(1)
    expect(a11y('body.2')[0].message).toContain('this button')
    expect(a11y('body.3')).toEqual([])
    expect(a11y('body.4.items.0')[0].message).toContain('this row')
  })

  it('does not ask for a label where the schema has none, or for the alt text of an image', () => {
    const tree = treeOf([
      { type: 'icon', name: 'heart' },
      { type: 'image', src: 'assets/a.png' },
      { type: 'text', value: '' },
    ])
    expect(treeWarnings(tree).size).toBe(0)
  })

  it('derives the label rule from the schema', () => {
    const labelled = Object.entries(NODE_SPECS)
      .filter(([, spec]) => spec.interactive && 'label' in spec.props)
      .map(([type]) => type)
      .sort()
    expect(labelled).toEqual(['button', 'chip', 'input', 'picker', 'slider', 'stepper', 'toggle'])
  })

  it('keys tree warnings by path and summarises them in one line', () => {
    const tree = treeOf([{ type: 'slider', value: 0.5, onChange: 'h1', size: 3 }])
    const found = treeWarnings(tree)
    expect([...found.keys()]).toEqual(['body.0'])
    const summary = warningSummary(found.get('body.0')!)
    expect(summary).toMatch(/^2 warnings: "size" is not a prop of slider/)
    expect(summary).toContain('No label')
    expect(warningSummary([found.get('body.0')![1]])).toMatch(/^1 warning: No label/)
  })

  it('is part of the details of a node', () => {
    const tree = treeOf([{ type: 'slider', value: 0.5, onChange: 'h1' }])
    expect(describeNode(findNode(tree, 'body.0')!).warnings).toHaveLength(1)
    expect(describeNode(tree).warnings).toEqual([])
  })
})

describe('layout warnings', () => {
  const tap = { onTap: 'h1' }

  it('finds none in the fixtures of every node type and of the layout screens', () => {
    const layouts = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, '..', '..', '..', 'ui', 'src', 'fixtures', 'layouts.json'),
        'utf8',
      ),
    ) as unknown
    for (const payload of [allNodes, layouts]) {
      const found = treeWarnings(buildTree(payload))
      for (const list of found.values()) {
        expect(list.filter(warning => warning.kind === 'structure')).toEqual([])
      }
    }
  })

  it('marks a node that its container cannot hold with the rule and what is drawn', () => {
    const tree = treeOf([
      { type: 'row', body: [{ type: 'toggle', label: 'T', value: true, onChange: 'h1' }] },
      { type: 'row', body: [{ type: 'image', src: 'assets/a.png' }] },
      { type: 'stack', body: [{ type: 'card', body: [] }] },
      {
        type: 'row',
        body: [{ type: 'stack', body: [{ type: 'button', label: 'B', ...tap }] }],
      },
    ])
    expect(warningsAt(tree, 'body.0.body.0')).toEqual([
      {
        kind: 'structure',
        prop: 'type',
        message: 'A row cannot hold "toggle"; the renderers draw it as unsupported.',
      },
    ])
    expect(warningsAt(tree, 'body.1.body.0')).toEqual([
      {
        kind: 'structure',
        prop: 'height',
        message: 'An image in a row needs a height; the renderers draw it as unsupported.',
      },
    ])
    expect(warningsAt(tree, 'body.2.body.0')[0].message).toBe(
      'A stack cannot hold "card"; the renderers draw it as unsupported.',
    )
    expect(warningsAt(tree, 'body.3.body.0.body.0')[0].message).toBe(
      'A stack inside a row cannot hold "button"; the renderers draw it as unsupported.',
    )
    expect(warningsAt(tree, 'body.0')).toEqual([])
  })

  it('marks a row whose body breaks a rule on the row', () => {
    const text = (value: string) => ({ type: 'text', value })
    const tree = treeOf([
      { type: 'row', body: [text('a'), { type: 'spacer' }, text('b'), text('c'), text('d')] },
      {
        type: 'row',
        body: [
          { type: 'button', label: 'A', icon: 'play', iconOnly: true, ...tap },
          { type: 'button', label: 'B', icon: 'pause', ...tap },
          { type: 'button', label: 'C', icon: 'stop', iconOnly: true, ...tap },
        ],
      },
    ])
    expect(warningsAt(tree, 'body.0')).toEqual([
      {
        kind: 'structure',
        message:
          'A row holds at most 3 nodes besides spacers, got 4; the renderers draw the first three and one unsupported placeholder for the rest.',
      },
    ])
    expect(warningsAt(tree, 'body.1')).toEqual([
      {
        kind: 'structure',
        message:
          'A row holds at most 2 buttons when one shows its label, got 3; the renderers draw the buttons after the second as unsupported.',
      },
    ])
    expect(treeWarnings(tree).has('body.0.body.4')).toBe(false)
  })

  it('is part of the details of a node', () => {
    const tree = treeOf([{ type: 'stack', body: [{ type: 'list', items: [] }] }])
    expect(describeNode(findNode(tree, 'body.0.body.0')!).warnings.map(w => w.kind)).toEqual([
      'structure',
    ])
  })
})
