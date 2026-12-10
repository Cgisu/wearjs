import {
  button,
  card,
  chip,
  divider,
  icon,
  image,
  input,
  list,
  metric,
  picker,
  pickerGroup,
  progressRing,
  row,
  screen,
  sectionHeader,
  slider,
  spacer,
  stack,
  stepper,
  text,
  toggle,
} from './builders'
import { NODE_SPECS } from './schema/specs'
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
      picker({ label: n, options: [{ id: n, label: n }], value: n, onChange: noop }),
      picker({ label: n, min: 0, max: 50, unit: n, value: 42, onChange: noop }),
      pickerGroup({
        label: n,
        separator: n,
        body: [picker({ label: n, min: 0, max: 50, value: 42, onChange: noop })],
      }),
      input({ value: n, placeholder: n, label: n, onChange: noop }),
    ]
    const tree = serializeScreen(screen({ title: n, body: nodes }), new HandlerRegistry())
    expect(validatePayload(renderPayload(tree, false, 1, 0))).toEqual([])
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

  describe('picker', () => {
    const noop = () => undefined

    it('writes the number of the range form as plain decimal text', () => {
      expect(
        picker({ label: 'Weight', min: 40, max: 120, step: 0.5, value: 72.5, onChange: noop }),
      ).toEqual({
        type: 'picker',
        label: 'Weight',
        min: 40,
        max: 120,
        step: 0.5,
        value: '72.5',
        onChange: noop,
      })
      expect(
        picker({ label: 'L', min: 0, max: 1, step: 0.1, value: 0.1 * 3, onChange: noop }).value,
      ).toBe('0.3')
      expect(picker({ label: 'L', min: -5, max: 5, value: -0, onChange: noop }).value).toBe('0')
    })

    it.each([NaN, Infinity, -Infinity])('puts a range with value %p at min', value => {
      expect(picker({ label: 'L', min: 3, max: 9, value, onChange: noop }).value).toBe('3')
    })

    it('keeps the options form as given, with ids and labels as text', () => {
      const node = picker({
        label: 'Sport',
        options: [
          { id: 'run', label: 'Run' },
          { id: n, label: n },
        ],
        value: 'run',
        wrap: false,
        onChange: noop,
      })
      expect(node).toEqual({
        type: 'picker',
        label: 'Sport',
        options: [
          { id: 'run', label: 'Run' },
          { id: '42', label: '42' },
        ],
        value: 'run',
        wrap: false,
        onChange: noop,
      })
      expect(Object.keys(node)).not.toContain('min')
    })
  })

  describe('key', () => {
    const noop = () => undefined
    // One call per node type, each with the key `k`.
    const keyed = {
      text: () => text('T', { key: 'k' }),
      metric: () => metric({ label: 'L', value: 1, key: 'k' }),
      list: () => list({ items: [], key: 'k' }),
      button: () => button({ label: 'B', onTap: noop, key: 'k' }),
      progressRing: () => progressRing({ value: 0.5, key: 'k' }),
      spacer: () => spacer({ key: 'k' }),
      toggle: () => toggle({ label: 'T', value: true, onChange: noop, key: 'k' }),
      card: () => card({ body: [], key: 'k' }),
      stack: () => stack({ body: [], key: 'k' }),
      row: () => row({ body: [], key: 'k' }),
      sectionHeader: () => sectionHeader('S', { key: 'k' }),
      divider: () => divider({ key: 'k' }),
      icon: () => icon({ name: 'heart', key: 'k' }),
      image: () => image({ src: 'assets/a.png', key: 'k' }),
      slider: () => slider({ value: 0.5, onChange: noop, key: 'k' }),
      stepper: () => stepper({ value: 1, onChange: noop, key: 'k' }),
      chip: () => chip({ label: 'C', onTap: noop, key: 'k' }),
      picker: () => picker({ label: 'P', min: 0, max: 9, value: 1, onChange: noop, key: 'k' }),
      pickerGroup: () => pickerGroup({ label: 'G', body: [], key: 'k' }),
      input: () => input({ value: '', onChange: noop, key: 'k' }),
    }

    it('is passed through by the builder of every body node type', () => {
      const types = Object.keys(NODE_SPECS).filter(type => type !== 'screen')
      expect(Object.keys(keyed).sort()).toEqual(types.sort())
      for (const [type, build] of Object.entries(keyed)) {
        const node = build() as { type: string; key?: unknown }
        expect([node.type, node.key]).toEqual([type, 'k'])
      }
    })

    it('is turned into a string when app data gives a number', () => {
      expect(button({ label: 'B', onTap: noop, key: n }).key).toBe('42')
      expect(text('T', { key: n }).key).toBe('42')
      expect(card({ body: [], key: n }).key).toBe('42')
      expect(sectionHeader('S', { key: n }).key).toBe('42')
      expect(spacer({ key: n }).key).toBe('42')
    })

    it('stays absent when not given, and the builders without props still take none', () => {
      expect(Object.keys(spacer())).toEqual(['type'])
      expect(Object.keys(divider())).toEqual(['type'])
      expect(sectionHeader('S')).toEqual({ type: 'sectionHeader', label: 'S' })
      expect(Object.keys(button({ label: 'B', onTap: noop }))).not.toContain('key')
      // Called through `map`, the index in the props position is ignored.
      expect(['A', 'B'].map(sectionHeader as (label: string) => unknown)).toEqual([
        { type: 'sectionHeader', label: 'A' },
        { type: 'sectionHeader', label: 'B' },
      ])
    })
  })

  describe('dimmed', () => {
    const noop = () => undefined

    it('is passed through with the key, the placeholder on text and metric', () => {
      expect(text('T', { dimmed: 'placeholder' })).toEqual({
        type: 'text',
        value: 'T',
        dimmed: 'placeholder',
      })
      expect(metric({ label: 'L', value: 1, dimmed: 'placeholder' }).dimmed).toBe('placeholder')
      expect(button({ label: 'B', onTap: noop, dimmed: 'hide' }).dimmed).toBe('hide')
      expect(card({ body: [], key: 'k', dimmed: 'hide' })).toEqual({
        type: 'card',
        body: [],
        key: 'k',
        dimmed: 'hide',
      })
      expect(sectionHeader('S', { dimmed: 'hide' })).toEqual({
        type: 'sectionHeader',
        label: 'S',
        dimmed: 'hide',
      })
      expect(spacer({ key: 'k', dimmed: 'hide' })).toEqual({
        type: 'spacer',
        key: 'k',
        dimmed: 'hide',
      })
      expect(divider({ dimmed: 'hide' })).toEqual({ type: 'divider', dimmed: 'hide' })
    })
  })

  describe('animate', () => {
    it('is passed through beside the key of a text or a metric', () => {
      expect(text('Running', { key: 'status', animate: 'value' })).toEqual({
        type: 'text',
        value: 'Running',
        key: 'status',
        animate: 'value',
      })
      expect(metric({ key: 'laps', label: 'Laps', value: 3, animate: 'value' })).toEqual({
        type: 'metric',
        label: 'Laps',
        value: '3',
        key: 'laps',
        animate: 'value',
      })
    })

    it('is left out when not given', () => {
      expect('animate' in text('T', { key: 'k' })).toBe(false)
      expect('animate' in metric({ label: 'L', value: 1 })).toBe(false)
    })
  })
})
