import type { RenderPayload } from '@wearjs/ui'
import {
  formatNumber as uiFormat,
  indexOfValue as uiIndex,
  sliderRange,
  stepperRange,
  valueAtIndex,
} from '../../ui/src/stepping'
import { PREVIEW_CSS, renderPreview, toHtml, type PreviewNode } from './index'
import { formatNumber, indexOfValue, sliderGrid, stepperGrid, textAtIndex } from './steps'

const withBody = (body: unknown[]): RenderPayload =>
  ({ version: 1, screen: { type: 'screen', body }, canGoBack: false }) as RenderPayload
const all = (node: PreviewNode): PreviewNode[] => [node, ...node.children.flatMap(all)]
const byClass = (node: PreviewNode, cls: string): PreviewNode[] =>
  all(node).filter(n => n.classes.includes(cls))
const textOf = (node: PreviewNode): string =>
  (node.text ?? '') + node.children.map(textOf).join(' ')
const draw = (body: unknown[], skin: 'watchos' | 'wearos' = 'watchos'): PreviewNode =>
  renderPreview(withBody(body), { skin })

describe('the grid copy in the preview matches the runtime', () => {
  const sliders = [
    {},
    { step: 0.1 },
    { min: -1, max: 1, step: 0.1 },
    { min: 0, max: 100, step: 5 },
    { min: 1, max: 13, step: 5 },
    { min: 0, max: 1, step: 0.3 },
    { min: 0.25, max: 2, step: 0.25 },
    { min: -50, max: 50, step: 5 },
    { min: 0, max: 3, step: 0.000001 },
  ]
  it.each(sliders)('slider %j', props => {
    const mine = sliderGrid(props)!
    const theirs = sliderRange(props)
    expect(mine.anchor).toBe(theirs.anchor)
    expect(mine.step).toBe(theirs.step)
    const highest = Math.min(mine.highest ?? 0, 400)
    expect(mine.highest).toBe(
      Math.floor((theirs.max! - theirs.anchor) / theirs.step + 1e-9) || mine.highest,
    )
    for (let k = 0; k <= highest; k++) {
      expect(textAtIndex(mine, k)).toBe(uiFormat(valueAtIndex(theirs, k)))
    }
    for (const value of [-9, -0.5, 0, 0.04, 0.05, 0.3, 0.34, 0.36, 1, 7.5, 99]) {
      expect(indexOfValue(mine, value)).toBe(uiIndex(theirs, value))
    }
  })

  it.each([
    [{ value: 3, min: 0, max: 10 }],
    [{ value: 0.1, step: 0.1 }],
    [{ value: 5, max: 8 }],
    [{ value: 2.5, min: 1, step: 0.5 }],
  ])('stepper %j', props => {
    const mine = stepperGrid(props)!
    const theirs = stepperRange(props)
    expect(mine.anchor).toBe(theirs.anchor)
    for (const k of [-3, -1, 0, 1, 2, 5]) {
      expect(textAtIndex(mine, k)).toBe(uiFormat(valueAtIndex(theirs, k)))
    }
  })

  it('writes numbers the same way', () => {
    for (const value of [0, -0, 5, 0.1 + 0.2, 100, -2.5, 1e-12, 1234.5678]) {
      expect(formatNumber(value)).toBe(uiFormat(value))
    }
    expect(textAtIndex(sliderGrid({ step: 0.1 })!, 3)).toBe('0.3')
  })

  it('refuses a range that cannot be used', () => {
    expect(sliderGrid({ min: 1, max: 1 })).toBeUndefined()
    expect(sliderGrid({ step: 0 })).toBeUndefined()
    expect(stepperGrid({ value: 1, step: -1 })).toBeUndefined()
  })
})

describe('slider', () => {
  const node = {
    type: 'slider',
    value: 0.3,
    step: 0.1,
    label: 'Volume',
    color: 'warning',
    onChange: 'h9',
  }
  const tree = draw([node])
  const slider = byClass(tree, 'wear-slider')[0]

  it('shows the label, the track at the value and a minus and a plus button', () => {
    expect(slider.path).toBe('body.0')
    expect(slider.classes).toContain('wear-color-warning')
    expect(textOf(byClass(slider, 'wear-control-label')[0])).toBe('Volume')
    const track = byClass(slider, 'wear-slider-track')[0]
    expect(track.attrs).toMatchObject({
      role: 'slider',
      tabindex: '0',
      'aria-label': 'Volume',
      'aria-valuemin': '0',
      'aria-valuemax': '1',
      'aria-valuenow': '0.3',
    })
    expect(byClass(track, 'wear-slider-fill')[0].attrs.style).toBe('width:30%')
    const buttons = byClass(slider, 'wear-step-button')
    expect(buttons.map(b => b.attrs['aria-label'])).toEqual(['Decrease Volume', 'Increase Volume'])
  })

  it('sends the neighbouring grid values as decimal text', () => {
    const [down, up] = byClass(slider, 'wear-step-button')
    expect(down.action).toEqual({ handlerId: 'h9', value: '0.2' })
    expect(up.action).toEqual({ handlerId: 'h9', value: '0.4' })
    const track = byClass(slider, 'wear-slider-track')[0]
    expect(track.keys).toEqual({
      ArrowLeft: { handlerId: 'h9', value: '0.2' },
      ArrowRight: { handlerId: 'h9', value: '0.4' },
    })
  })

  it('never sends a value with floating-point drift', () => {
    const sent: string[] = []
    for (let tenths = 0; tenths <= 10; tenths++) {
      const t = draw([{ type: 'slider', value: tenths / 10, step: 0.1, onChange: 'h' }])
      for (const button of byClass(t, 'wear-step-button')) {
        if (button.action?.value) sent.push(button.action.value)
      }
    }
    expect(sent.every(value => /^-?\d+(\.\d)?$/.test(value))).toBe(true)
    expect(sent).toContain('0.3')
  })

  it('disables a button at its end and sends nothing from it', () => {
    const low = byClass(draw([{ ...node, value: 0 }]), 'wear-slider')[0]
    const [down, up] = byClass(low, 'wear-step-button')
    expect(down.action).toBeUndefined()
    expect(down.attrs).toHaveProperty('disabled')
    expect(up.action).toEqual({ handlerId: 'h9', value: '0.1' })
    expect(byClass(low, 'wear-slider-track')[0].keys).toEqual({
      ArrowRight: { handlerId: 'h9', value: '0.1' },
    })
    const high = byClass(draw([{ ...node, value: 1 }]), 'wear-slider')[0]
    const buttons = byClass(high, 'wear-step-button')
    expect(buttons[1].action).toBeUndefined()
    expect(buttons[0].action).toEqual({ handlerId: 'h9', value: '0.9' })
  })

  it('stops at the last grid value when the step does not divide the range', () => {
    const t = draw([{ type: 'slider', value: 0.9, step: 0.3, onChange: 'h' }])
    const [, up] = byClass(t, 'wear-step-button')
    expect(up.action).toBeUndefined()
  })

  it('uses the defaults, and survives a missing value', () => {
    const t = draw([{ type: 'slider', onChange: 'h' }])
    const buttons = byClass(t, 'wear-step-button')
    expect(buttons[1].action).toEqual({ handlerId: 'h', value: '0.1' })
    expect(byClass(t, 'wear-unsupported')).toHaveLength(0)
    expect(byClass(t, 'wear-slider-track')[0].attrs['aria-label']).toBe('Slider')
  })

  it('draws an unusable range as a track that cannot be moved', () => {
    const t = draw([{ type: 'slider', value: 1, min: 1, max: 1, onChange: 'h' }])
    for (const button of byClass(t, 'wear-step-button')) expect(button.action).toBeUndefined()
  })

  it('renders in both skins', () => {
    for (const skin of ['watchos', 'wearos'] as const) {
      expect(byClass(draw([node], skin), 'wear-slider')).toHaveLength(1)
    }
  })
})

describe('stepper', () => {
  const node = {
    type: 'stepper',
    value: 3,
    min: 0,
    max: 5,
    label: 'Sets',
    unit: 'reps',
    onChange: 'h8',
  }

  it('shows minus, the value with its unit and plus', () => {
    const stepper = byClass(draw([node]), 'wear-stepper')[0]
    expect(textOf(byClass(stepper, 'wear-stepper-value')[0])).toBe('3 reps')
    expect(byClass(stepper, 'wear-stepper-value')[0].attrs).toMatchObject({
      role: 'spinbutton',
      tabindex: '0',
      'aria-valuenow': '3',
      'aria-valuetext': '3 reps',
      'aria-valuemin': '0',
      'aria-valuemax': '5',
    })
    expect(byClass(stepper, 'wear-step-button').map(b => b.text)).toEqual(['−', '+'])
  })

  it('sends value minus and plus the step', () => {
    const [down, up] = byClass(draw([node]), 'wear-step-button')
    expect(down.action).toEqual({ handlerId: 'h8', value: '2' })
    expect(up.action).toEqual({ handlerId: 'h8', value: '4' })
    expect(byClass(draw([node]), 'wear-stepper-value')[0].keys).toEqual({
      ArrowLeft: { handlerId: 'h8', value: '2' },
      ArrowRight: { handlerId: 'h8', value: '4' },
    })
  })

  it('disables a button at a bound', () => {
    const [, upAtTop] = byClass(draw([{ ...node, value: 5 }]), 'wear-step-button')
    expect(upAtTop.action).toBeUndefined()
    const [downAtBottom] = byClass(draw([{ ...node, value: 0 }]), 'wear-step-button')
    expect(downAtBottom.action).toBeUndefined()
  })

  it('is open on a side without a bound and steps by the given step without drift', () => {
    const open = draw([{ type: 'stepper', value: 0.2, step: 0.1, onChange: 'h' }])
    const [down, up] = byClass(open, 'wear-step-button')
    expect(down.action).toEqual({ handlerId: 'h', value: '0.1' })
    expect(up.action).toEqual({ handlerId: 'h', value: '0.3' })
    const [neg] = byClass(
      draw([{ type: 'stepper', value: -1000000, onChange: 'h' }]),
      'wear-step-button',
    )
    expect(neg.action).toEqual({ handlerId: 'h', value: '-1000001' })
    const capped = draw([{ type: 'stepper', value: 5, max: 5, onChange: 'h' }])
    expect(byClass(capped, 'wear-step-button')[1].action).toBeUndefined()
    expect(byClass(capped, 'wear-step-button')[0].action).toEqual({ handlerId: 'h', value: '4' })
  })
})

describe('chip', () => {
  const chips = [
    { type: 'chip', label: 'Run', selected: true, icon: 'heart', onTap: 'h1' },
    { type: 'chip', label: 'Swim', onTap: 'h2' },
    { type: 'text', value: 'between' },
    { type: 'chip', label: 'Row', onTap: 'h3' },
  ]
  const tree = draw(chips)

  it('is a pill button that sends its handler id and reports its selected state', () => {
    const [run, swim, row] = byClass(tree, 'wear-chip')
    expect(run.tag).toBe('button')
    expect(run.action).toEqual({ handlerId: 'h1' })
    expect(run.classes).toContain('wear-chip-selected')
    expect(run.attrs['aria-pressed']).toBe('true')
    expect(run.children[0].classes).toContain('wear-icon-inline')
    expect(textOf(run)).toContain('Run')
    expect(swim.classes).toContain('wear-chip-plain')
    expect(swim.attrs['aria-pressed']).toBe('false')
    expect(swim.action).toEqual({ handlerId: 'h2' })
    expect(row.path).toBe('body.3')
  })

  it('puts consecutive chips in one row and a run of one after other nodes in its own row', () => {
    const rows = byClass(tree, 'wear-chip-row')
    expect(rows.map(r => r.children.length)).toEqual([2, 1])
    expect(rows[0].children.map(c => c.path)).toEqual(['body.0', 'body.1'])
    expect(rows[0].path).toBe('')
  })

  it('groups inside a card too, and escapes the label', () => {
    const t = draw([
      {
        type: 'card',
        body: [
          { type: 'chip', label: '<b>', onTap: 'h' },
          { type: 'chip', label: 'B', onTap: 'h' },
        ],
      },
    ])
    expect(byClass(t, 'wear-chip-row')[0].children).toHaveLength(2)
    expect(toHtml(t)).toContain('&lt;b&gt;')
  })

  it('draws an unknown icon name as a chip without a glyph', () => {
    const t = draw([{ type: 'chip', label: 'X', icon: 'nope', onTap: 'h' }])
    expect(byClass(t, 'wear-icon')).toHaveLength(0)
  })

  it('has skin rules for the rows and the controls', () => {
    const css = PREVIEW_CSS
    expect(css).toContain('.wear-skin-watchos .wear-chip-row { overflow-x: auto')
    expect(css).toContain('.wear-skin-wearos .wear-chip-row { flex-wrap: wrap')
  })
})
