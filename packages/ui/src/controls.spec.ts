import { resetPlatform, setErrorReporter } from '@wearjs/core'
import { chip, screen, slider, stepper, text } from './builders'
import { defineApp, UiHost } from './app'
import { WChip, WSlider, WStepper } from './components'
import { HandlerRegistry, serializeScreen } from './serialize'
import type { ActionPayload, RenderPayload } from './schema/nodes'
import { validatePayload } from './schema'
import {
  decimalPlaces,
  formatNumber,
  highestIndex,
  indexOfValue,
  parseDecimal,
  parseStepValue,
  pickerRange,
  sliderRange,
  stepperRange,
  valueAtIndex,
} from './stepping'

const payloadWith = (node: Record<string, unknown>): Record<string, unknown> => ({
  version: 1,
  screen: { type: 'screen', body: [node] },
  canGoBack: false,
  renderId: 1,
  depth: 0,
})

describe('builders and components', () => {
  it('build the nodes, with every prop passed through', () => {
    const onChange = (): void => undefined
    expect(
      slider({ value: 1, min: 0, max: 2, step: 0.5, label: 'L', color: 'accent', onChange }),
    ).toEqual({
      type: 'slider',
      value: 1,
      min: 0,
      max: 2,
      step: 0.5,
      label: 'L',
      color: 'accent',
      onChange,
    })
    expect(stepper({ value: 3, unit: 'kg', onChange })).toEqual({
      type: 'stepper',
      value: 3,
      unit: 'kg',
      onChange,
    })
    const onTap = (): void => undefined
    expect(chip({ label: 'Run', selected: true, icon: 'heart', onTap })).toEqual({
      type: 'chip',
      label: 'Run',
      selected: true,
      icon: 'heart',
      onTap,
    })
  })

  it('W* aliases are the builders', () => {
    expect(WSlider).toBe(slider)
    expect(WStepper).toBe(stepper)
    expect(WChip).toBe(chip)
  })
})

describe('decimals and text', () => {
  it.each([
    [0, 0],
    [5, 0],
    [0.1, 1],
    [12.375, 3],
    [1e-7, 7],
    [1.5e-7, 8],
    [1e21, 0],
    [-0.25, 2],
  ])('decimalPlaces(%p) is %p', (value, places) => {
    expect(decimalPlaces(value)).toBe(places)
  })

  it.each([
    [0.30000000000000004, '0.3'],
    [5, '5'],
    [-0, '0'],
    [-1e-12, '0'],
    [100, '100'],
    [-2.5, '-2.5'],
    [0.1 + 0.7, '0.8'],
    [1234.000000001, '1234.000000001'],
  ])('formatNumber(%p) is %p', (value, text) => {
    expect(formatNumber(value)).toBe(text)
  })

  it.each([
    ['0', 0],
    ['-0', 0],
    ['12', 12],
    ['-3.25', -3.25],
    ['0.30000000000000004', 0.30000000000000004],
  ])('parseDecimal accepts %p', (text, value) => {
    expect(parseDecimal(text)).toBe(value)
  })

  it.each([
    '',
    ' 1',
    '1 ',
    '+1',
    '.5',
    '5.',
    '1e3',
    '1E3',
    '0x10',
    '01',
    '1,5',
    '--1',
    'NaN',
    'Infinity',
    '-Infinity',
    '1abc',
    '1.2.3',
    '1\n',
    '99999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999999',
  ])('parseDecimal rejects %p', text => {
    expect(parseDecimal(text)).toBeUndefined()
  })

  it.each([undefined, null, 5, true, {}])('parseDecimal rejects the non-string %p', value => {
    expect(parseDecimal(value)).toBeUndefined()
  })
})

describe('slider grid', () => {
  it('uses 0..1 and a tenth of the range by default', () => {
    expect(sliderRange({})).toEqual({ anchor: 0, min: 0, max: 1, step: 0.1 })
    expect(sliderRange({ min: 10, max: 20 }).step).toBe(1)
  })

  it('counts ten steps on 0..1 by 0.1 although 1 / 0.1 is 9.999999999999998', () => {
    expect(1 / 0.1).toBeCloseTo(10, 12)
    expect(highestIndex(sliderRange({ step: 0.1 }))).toBe(10)
    expect(highestIndex(sliderRange({ min: 0, max: 0.3, step: 0.1 }))).toBe(3)
  })

  it('never produces drift on a 0.1 grid', () => {
    const range = sliderRange({ step: 0.1 })
    const values = Array.from({ length: 11 }, (_, k) => valueAtIndex(range, k))
    expect(values).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1])
    expect(0.1 * 3).not.toBe(0.3)
    expect(values.map(formatNumber)).toEqual([
      '0',
      '0.1',
      '0.2',
      '0.3',
      '0.4',
      '0.5',
      '0.6',
      '0.7',
      '0.8',
      '0.9',
      '1',
    ])
  })

  it('rounds to the decimals of the anchor and the step', () => {
    const range = sliderRange({ min: 0.25, max: 2, step: 0.25 })
    expect(valueAtIndex(range, 3)).toBe(1)
    expect(valueAtIndex(range, 7)).toBe(2)
    expect(valueAtIndex(sliderRange({ min: -1, max: 1, step: 0.1 }), 7)).toBe(-0.3)
  })

  it('ends at the last grid value below max when the step does not divide the range', () => {
    const range = sliderRange({ min: 0, max: 1, step: 0.3 })
    expect(highestIndex(range)).toBe(3)
    expect(valueAtIndex(range, 3)).toBe(0.9)
    // 1..13 by 5 gives 1, 6, 11 (the Wear Compose slider documents the same).
    const five = sliderRange({ min: 1, max: 13, step: 5 })
    expect(highestIndex(five)).toBe(2)
    expect(valueAtIndex(five, 2)).toBe(11)
    // max is between the last grid value and the bound: it snaps down to the last value.
    expect(parseStepValue('13', five)).toBe(11)
    expect(parseStepValue('11.9', five)).toBe(11)
    expect(parseStepValue('1', five)).toBe(1)
  })

  it('snaps what a renderer sends to the grid', () => {
    const range = sliderRange({ step: 0.1 })
    expect(parseStepValue('0.30000000000000004', range)).toBe(0.3)
    expect(parseStepValue('0.3', range)).toBe(0.3)
    expect(parseStepValue('0.34', range)).toBe(0.3)
    expect(parseStepValue('0.36', range)).toBe(0.4)
    expect(parseStepValue('0', range)).toBe(0)
    expect(parseStepValue('1', range)).toBe(1)
    expect(parseStepValue('1.0000000001', range)).toBe(1)
    expect(parseStepValue('-0.0000000001', range)).toBe(0)
  })

  it('handles negative ranges and both ends', () => {
    const range = sliderRange({ min: -1, max: 0, step: 0.25 })
    expect(parseStepValue('-1', range)).toBe(-1)
    expect(parseStepValue('-0.75', range)).toBe(-0.75)
    expect(parseStepValue('0', range)).toBe(0)
    const wide = sliderRange({ min: -50, max: 50, step: 5 })
    expect(parseStepValue('-50', wide)).toBe(-50)
    expect(parseStepValue('50', wide)).toBe(50)
    expect(parseStepValue('-3', wide)).toBe(-5)
    expect(indexOfValue(wide, 0)).toBe(10)
  })

  it('drops text that is not a plain decimal and numbers outside the range', () => {
    const range = sliderRange({ step: 0.1 })
    for (const bad of ['', 'NaN', '1e-1', '0.5x', ' 0.5', '+0.5', undefined, '1.1', '-0.1', '2']) {
      expect(() => parseStepValue(bad, range)).toThrow()
    }
  })

  it('refuses a range that cannot be used', () => {
    expect(() => parseStepValue('1', sliderRange({ min: 1, max: 1 }))).toThrow(/usable range/)
    expect(() => parseStepValue('1', sliderRange({ step: 0 }))).toThrow(/usable range/)
    expect(() => parseStepValue('1', sliderRange({ step: -1 }))).toThrow(/usable range/)
    expect(() => parseStepValue('1', sliderRange({ max: NaN }))).toThrow(/usable range/)
  })
})

describe('stepper grid', () => {
  it('anchors at min when there is one, otherwise at the current value', () => {
    expect(stepperRange({ value: 3, min: 0, max: 10 })).toEqual({
      anchor: 0,
      min: 0,
      max: 10,
      step: 1,
    })
    expect(stepperRange({ value: 2.5, step: 0.5 }).anchor).toBe(2.5)
  })

  it('is unbounded on the side without a bound', () => {
    const open = stepperRange({ value: 5 })
    expect(highestIndex(open)).toBeUndefined()
    expect(parseStepValue('6', open)).toBe(6)
    expect(parseStepValue('-1000', open)).toBe(-1000)
    expect(parseStepValue('1000000', open)).toBe(1000000)
    const below = stepperRange({ value: 5, max: 8 })
    expect(parseStepValue('8', below)).toBe(8)
    expect(parseStepValue('-40', below)).toBe(-40)
    expect(() => parseStepValue('9', below)).toThrow()
    const above = stepperRange({ value: 5, min: 2 })
    expect(parseStepValue('2', above)).toBe(2)
    expect(() => parseStepValue('1', above)).toThrow()
  })

  it('snaps an off-grid value of an unanchored stepper to the grid through the current value', () => {
    const open = stepperRange({ value: 0.1, step: 0.1 })
    expect(parseStepValue('0.30000000000000004', open)).toBe(0.3)
    expect(parseStepValue('0.2', open)).toBe(0.2)
    expect(parseStepValue('-0.1', open)).toBe(-0.1)
  })

  it('stops at both bounds with a step that does not divide the range', () => {
    const range = stepperRange({ value: 0, min: 0, max: 10, step: 4 })
    expect(highestIndex(range)).toBe(2)
    expect(parseStepValue('10', range)).toBe(8)
    expect(parseStepValue('8', range)).toBe(8)
  })
})

describe('picker grid', () => {
  it('anchors at min with a step of 1 by default', () => {
    expect(pickerRange({ min: 0, max: 59 })).toEqual({ anchor: 0, min: 0, max: 59, step: 1 })
    expect(highestIndex(pickerRange({ min: 0, max: 59 }))).toBe(59)
    expect(highestIndex(pickerRange({ min: 40, max: 120.5, step: 0.5 }))).toBe(161)
  })

  it('snaps what a renderer sends and keeps it inside the range', () => {
    const range = pickerRange({ min: -5, max: 5, step: 0.5 })
    expect(valueAtIndex(range, 9)).toBe(-0.5)
    expect(parseStepValue('0.24', range)).toBe(0)
    expect(parseStepValue('0.26', range)).toBe(0.5)
    expect(() => parseStepValue('5.5', range)).toThrow()
    expect(parseStepValue('10', pickerRange({ min: 0, max: 10, step: 3 }))).toBe(9)
  })
})

describe('validation', () => {
  const sliderProblems = (props: Record<string, unknown>): string[] =>
    validatePayload(payloadWith({ type: 'slider', value: 0.5, onChange: 'h1', ...props }))
  const stepperProblems = (props: Record<string, unknown>): string[] =>
    validatePayload(payloadWith({ type: 'stepper', value: 5, onChange: 'h1', ...props }))
  const chipProblems = (props: Record<string, unknown>): string[] =>
    validatePayload(payloadWith({ type: 'chip', label: 'A', onTap: 'h1', ...props }))

  it('accepts valid nodes', () => {
    expect(sliderProblems({})).toEqual([])
    expect(
      sliderProblems({ min: -1, max: 1, step: 0.5, value: 0, label: 'L', color: 'warning' }),
    ).toEqual([])
    expect(sliderProblems({ value: 0 })).toEqual([])
    expect(sliderProblems({ value: 1 })).toEqual([])
    expect(sliderProblems({ min: 0, max: 1, step: 1, value: 1 })).toEqual([])
    expect(stepperProblems({})).toEqual([])
    expect(
      stepperProblems({ min: 0, max: 10, step: 2, unit: 'kg', label: 'W', value: 10 }),
    ).toEqual([])
    expect(stepperProblems({ min: 5 })).toEqual([])
    expect(stepperProblems({ max: 5 })).toEqual([])
    expect(chipProblems({})).toEqual([])
    expect(chipProblems({ selected: false, icon: 'heart' })).toEqual([])
  })

  it.each([
    [{ min: 1, max: 1 }, 'screen.body[0].min: 1 is not below max 1'],
    [{ min: 2, max: 1 }, 'screen.body[0].min: 2 is not below max 1'],
    [{ min: 1 }, 'screen.body[0].min: 1 is not below max 1'],
    [{ max: 0 }, 'screen.body[0].min: 0 is not below max 0'],
    [{ step: 0 }, 'screen.body[0].step: 0 is not above 0'],
    [{ step: -0.1 }, 'screen.body[0].step: -0.1 is not above 0'],
    [{ step: 0.0000001 }, 'screen.body[0].step: 1e-7 is below the smallest step 0.000001'],
    [{ step: 1.5 }, 'screen.body[0].step: 1.5 is larger than the range 1'],
    [{ value: 1.01 }, 'screen.body[0].value: 1.01 is outside 0..1'],
    [{ value: -0.01 }, 'screen.body[0].value: -0.01 is outside 0..1'],
    [{ min: 10, max: 20, value: 9 }, 'screen.body[0].value: 9 is outside 10..20'],
    [{ value: 'a' }, 'screen.body[0].value: expected number, got string'],
    [{ value: null }, 'screen.body[0].value: required'],
    [{ min: 'a' }, 'screen.body[0].min: expected number, got string'],
    [{ value: NaN }, 'screen.body[0].value: expected number, got number'],
    [{ value: Infinity }, 'screen.body[0].value: expected number, got number'],
    [{ max: Infinity }, 'screen.body[0].max: expected number, got number'],
    [{ step: NaN }, 'screen.body[0].step: expected number, got number'],
    [{ color: 'pink' }, expect.stringContaining('screen.body[0].color: expected one of')],
    [{ onChange: undefined }, 'screen.body[0].onChange: required'],
    [{ label: 3 }, 'screen.body[0].label: expected string, got number'],
  ])('slider rejects %j', (props, problem) => {
    expect(sliderProblems(props)).toEqual([problem])
  })

  it.each([
    [{ min: 5, max: 5 }, 'screen.body[0].min: 5 is not below max 5'],
    [{ min: 6, max: 5 }, 'screen.body[0].min: 6 is not below max 5'],
    [{ step: 0 }, 'screen.body[0].step: 0 is not above 0'],
    [{ step: 0.0000001 }, 'screen.body[0].step: 1e-7 is below the smallest step 0.000001'],
    [{ min: 0, max: 10, step: 11 }, 'screen.body[0].step: 11 is larger than the range 10'],
    [{ min: 6 }, 'screen.body[0].value: 5 is outside 6..inf'],
    [{ max: 4 }, 'screen.body[0].value: 5 is outside -inf..4'],
    [{ min: 0, max: 4 }, 'screen.body[0].value: 5 is outside 0..4'],
    [{ unit: 3 }, 'screen.body[0].unit: expected string, got number'],
    [{ onChange: undefined }, 'screen.body[0].onChange: required'],
    [{ value: undefined }, 'screen.body[0].value: required'],
  ])('stepper rejects %j', (props, problem) => {
    expect(stepperProblems(props)).toEqual([problem])
  })

  it('does not bound an unbounded stepper by a step', () => {
    expect(stepperProblems({ step: 1000 })).toEqual([])
    expect(stepperProblems({ min: 0, step: 1000 })).toEqual([])
  })

  it.each([
    [{ label: undefined }, 'screen.body[0].label: required'],
    [{ onTap: undefined }, 'screen.body[0].onTap: required'],
    [{ selected: 'yes' }, 'screen.body[0].selected: expected boolean, got string'],
    [{ icon: 'rocket' }, expect.stringContaining('screen.body[0].icon: expected one of heart,')],
    [{ label: 4 }, 'screen.body[0].label: expected string, got number'],
  ])('chip rejects %j', (props, problem) => {
    expect(chipProblems(props)).toEqual([problem])
  })
})

describe('serializer and registry', () => {
  const serialize = (body: Parameters<typeof screen>[0]['body']) => {
    const registry = new HandlerRegistry()
    const tree = serializeScreen(screen({ body }), registry)
    return {
      registry,
      node: tree.body[0] as unknown as Record<string, unknown> & {
        onChange: string
        onTap: string
      },
    }
  }

  it('registers a slider handler that receives numbers', () => {
    const seen: number[] = []
    const { registry, node } = serialize([
      slider({ value: 0.2, step: 0.1, onChange: value => seen.push(value) }),
    ])
    expect(node).toMatchObject({ type: 'slider', value: 0.2, step: 0.1, onChange: 'h1' })
    expect(registry.dispatch(node.onChange, '0.30000000000000004')).toBe(true)
    expect(registry.dispatch(node.onChange, '1')).toBe(true)
    expect(registry.dispatch(node.onChange, '0')).toBe(true)
    expect(seen).toEqual([0.3, 1, 0])
    expect(seen.every(value => typeof value === 'number')).toBe(true)
  })

  it('drops malformed and out-of-range strings with an error, and never calls the handler', () => {
    const seen: number[] = []
    const { registry, node } = serialize([
      slider({ value: 0.2, onChange: value => seen.push(value) }),
    ])
    for (const bad of ['NaN', '', 'abc', '0.5x', '1e0', '1.5', '-0.5', undefined]) {
      expect(() => registry.dispatch(node.onChange, bad)).toThrow(/slider action dropped/)
    }
    expect(seen).toEqual([])
  })

  it('registers a stepper handler with min as the origin of the grid', () => {
    const seen: number[] = []
    const { registry, node } = serialize([
      stepper({ value: 2, min: 1, max: 9, step: 2, onChange: value => seen.push(value) }),
    ])
    registry.dispatch(node.onChange, '3')
    registry.dispatch(node.onChange, '9')
    registry.dispatch(node.onChange, '4.1')
    expect(seen).toEqual([3, 9, 5])
    expect(() => registry.dispatch(node.onChange, '10')).toThrow(/stepper action dropped/)
    expect(() => registry.dispatch(node.onChange, '0')).toThrow(/stepper action dropped/)
  })

  it('registers a stepper without bounds around the value of the render', () => {
    const seen: number[] = []
    const { registry, node } = serialize([
      stepper({ value: 0.1, step: 0.1, onChange: value => seen.push(value) }),
    ])
    registry.dispatch(node.onChange, '0.30000000000000004')
    registry.dispatch(node.onChange, '-5')
    expect(seen).toEqual([0.3, -5])
  })

  it('registers the chip tap and recurses into cards', () => {
    const taps: string[] = []
    const registry = new HandlerRegistry()
    const tree = serializeScreen(
      screen({
        body: [
          chip({ label: 'A', selected: true, onTap: () => taps.push('a') }),
          chip({ label: 'B', onTap: () => taps.push('b') }),
        ],
      }),
      registry,
    )
    expect(tree.body).toEqual([
      { type: 'chip', label: 'A', selected: true, onTap: 'h1' },
      { type: 'chip', label: 'B', onTap: 'h2' },
    ])
    registry.dispatch('h2')
    registry.dispatch('h1')
    expect(taps).toEqual(['b', 'a'])
  })
})

describe('through the app', () => {
  afterEach(() => {
    resetPlatform()
    setErrorReporter()
  })

  const setup = () => {
    const payloads: RenderPayload[] = []
    let listener: ((action: ActionPayload) => void) | undefined
    const host: UiHost = {
      render: payload => payloads.push(payload),
      onAction: l => {
        listener = l
        return () => undefined
      },
    }
    const app = defineApp<{ volume: number }>({
      state: { volume: 0.2 },
      screens: {
        home: ({ state, set }) =>
          screen({
            body: [
              slider({ value: state.volume, step: 0.1, onChange: volume => set({ volume }) }),
              text(String(state.volume)),
            ],
          }),
      },
    })
    app.start(host)
    return { payloads, act: (a: ActionPayload) => listener?.(a) }
  }

  it('updates state with a number and re-renders', () => {
    const { payloads, act } = setup()
    const first = payloads[payloads.length - 1]
    const node = first.screen.body[0] as unknown as { onChange: string }
    act({ handlerId: node.onChange, value: '0.30000000000000004', renderId: first.renderId })
    const last = payloads[payloads.length - 1]
    expect(last.screen.body[0]).toMatchObject({ value: 0.3 })
    expect(last.screen.body[1]).toMatchObject({ value: '0.3' })
  })

  it('reports a dropped action and leaves the state alone', () => {
    const reporter = jest.fn()
    setErrorReporter(reporter)
    const { payloads, act } = setup()
    const first = payloads[payloads.length - 1]
    const node = first.screen.body[0] as unknown as { onChange: string }
    const rendered = payloads.length
    act({ handlerId: node.onChange, value: 'NaN', renderId: first.renderId })
    act({ handlerId: node.onChange, value: '7', renderId: first.renderId })
    expect(reporter).toHaveBeenCalledTimes(2)
    expect(String(reporter.mock.calls[0][0])).toContain('slider action dropped')
    expect(payloads[payloads.length - 1].screen.body[0]).toMatchObject({ value: 0.2 })
    expect(payloads.length).toBe(rendered)
  })
})
