import { barChart, peakRenderRate, performanceWarnings, renderChart } from './performance'
import { DEFAULT_THRESHOLDS, resolveThresholds } from './thresholds'
import type { BridgeCall, RenderSummary } from './types'

const render = (renderId: number, extra: Partial<RenderSummary> = {}): RenderSummary => ({
  renderId,
  screenId: 'home',
  depth: 0,
  bytes: 100,
  durationMs: 2,
  at: renderId * 1000,
  nodeCount: 5,
  ...extra,
})

const bridge = (calls: BridgeCall[] = []) => ({ calls, events: [], pending: 0 })
const settled = (durationMs: number, extra: Partial<BridgeCall> = {}): BridgeCall => ({
  id: 'c',
  plugin: 'Storage',
  method: 'get',
  pending: false,
  at: 0,
  durationMs,
  ...extra,
})

describe('thresholds', () => {
  it('has documented defaults and accepts overrides', () => {
    expect(DEFAULT_THRESHOLDS).toEqual({
      payloadBytes: 8192,
      renderMs: 16,
      rendersPerSecond: 10,
      bridgeCallMs: 1000,
      slowPendingMs: 5000,
    })
    expect(resolveThresholds({ renderMs: 8 })).toMatchObject({ renderMs: 8, payloadBytes: 8192 })
  })
})

describe('peakRenderRate', () => {
  it('counts the most renders in any one-second window, inclusive', () => {
    expect(peakRenderRate([])).toBe(0)
    expect(peakRenderRate([{ at: 5 }])).toBe(1)
    expect(peakRenderRate([{ at: 0 }, { at: 1000 }])).toBe(2)
    expect(peakRenderRate([{ at: 0 }, { at: 1001 }])).toBe(1)
    expect(peakRenderRate([{ at: 0 }, { at: 100 }, { at: 200 }, { at: 5000 }])).toBe(3)
  })
})

describe('performanceWarnings', () => {
  const none = { renders: [] as RenderSummary[], bridge: bridge() }

  it('reports nothing for an empty or healthy session', () => {
    expect(performanceWarnings(none)).toEqual([])
    expect(
      performanceWarnings({ renders: [render(1), render(2)], bridge: bridge([settled(20)]) }),
    ).toEqual([])
  })

  it('flags a payload only above 8 kB', () => {
    expect(
      performanceWarnings({ renders: [render(1, { bytes: 8192 })], bridge: bridge() }),
    ).toEqual([])
    const [warning] = performanceWarnings({
      renders: [render(1, { bytes: 8193 }), render(2, { bytes: 9000 })],
      bridge: bridge(),
    })
    expect(warning).toMatchObject({ kind: 'payload', measured: 9000, threshold: 8192, count: 2 })
    expect(warning.message).toContain('8.8 kB')
    expect(warning.message).toContain('render #2')
    expect(warning.message).toContain('8.0 kB')
  })

  it('flags a render only above 16 ms', () => {
    expect(
      performanceWarnings({ renders: [render(1, { durationMs: 16 })], bridge: bridge() }),
    ).toEqual([])
    const [warning] = performanceWarnings({
      renders: [render(1, { durationMs: 16.5 })],
      bridge: bridge(),
    })
    expect(warning).toMatchObject({ kind: 'render-time', measured: 16.5, threshold: 16, count: 1 })
    expect(warning.message).toContain('16.5 ms')
    expect(warning.message).toContain('16 ms')
  })

  it('flags more than 10 renders within one second', () => {
    const burst = (n: number) =>
      Array.from({ length: n }, (_, i) => render(i + 1, { at: 5000 + i * 50 }))
    expect(performanceWarnings({ renders: burst(10), bridge: bridge() })).toEqual([])
    const [warning] = performanceWarnings({ renders: burst(11), bridge: bridge() })
    expect(warning).toMatchObject({ kind: 'render-rate', measured: 11, threshold: 10 })
    expect(warning.message).toBe('11 renders within one second, more than 10.')
  })

  it('does not count renders that are more than a second apart', () => {
    const spread = Array.from({ length: 30 }, (_, i) => render(i + 1, { at: i * 1001 }))
    expect(performanceWarnings({ renders: spread, bridge: bridge() })).toEqual([])
  })

  it('flags a settled bridge call only above 1 s and ignores pending ones', () => {
    expect(performanceWarnings({ renders: [], bridge: bridge([settled(1000)]) })).toEqual([])
    const [warning] = performanceWarnings({
      renders: [],
      bridge: bridge([
        settled(1200),
        settled(3000, { method: 'sync' }),
        { ...settled(0), pending: true, durationMs: undefined },
      ]),
    })
    expect(warning).toMatchObject({ kind: 'bridge-call', measured: 3000, count: 2 })
    expect(warning.message).toContain('Storage.sync took 3000 ms')
    expect(warning.message).toContain('1000 ms')
  })

  it('uses overridden thresholds and keeps a fixed order of kinds', () => {
    const warnings = performanceWarnings(
      {
        renders: [render(1, { bytes: 600, durationMs: 9 })],
        bridge: bridge([settled(300)]),
      },
      resolveThresholds({ payloadBytes: 500, renderMs: 8, bridgeCallMs: 200 }),
    )
    expect(warnings.map(w => w.kind)).toEqual(['payload', 'render-time', 'bridge-call'])
  })
})

describe('barChart', () => {
  it('has no bars for an empty series', () => {
    const chart = barChart([], { width: 100, height: 40 })
    expect(chart.bars).toEqual([])
    expect(chart.max).toBe(0)
    expect(chart.limitY).toBeNull()
  })

  it('scales the bars against the series maximum, bottom aligned', () => {
    const chart = barChart([10, 20, 5], { width: 100, height: 40, gap: 4, maxBarWidth: 100 })
    expect(chart.max).toBe(20)
    expect(chart.bars.map(bar => bar.height)).toEqual([20, 40, 10])
    expect(chart.bars.map(bar => bar.y)).toEqual([20, 0, 30])
    const slot = (100 + 4) / 3
    expect(chart.bars[1].x).toBeCloseTo(slot)
    expect(chart.bars[0].width).toBeCloseTo(slot - 4)
    const last = chart.bars[2]
    expect(last.x + last.width).toBeCloseTo(100)
  })

  it('draws zeros as empty bars without dividing by zero', () => {
    const chart = barChart([0, 0], { height: 40 })
    expect(chart.max).toBe(0)
    expect(chart.bars.map(bar => [bar.height, bar.y])).toEqual([
      [0, 40],
      [0, 40],
    ])
  })

  it('gives a single value one bar of full height, no wider than the cap', () => {
    const chart = barChart([7], { width: 300, height: 60, maxBarWidth: 14 })
    expect(chart.bars).toHaveLength(1)
    expect(chart.bars[0]).toMatchObject({ x: 0, y: 0, height: 60, width: 14 })
  })

  it('keeps a tiny positive value visible', () => {
    const chart = barChart([1, 10000], { height: 50, minBarHeight: 2 })
    expect(chart.bars[0].height).toBe(2)
  })

  it('treats negative and non-finite values as zero', () => {
    const chart = barChart([-5, NaN, Infinity, 4], { height: 10 })
    expect(chart.bars.map(bar => bar.value)).toEqual([0, 0, 0, 4])
  })

  it('includes the limit in the scale and marks bars above it', () => {
    const below = barChart([5, 10], { height: 100, limit: 20 })
    expect(below.max).toBe(20)
    expect(below.peak).toBe(10)
    expect(below.limitY).toBe(0)
    expect(below.bars.map(bar => bar.height)).toEqual([25, 50])
    expect(below.bars.some(bar => bar.over)).toBe(false)
    const above = barChart([5, 40], { height: 100, limit: 20 })
    expect(above.max).toBe(40)
    expect(above.peak).toBe(40)
    expect(above.limitY).toBe(50)
    expect(above.bars.map(bar => bar.over)).toEqual([false, true])
  })

  it('narrows the bars to fit many values', () => {
    const chart = barChart(
      Array.from({ length: 50 }, () => 1),
      { width: 300, gap: 2 },
    )
    const last = chart.bars[49]
    expect(last.x + last.width).toBeLessThanOrEqual(300.0001)
    expect(chart.bars[0].width).toBeLessThan(14)
  })
})

describe('renderChart', () => {
  const renders = [
    render(1, { bytes: 100, durationMs: 4 }),
    render(2, { screenId: 'log', bytes: 9000, durationMs: 30 }),
  ]

  it('labels each bar with the screen id and render id', () => {
    const chart = renderChart(renders, 'bytes')
    expect(chart.bars.map(bar => bar.title)).toEqual([
      'home · render #1 · 100 B',
      'log · render #2 · 8.8 kB',
    ])
    expect(chart.bars.map(bar => bar.over)).toEqual([false, true])
    expect(chart.bars[1]).toMatchObject({ renderId: 2, screenId: 'log' })
    expect(chart.metric).toBe('bytes')
  })

  it('charts durations against the render limit', () => {
    const chart = renderChart(renders, 'durationMs')
    expect(chart.bars.map(bar => bar.title)).toEqual([
      'home · render #1 · 4 ms',
      'log · render #2 · 30 ms',
    ])
    expect(chart.bars.map(bar => bar.over)).toEqual([false, true])
    expect(chart.limitY).not.toBeNull()
  })

  it('handles an empty history', () => {
    expect(renderChart([], 'bytes').bars).toEqual([])
  })
})
