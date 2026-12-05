import type { RenderPayload } from '@wearjs/ui'
import * as schema from '@wearjs/ui/schema'
import { renderPreview, type PreviewNode } from './index'
import {
  PICKER_GROUP_HOLDS,
  PICKER_GROUP_MAX_NODES,
  ROW_HOLDS,
  ROW_MAX_LABELLED_BUTTONS,
  ROW_MAX_NODES,
  STACK_IN_ROW_HOLDS,
  STACK_REFUSES,
  rowPlan,
} from './layout'

const options = { skin: 'watchos' } as const

const all = (node: PreviewNode): PreviewNode[] => [node, ...node.children.flatMap(all)]
const at = (tree: PreviewNode, path: string): PreviewNode =>
  all(tree).find(n => n.path === path) as PreviewNode
const withBody = (body: unknown[]): RenderPayload =>
  ({ version: 1, screen: { type: 'screen', body }, canGoBack: false }) as RenderPayload

describe('containment lists', () => {
  it('stay in step with the schema', () => {
    expect(ROW_HOLDS).toEqual(schema.ROW_HOLDS)
    expect(STACK_REFUSES).toEqual(schema.STACK_REFUSES)
    expect(STACK_IN_ROW_HOLDS).toEqual(schema.STACK_IN_ROW_HOLDS)
    expect(ROW_MAX_NODES).toBe(schema.ROW_MAX_NODES)
    expect(ROW_MAX_LABELLED_BUTTONS).toBe(schema.ROW_MAX_LABELLED_BUTTONS)
    expect(PICKER_GROUP_HOLDS).toEqual(schema.PICKER_GROUP_HOLDS)
    expect(PICKER_GROUP_MAX_NODES).toBe(schema.PICKER_GROUP_MAX_NODES)
  })
})

describe('row nodes', () => {
  const tap = { onTap: 'h1' }

  it('carry the tokens as classes, with the defaults for missing or unknown values', () => {
    const tree = renderPreview(
      withBody([
        { type: 'row', key: 'r', gap: 'large', align: 'top', arrange: 'start', body: [] },
        { type: 'row', gap: 'huge', align: 'left', arrange: 'between', body: [] },
      ]),
      options,
    )
    expect(at(tree, 'body.k:r').classes).toEqual([
      'wear-layout-row',
      'wear-gap-large',
      'wear-align-top',
      'wear-arrange-start',
    ])
    expect(at(tree, 'body.1').classes).toEqual([
      'wear-layout-row',
      'wear-gap-medium',
      'wear-align-center',
      'wear-arrange-equal',
    ])
  })

  it('draw what they cannot hold as unsupported, and one placeholder after the third node', () => {
    const tree = renderPreview(
      withBody([
        {
          type: 'row',
          body: [
            { type: 'metric', label: 'Pace', value: '5:26' },
            { type: 'toggle', label: 'T', value: true, onChange: 'h1' },
            { type: 'image', src: 'assets/a.png' },
          ],
        },
        {
          type: 'row',
          body: [
            { type: 'text', value: 'a' },
            { type: 'spacer' },
            { type: 'text', value: 'b' },
            { type: 'text', value: 'c' },
            { type: 'text', value: 'd' },
          ],
        },
        {
          type: 'row',
          body: [
            { type: 'button', label: 'A', icon: 'play', iconOnly: true, ...tap },
            { type: 'button', label: 'B', icon: 'pause', ...tap },
            { type: 'button', label: 'C', icon: 'stop', iconOnly: true, ...tap },
          ],
        },
        {
          type: 'row',
          body: [
            {
              type: 'stack',
              body: [
                { type: 'text', value: 'a' },
                { type: 'button', label: 'B', ...tap },
              ],
            },
          ],
        },
      ]),
      options,
    )
    expect(at(tree, 'body.0.body.1').text).toBe('unsupported: toggle in row')
    expect(at(tree, 'body.0.body.2').text).toBe('unsupported: image in row')
    expect(at(tree, 'body.1').children.map(child => child.path)).toEqual([
      'body.1.body.0',
      'body.1.body.1',
      'body.1.body.2',
      'body.1.body.3',
      'body.1.body.4',
    ])
    expect(at(tree, 'body.1.body.4').text).toBe('unsupported: 1 more node in row')
    expect(at(tree, 'body.2.body.2').text).toBe('unsupported: button in row')
    expect(at(tree, 'body.3.body.0.body.1').text).toBe('unsupported: button in stack')
  })

  it('draw a button with iconOnly as its glyph, named by its label', () => {
    const tree = renderPreview(
      withBody([
        {
          type: 'row',
          body: [
            { type: 'button', label: 'Pause', icon: 'pause', iconOnly: true, ...tap },
            { type: 'button', label: 'Odd', icon: 'not-an-icon', iconOnly: true, ...tap },
          ],
        },
      ]),
      options,
    )
    const glyph = at(tree, 'body.0.body.0')
    expect(glyph.classes).toContain('wear-button-glyph')
    expect(glyph.attrs['aria-label']).toBe('Pause')
    expect(glyph.children.map(child => child.tag)).toEqual(['svg'])
    // Without a glyph to draw, the label is drawn.
    const odd = at(tree, 'body.0.body.1')
    expect(odd.classes).not.toContain('wear-button-glyph')
    expect(odd.text).toBe('Odd')
  })
})

describe('rowPlan', () => {
  it('gives each child its share, or its own width, or answers that the row stacks', () => {
    expect(rowPlan(100, 4, 'equal', [{ width: 30 }, { width: 48 }])).toEqual([
      { x: 0, width: 48 },
      { x: 52, width: 48 },
    ])
    expect(rowPlan(100, 4, undefined, [{ width: 30 }, { width: 49 }])).toBeUndefined()
    expect(
      rowPlan(100, 4, 'start', [{ width: 20 }, { width: 0, spacer: true }, { width: 30 }]),
    ).toEqual([
      { x: 0, width: 20 },
      { x: 20, width: 46 },
      { x: 70, width: 30 },
    ])
    expect(rowPlan(100, 4, 'end', [{ width: 50 }, { width: 47 }])).toBeUndefined()
  })
})

describe('stack nodes', () => {
  it('draw their children in a column with the gap and the alignment as classes', () => {
    const tree = renderPreview(
      withBody([
        {
          type: 'stack',
          key: 'group',
          gap: 'small',
          align: 'start',
          body: [
            { type: 'text', value: 'Title' },
            { type: 'chip', label: 'A', onTap: 'h1' },
            { type: 'chip', label: 'B', onTap: 'h2' },
          ],
        },
      ]),
      options,
    )
    const group = at(tree, 'body.k:group')
    expect(group.classes).toEqual(['wear-stack', 'wear-gap-small', 'wear-align-start'])
    expect(at(tree, 'body.k:group.body.0').text).toBe('Title')
    // Consecutive chips share one row inside the stack, as in a card.
    expect(group.children[1].classes).toContain('wear-chip-row')
    expect(group.children[1].children.map(chip => chip.path)).toEqual([
      'body.k:group.body.1',
      'body.k:group.body.2',
    ])
  })

  it('use the default tokens for missing or unknown values', () => {
    const tree = renderPreview(
      withBody([
        { type: 'stack', body: [] },
        { type: 'stack', gap: 'huge', align: 'left', body: [] },
      ]),
      options,
    )
    for (const path of ['body.0', 'body.1']) {
      expect(at(tree, path).classes).toEqual(['wear-stack', 'wear-gap-medium', 'wear-align-center'])
    }
  })

  it('draw a node they cannot hold as unsupported, at its own path', () => {
    const tree = renderPreview(
      withBody([
        {
          type: 'stack',
          body: STACK_REFUSES.map(type => ({ type, body: [], items: [] })),
        },
      ]),
      options,
    )
    expect(STACK_REFUSES.map((type, i) => [type, at(tree, `body.0.body.${i}`).text])).toEqual(
      STACK_REFUSES.map(type => [type, `unsupported: ${type} in stack`]),
    )
  })
})
