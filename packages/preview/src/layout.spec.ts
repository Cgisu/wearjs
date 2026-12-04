import type { RenderPayload } from '@wearjs/ui'
import { STACK_REFUSES as SCHEMA_STACK_REFUSES } from '@wearjs/ui/schema'
import { renderPreview, type PreviewNode } from './index'
import { STACK_REFUSES } from './layout'

const options = { skin: 'watchos' } as const

const all = (node: PreviewNode): PreviewNode[] => [node, ...node.children.flatMap(all)]
const at = (tree: PreviewNode, path: string): PreviewNode =>
  all(tree).find(n => n.path === path) as PreviewNode
const withBody = (body: unknown[]): RenderPayload =>
  ({ version: 1, screen: { type: 'screen', body }, canGoBack: false }) as RenderPayload

describe('containment lists', () => {
  it('stay in step with the schema', () => {
    expect(STACK_REFUSES).toEqual(SCHEMA_STACK_REFUSES)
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
