import { buildTree, filterTree, visibleNodes } from './tree'
import type { TreeNode } from './types'

const tree = buildTree({
  version: 1,
  canGoBack: false,
  screen: {
    type: 'screen',
    title: 'Run',
    body: [
      { type: 'metric', label: 'Pace', value: '5:42', unit: '/km' },
      {
        type: 'card',
        body: [
          { type: 'metric', label: 'Heart rate', value: '142', unit: 'bpm' },
          { type: 'button', label: 'Lap', onTap: 'h7' },
        ],
      },
      { type: 'button', label: 'End run', role: 'destructive', onTap: 'h8' },
    ],
  },
}) as TreeNode

const paths = (rows: ReturnType<typeof visibleNodes>): string[] => rows.map(row => row.node.path)

describe('tree filter', () => {
  it('is off for an empty or blank query', () => {
    expect(filterTree(tree, '')).toBeNull()
    expect(filterTree(tree, '   ')).toBeNull()
    expect(visibleNodes(tree, new Set(), null)).toHaveLength(6)
  })

  it('matches the node type, the label and plain prop values, ignoring case', () => {
    expect([...filterTree(tree, 'BUTTON')!.matches]).toEqual(['body.1.body.1', 'body.2'])
    expect([...filterTree(tree, 'heart')!.matches]).toEqual(['body.1.body.0'])
    expect([...filterTree(tree, 'bpm')!.matches]).toEqual(['body.1.body.0'])
    expect([...filterTree(tree, 'destructive')!.matches]).toEqual(['body.2'])
  })

  it('needs every word to match', () => {
    expect([...filterTree(tree, 'metric pace')!.matches]).toEqual(['body.0'])
    expect([...filterTree(tree, 'metric lap')!.matches]).toEqual([])
  })

  it('does not match handler ids', () => {
    expect(filterTree(tree, 'h7')!.matches.size).toBe(0)
  })

  it('keeps the ancestors of a match, marked as context, and opens them', () => {
    const result = filterTree(tree, 'lap')!
    expect([...result.shown].sort()).toEqual(['body.1', 'body.1.body.1', 'screen'])
    // The card is collapsed; a match inside it still shows.
    const rows = visibleNodes(tree, new Set(['body.1']), result)
    expect(paths(rows)).toEqual(['screen', 'body.1', 'body.1.body.1'])
    expect(rows.map(row => row.match)).toEqual([false, false, true])
    expect(rows.map(row => row.expanded)).toEqual([true, true, false])
  })

  it('shows no rows when nothing matches', () => {
    expect(visibleNodes(tree, new Set(), filterTree(tree, 'zzz'))).toEqual([])
  })

  it('combines the text with a node predicate', () => {
    const only = (node: TreeNode) => node.type === 'button'
    expect([...filterTree(tree, '', { only })!.matches]).toEqual(['body.1.body.1', 'body.2'])
    expect([...filterTree(tree, 'end', { only })!.matches]).toEqual(['body.2'])
  })

  it('marks every row as a match without a filter and respects collapsed nodes', () => {
    const rows = visibleNodes(tree, new Set(['body.1']))
    expect(paths(rows)).toEqual(['screen', 'body.0', 'body.1', 'body.2'])
    expect(rows.every(row => row.match)).toBe(true)
  })

  it('handles a missing tree', () => {
    expect(filterTree(null, 'x')).toEqual({ matches: new Set(), shown: new Set() })
    expect(visibleNodes(null, new Set(), filterTree(null, 'x'))).toEqual([])
  })
})
