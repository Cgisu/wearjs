import {
  button,
  chip,
  image,
  list,
  metric,
  progressRing,
  screen,
  sectionHeader,
  slider,
  stepper,
  text,
  toggle,
} from './builders'
import { validatePayload } from './schema/validate'
import { renderPayload, serializeScreen, HandlerRegistry } from './serialize'

// App data is often a number where the schema wants text, or a NaN from a
// division by zero. The watchOS decoder drops the whole frame on either.
const n = 42 as unknown as string

describe('builders', () => {
  it('turns text props given as numbers into strings', () => {
    const noop = () => undefined
    const nodes = [
      text(n),
      metric({ label: n, value: 3, unit: n }),
      list({ items: [{ id: n, label: n, detail: n }] }),
      button({ label: n, onTap: noop }),
      progressRing({ value: 0.5, label: n }),
      toggle({ label: n, value: true, onChange: noop }),
      sectionHeader(n),
      image({ src: 'assets/a.png', alt: n }),
      slider({ value: 0.5, label: n, onChange: noop }),
      stepper({ value: 1, label: n, unit: n, onChange: noop }),
      chip({ label: n, onTap: noop }),
    ]
    const tree = serializeScreen(screen({ title: n, body: nodes }), new HandlerRegistry())
    expect(validatePayload(renderPayload(tree, false))).toEqual([])
    expect(tree.title).toBe('42')
    expect(JSON.stringify(tree)).not.toMatch(/:42[,}]/)
  })

  it('leaves absent optional text props absent', () => {
    expect(metric({ label: 'HR', value: 60 })).toEqual({ type: 'metric', label: 'HR', value: '60' })
    expect(Object.keys(metric({ label: 'HR', value: 60 }))).toEqual(['type', 'label', 'value'])
    expect(Object.keys(progressRing({ value: 1 }))).toEqual(['type', 'value'])
    expect(Object.keys(list({ items: [{ id: 'a', label: 'A' }] }).items[0])).toEqual([
      'id',
      'label',
    ])
  })

  it.each([NaN, Infinity, -Infinity])('draws a ring with value %p as empty', value => {
    expect(progressRing({ value }).value).toBe(0)
  })

  it('keeps clamping a ring value and reading a numeric string', () => {
    expect(progressRing({ value: 2 }).value).toBe(1)
    expect(progressRing({ value: -1 }).value).toBe(0)
    expect(progressRing({ value: '0.25' as unknown as number }).value).toBe(0.25)
  })

  it.each([NaN, Infinity])('puts a slider or stepper with value %p at its lower end', value => {
    const noop = () => undefined
    expect(slider({ value, onChange: noop }).value).toBe(0)
    expect(slider({ value, min: 2, max: 4, onChange: noop }).value).toBe(2)
    expect(stepper({ value, min: 3, onChange: noop }).value).toBe(3)
    expect(stepper({ value, onChange: noop }).value).toBe(0)
  })
})
