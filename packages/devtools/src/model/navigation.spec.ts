import {
  canGoBack,
  describeOpenOutcome,
  describeReason,
  formatStackPath,
  knownScreenIds,
  navigateCommand,
  navigationLines,
  openRequestCommand,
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

describe('openRequestCommand', () => {
  it('requires a route', () => {
    expect(openRequestCommand(' ', '', '')).toEqual({
      ok: false,
      message: 'Enter a route: the id of a screen that declares open.',
    })
  })

  it('sends navigate with open from the developer tools', () => {
    expect(openRequestCommand(' details ', '', '')).toEqual({
      ok: true,
      value: { type: 'navigate', screenId: 'details', open: { source: 'devtools' } },
    })
  })

  it('carries params and detail as JSON objects', () => {
    expect(openRequestCommand('details', '{"id":"run"}', '{"note":"inspector"}')).toEqual({
      ok: true,
      value: {
        type: 'navigate',
        screenId: 'details',
        params: { id: 'run' },
        open: { source: 'devtools', detail: { note: 'inspector' } },
      },
    })
  })

  it('names the field that is not a JSON object', () => {
    expect(openRequestCommand('details', '[1]', '')).toEqual({
      ok: false,
      message: 'Params must be a JSON object, such as {"id": "run"}.',
    })
    expect(openRequestCommand('details', '', '"text"')).toEqual({
      ok: false,
      message: 'Detail must be a JSON object, such as {"id": "run"}.',
    })
    expect(openRequestCommand('details', '', '{note}').ok).toBe(false)
  })
})

describe('open requests in the history', () => {
  const opened = (open: NavigationEntry['open'], reason = 'push'): NavigationEntry => ({
    id: 1,
    stack: [frame('home'), frame('details')],
    reason,
    at: 1,
    open,
  })

  it('describes every outcome and flags refused and dropped', () => {
    expect(
      ['opened', 'replaced', 'unchanged', 'ignored', 'refused', 'dropped'].map(outcome => {
        const info = describeOpenOutcome(outcome)
        return [info.title, info.failed]
      }),
    ).toEqual([
      ['Opened', false],
      ['Replaced', false],
      ['Unchanged', false],
      ['Ignored', false],
      ['Refused', true],
      ['Dropped', true],
    ])
    expect(describeOpenOutcome('later')).toMatchObject({
      title: 'later',
      explanation: 'An outcome this inspector does not know.',
      failed: false,
    })
  })

  it('gives a line the outcome, the source and the route of its request', () => {
    const [line] = navigationLines([
      opened({ source: 'devtools', route: 'details', outcome: 'opened' }),
    ])
    expect(line.reason.title).toBe('Push')
    expect(line.open).toMatchObject({
      source: 'devtools',
      route: 'details',
      outcome: { title: 'Opened', failed: false },
      text: 'open request from devtools for details',
    })
  })

  it('writes a request without a route as one from its source', () => {
    const [line] = navigationLines([
      opened({ source: 'notification', outcome: 'ignored' }, 'snapshot'),
    ])
    expect(line.open?.text).toBe('open request from notification')
    expect(line.open?.outcome.title).toBe('Ignored')
  })

  it('leaves a line without a request as it was', () => {
    const [line] = navigationLines([opened(undefined)])
    expect(line.open).toBeUndefined()
    expect('open' in line).toBe(false)
  })
})
