import { formatBytes } from './format'
import { DEFAULT_THRESHOLDS } from './thresholds'
import type { Thresholds } from './thresholds'
import type { BridgeCall, RenderSummary, SessionSnapshot } from './types'

export type WarningKind = 'payload' | 'render-time' | 'render-rate' | 'bridge-call'

export interface PerformanceWarning {
  readonly kind: WarningKind
  /** What was measured and the threshold, in words. */
  readonly message: string
  /** The worst measured value (bytes, milliseconds, renders). */
  readonly measured: number
  readonly threshold: number
  /** How many renders or calls crossed the threshold. */
  readonly count: number
}

const ms = (value: number): string => `${Number.isInteger(value) ? value : value.toFixed(1)} ms`
const occurrences = (n: number): string => (n === 1 ? 'once' : `${n} times`)

/** The most renders within any one-second window (inclusive at both ends), and the end of that window. */
export function peakRenderRate(renders: readonly Pick<RenderSummary, 'at'>[]): number {
  const times = renders.map(render => render.at).sort((a, b) => a - b)
  let peak = 0
  let start = 0
  for (let end = 0; end < times.length; end++) {
    while (times[end] - times[start] > 1000) {
      start++
    }
    peak = Math.max(peak, end - start + 1)
  }
  return peak
}

/**
 * Findings over the bounded render history and the bridge calls. A value
 * crosses a threshold only when it is strictly greater. One warning per kind,
 * worst case first in its message.
 */
export function performanceWarnings(
  snapshot: Pick<SessionSnapshot, 'renders' | 'bridge'>,
  thresholds: Pick<
    Thresholds,
    'payloadBytes' | 'renderMs' | 'rendersPerSecond' | 'bridgeCallMs'
  > = DEFAULT_THRESHOLDS,
): PerformanceWarning[] {
  const warnings: PerformanceWarning[] = []
  const { renders, bridge } = snapshot

  const large = renders.filter(render => render.bytes > thresholds.payloadBytes)
  if (large.length > 0) {
    const worst = large.reduce((a, b) => (b.bytes > a.bytes ? b : a))
    warnings.push({
      kind: 'payload',
      measured: worst.bytes,
      threshold: thresholds.payloadBytes,
      count: large.length,
      message: `Payload of ${formatBytes(worst.bytes)} in render #${worst.renderId} (${worst.screenId}) is larger than ${formatBytes(thresholds.payloadBytes)}; ${occurrences(large.length)} in the recorded renders.`,
    })
  }

  const slow = renders.filter(render => render.durationMs > thresholds.renderMs)
  if (slow.length > 0) {
    const worst = slow.reduce((a, b) => (b.durationMs > a.durationMs ? b : a))
    warnings.push({
      kind: 'render-time',
      measured: worst.durationMs,
      threshold: thresholds.renderMs,
      count: slow.length,
      message: `Render #${worst.renderId} (${worst.screenId}) took ${ms(worst.durationMs)}, longer than ${ms(thresholds.renderMs)}; ${occurrences(slow.length)} in the recorded renders.`,
    })
  }

  const rate = peakRenderRate(renders)
  if (rate > thresholds.rendersPerSecond) {
    warnings.push({
      kind: 'render-rate',
      measured: rate,
      threshold: thresholds.rendersPerSecond,
      count: 1,
      message: `${rate} renders within one second, more than ${thresholds.rendersPerSecond}.`,
    })
  }

  const calls = bridge.calls.filter(
    (call: BridgeCall) => !call.pending && (call.durationMs ?? 0) > thresholds.bridgeCallMs,
  )
  if (calls.length > 0) {
    const worst = calls.reduce((a, b) => ((b.durationMs ?? 0) > (a.durationMs ?? 0) ? b : a))
    warnings.push({
      kind: 'bridge-call',
      measured: worst.durationMs ?? 0,
      threshold: thresholds.bridgeCallMs,
      count: calls.length,
      message: `${worst.plugin}.${worst.method} took ${ms(worst.durationMs ?? 0)}, longer than ${ms(thresholds.bridgeCallMs)}; ${occurrences(calls.length)} among the recorded calls.`,
    })
  }
  return warnings
}

export interface ChartBar {
  readonly index: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly value: number
  /** The value is above the chart's limit line. */
  readonly over: boolean
}

export interface ChartGeometry {
  readonly width: number
  readonly height: number
  readonly bars: readonly ChartBar[]
  /** The highest value of the series; 0 for an empty one. */
  readonly peak: number
  /** The top of the scale: the larger of `peak` and the limit. */
  readonly max: number
  /** Vertical position of the limit line, or null without a limit. */
  readonly limitY: number | null
}

export interface ChartOptions {
  /** Default 300. */
  width?: number
  /** Default 60. */
  height?: number
  /** Space between bars. Default 2. */
  gap?: number
  /** A bar never gets wider than this. Default 14. */
  maxBarWidth?: number
  /** A value above zero is at least this tall so it stays visible. Default 1. */
  minBarHeight?: number
  /** Draws a limit line; the scale always reaches it. */
  limit?: number
}

/**
 * Bars for a series, left to right, each scaled against the larger of the
 * series maximum and the limit. An empty series has no bars; a series of
 * zeros has bars of height 0.
 */
export function barChart(values: readonly number[], options: ChartOptions = {}): ChartGeometry {
  const { width = 300, height = 60, gap = 2, maxBarWidth = 14, minBarHeight = 1, limit } = options
  const finite = values.map(value => (isFinite(value) && value > 0 ? value : 0))
  const peak = Math.max(0, ...finite)
  const max = Math.max(peak, limit !== undefined && isFinite(limit) ? limit : 0)
  const count = finite.length
  const slot = count === 0 ? 0 : (width + gap) / count
  const barWidth = Math.max(1, Math.min(maxBarWidth, slot - gap))
  const scale = (value: number): number =>
    max === 0 || value === 0 ? 0 : Math.min(height, Math.max(minBarHeight, (value / max) * height))
  const bars = finite.map((value, index) => {
    const barHeight = scale(value)
    return {
      index,
      x: index * slot,
      y: height - barHeight,
      width: barWidth,
      height: barHeight,
      value,
      over: limit !== undefined && value > limit,
    }
  })
  return {
    width,
    height,
    bars,
    peak,
    max,
    limitY: limit === undefined || max === 0 ? null : height - scale(limit),
  }
}

export type ChartMetric = 'bytes' | 'durationMs'

export interface RenderBar extends ChartBar {
  readonly renderId: number
  readonly screenId: string
  /** Text for the bar's `<title>`: screen id, render id and the value. */
  readonly title: string
}

export interface RenderChart extends Omit<ChartGeometry, 'bars'> {
  readonly metric: ChartMetric
  readonly bars: readonly RenderBar[]
}

/** The chart of one metric over the render history, oldest on the left, with the matching threshold as limit. */
export function renderChart(
  renders: readonly RenderSummary[],
  metric: ChartMetric,
  thresholds: Pick<Thresholds, 'payloadBytes' | 'renderMs'> = DEFAULT_THRESHOLDS,
  options: ChartOptions = {},
): RenderChart {
  const limit = metric === 'bytes' ? thresholds.payloadBytes : thresholds.renderMs
  const geometry = barChart(
    renders.map(render => render[metric]),
    { limit, ...options },
  )
  return {
    ...geometry,
    metric,
    bars: geometry.bars.map(bar => {
      const render = renders[bar.index]
      const shown = metric === 'bytes' ? formatBytes(render.bytes) : ms(render.durationMs)
      return {
        ...bar,
        renderId: render.renderId,
        screenId: render.screenId,
        title: `${render.screenId} · render #${render.renderId} · ${shown}`,
      }
    }),
  }
}
