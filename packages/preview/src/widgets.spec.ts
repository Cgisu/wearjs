import { describe, expect, it } from 'vitest'
import { toHtml } from './vnode'
import { isCounting, renderWidgets, timeLeft } from './widgets'
import type { PreviewWidget } from './widgets'

const water: PreviewWidget = {
  id: 'water',
  name: 'Water <&>',
  tint: '#4DDC8C',
  icon: 'drop',
  tile: true,
  content: { label: 'Water', text: '4 of 8', progress: 0.5 },
}
const steps: PreviewWidget = {
  id: 'steps',
  name: 'Steps',
  tint: 'red; background: url(x)',
  tile: false,
  content: { label: 'Today', text: '6,240', unit: 'steps' },
}
const tea: PreviewWidget = {
  id: 'tea',
  name: 'Tea',
  tint: '#FFB340',
  tile: true,
  content: { label: 'Tea', endsAt: 100_000, done: 'Ready' },
}

describe('the widgets under the watch', () => {
  it('draws the round place and the card for watchOS, the round place and the tile for Wear OS', () => {
    const watchos = toHtml(renderWidgets([water, steps], 'watchos', 0))
    expect(watchos.match(/wear-widget-round/g)).toHaveLength(2)
    expect(watchos.match(/wear-widget-card/g)).toHaveLength(2)
    expect(watchos).not.toContain('wear-widget-tile')
    const wearos = toHtml(renderWidgets([water, steps], 'wearos', 0))
    expect(wearos.match(/wear-widget-round/g)).toHaveLength(2)
    expect(wearos.match(/wear-widget-tile/g)).toHaveLength(1)
    expect(wearos).not.toContain('wear-widget-card')
  })

  it('fills the ring and the bar to the part of the goal', () => {
    const html = toHtml(renderWidgets([water], 'watchos', 0))
    expect(html).toContain('stroke-dasharray="50 100"')
    expect(html).toContain('width: 50%')
    const empty = { ...water, content: { ...water.content, progress: 0 } }
    expect(toHtml(renderWidgets([empty], 'watchos', 0))).not.toContain('wear-widget-value')
  })

  it('makes each widget a button whose action names it, and escapes its name', () => {
    const row = renderWidgets([water, steps], 'watchos', 0)
    expect(row.children.map(button => button.action)).toEqual([
      { handlerId: 'water' },
      { handlerId: 'steps' },
    ])
    expect(toHtml(row)).toContain('Water &lt;&amp;&gt;')
  })

  it('takes only a color as the tint', () => {
    const [first, second] = renderWidgets([water, steps], 'watchos', 0).children
    expect(first.attrs.style).toBe('--wear-widget-tint: #4DDC8C')
    expect(second.attrs.style).toBeUndefined()
  })

  it('counts down and then shows the finished text', () => {
    expect(toHtml(renderWidgets([tea], 'wearos', 15_500))).toContain('>1:25<')
    expect(toHtml(renderWidgets([tea], 'wearos', 100_000))).toContain('>Ready<')
    expect(isCounting([water, tea], 99_999)).toBe(true)
    expect(isCounting([water, tea], 100_000)).toBe(false)
  })

  it('writes the time left as the watches do', () => {
    expect(timeLeft(5_000, 0)).toBe('0:05')
    expect(timeLeft(185_000, 0)).toBe('3:05')
    expect(timeLeft(3_785_000, 0)).toBe('1:03:05')
    expect(timeLeft(0, 5_000)).toBe('0:00')
  })
})
