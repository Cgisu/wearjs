import {
  canGoBack,
  describeReason,
  formatStackPath,
  knownScreenIds,
  navigateCommand,
  navigationLines,
} from './navigation'
import type { NavigationEntry, RenderSummary } from './types'

const frame = (screenId: string, params: unknown = {}) => ({ screenId, params })

describe('stack formatting', () => {
  it('writes the stack as a path', () => {
    expect(formatStackPath([frame('home'), frame('details'), frame('edit')])).toBe(
      'home > details > edit',
    )
    expect(formatStackPath([frame('home')])).toBe('home')
    expect(formatStackPath([])).toBe('(empty)')
  })

  it('allows back from depth 1', () => {
    expect(canGoBack([])).toBe(false)
    expect(canGoBack([frame('home')])).toBe(false)
    expect(canGoBack([frame('home'), frame('a')])).toBe(true)
  })
})

describe('navigation history', () => {
  const history: NavigationEntry[] = [
    { id: 1, stack: [frame('home')], reason: 'snapshot', at: 1 },
    { id: 2, stack: [frame('home'), frame('details')], reason: 'push', at: 2 },
    { id: 3, stack: [frame('home'), frame('details')], reason: 'blocked', at: 3 },
    { id: 4, stack: [frame('home')], reason: 'back', at: 4 },
    { id: 5, stack: [frame('home')], reason: 'teleport', at: 5 },
  ]

  it('describes every reason and flags only blocked', () => {
    expect(describeReason('push')).toMatchObject({ title: 'Push', blocked: false })
    expect(describeReason('redirect').title).toBe('Redirect')
    expect(describeReason('snapshot').title).toBe('Snapshot')
    expect(describeReason('back').title).toBe('Back')
    expect(describeReason('blocked').blocked).toBe(true)
    expect(describeReason('teleport')).toMatchObject({ title: 'teleport', blocked: false })
  })

  it('turns entries into lines with the resulting path', () => {
    const lines = navigationLines(history)
    expect(lines.map(line => [line.reason.title, line.path, line.depth])).toEqual([
      ['Snapshot', 'home', 0],
      ['Push', 'home > details', 1],
      ['Blocked', 'home > details', 1],
      ['Back', 'home', 0],
      ['teleport', 'home', 0],
    ])
  })
})

describe('knownScreenIds', () => {
  it('collects ids in the order first seen, from history, the stack and renders', () => {
    const render = (screenId: string): RenderSummary => ({
      renderId: 1,
      screenId,
      depth: 0,
      bytes: 1,
      durationMs: 1,
      at: 1,
      nodeCount: 1,
    })
    const ids = knownScreenIds({
      navigation: {
        stack: [frame('home'), frame('late')],
        history: [{ id: 1, stack: [frame('home'), frame('details')], reason: 'push', at: 1 }],
      },
      renders: [render('home'), render('rendered-only'), render('')],
      render: null,
    })
    expect(ids).toEqual(['home', 'details', 'late', 'rendered-only'])
  })
})

describe('navigateCommand', () => {
  it('requires a screen id', () => {
    expect(navigateCommand('  ', '').ok).toBe(false)
  })

  it('sends the id without params when none are given', () => {
    expect(navigateCommand(' details ', '')).toEqual({
      ok: true,
      value: { type: 'navigate', screenId: 'details' },
    })
  })

  it('validates the params as a JSON object', () => {
    expect(navigateCommand('details', '{"id":"run"}')).toEqual({
      ok: true,
      value: { type: 'navigate', screenId: 'details', params: { id: 'run' } },
    })
    expect(navigateCommand('details', '[1]').ok).toBe(false)
    expect(navigateCommand('details', '{id}').ok).toBe(false)
  })
})
