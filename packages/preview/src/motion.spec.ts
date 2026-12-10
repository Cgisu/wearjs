import type { RenderPayload } from '@wearjs/ui'
import { PREVIEW_CSS, renderPreview, type PreviewNode } from './index'
import { MOTION_ATTR, MOVED_CLASS, motionValue, movedPaths, type MotionFrame } from './motion'

const frame = (
  values: Record<string, string>,
  depth = 0,
  dimmed = false,
  type = 'metric',
): MotionFrame => ({
  depth,
  dimmed,
  values: new Map(Object.entries(values).map(([path, value]) => [path, { type, value }])),
})

const all = (node: PreviewNode): PreviewNode[] => [node, ...node.children.flatMap(all)]

describe('motion hint in the preview', () => {
  it('honours the hint of a text or a metric whose path is all keys', () => {
    expect(
      motionValue({ type: 'metric', label: 'L', value: '3', animate: 'value' }, 'body.k:laps'),
    ).toBe('3')
    expect(
      motionValue({ type: 'text', value: 'Run', animate: 'value' }, 'body.k:stats.body.k:status'),
    ).toBe('Run')
    // An index in the path: the node or a container above it has no key.
    expect(motionValue({ type: 'text', value: 'Run', animate: 'value' }, 'body.0')).toBeUndefined()
    expect(
      motionValue({ type: 'text', value: 'Run', animate: 'value' }, 'body.2.body.k:status'),
    ).toBeUndefined()
    expect(motionValue({ type: 'text', value: 'Run' }, 'body.k:status')).toBeUndefined()
    expect(
      motionValue({ type: 'text', value: 'Run', animate: 'presence' }, 'body.k:s'),
    ).toBeUndefined()
    expect(
      motionValue({ type: 'progressRing', value: 0.5, animate: 'value' }, 'body.k:r'),
    ).toBeUndefined()
  })

  it('moves a changed value of the same screen, and nothing else', () => {
    const before = frame({ 'body.k:laps': '3', 'body.k:pace': '5:12' })
    expect(movedPaths(before, frame({ 'body.k:laps': '4', 'body.k:pace': '5:12' }), false)).toEqual(
      ['body.k:laps'],
    )
    // A value that was not drawn before has nothing to move from.
    expect(movedPaths(before, frame({ 'body.k:time': '1:00' }), false)).toEqual([])
    // A node of another type under the same key replaces it.
    expect(movedPaths(before, frame({ 'body.k:laps': '4' }, 0, false, 'text'), false)).toEqual([])
  })

  it.each([
    ['the first draw', undefined, frame({ a: '4' }), false],
    ['a push', frame({ a: '3' }), frame({ a: '4' }, 1), false],
    ['a pop', frame({ a: '3' }, 1), frame({ a: '4' }), false],
    ["the render after a control's change", frame({ a: '3' }), frame({ a: '4' }), true],
    ['a dimmed screen', frame({ a: '3' }, 0, true), frame({ a: '4' }, 0, true), false],
    ['the draw the screen dims in', frame({ a: '3' }), frame({ a: '4' }, 0, true), false],
    ['the draw the screen comes on in', frame({ a: '3' }, 0, true), frame({ a: '4' }), false],
  ] as const)('draws %s at once', (_name, before, next, echo) => {
    expect(movedPaths(before, next, echo)).toEqual([])
  })

  it("marks the payload's value of a hinted node, not the dimmed placeholder", () => {
    const payload = {
      version: 1,
      renderId: 1,
      depth: 0,
      canGoBack: false,
      screen: {
        body: [
          {
            type: 'metric',
            key: 'laps',
            label: 'Laps',
            value: '3',
            animate: 'value',
            dimmed: 'placeholder',
          },
          { type: 'card', body: [{ type: 'text', key: 'inner', value: 'x', animate: 'value' }] },
        ],
      },
    } as unknown as RenderPayload
    const nodes = all(renderPreview(payload, { skin: 'wearos', dimmed: true }))
    const marked = nodes.filter(n => n.attrs[MOTION_ATTR] !== undefined)
    expect(marked.map(n => [n.path, n.attrs[MOTION_ATTR]])).toEqual([['body.k:laps', '3']])
  })

  it('draws no motion under reduced motion or while dimmed', () => {
    expect(PREVIEW_CSS).toContain(`.${MOVED_CLASS} { animation: wear-value-in 200ms ease-out; }`)
    expect(PREVIEW_CSS).toMatch(
      new RegExp(
        `@media \\(prefers-reduced-motion: reduce\\) \\{[^\\n]*\\.${MOVED_CLASS} \\{ animation: none; \\}`,
      ),
    )
    expect(PREVIEW_CSS).toContain(`.wear-dimmed .${MOVED_CLASS} { animation: none; }`)
  })
})
