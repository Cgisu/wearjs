import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import { WScreen, WMetric, WList, defineGlance } from './components'

describe('W* components', () => {
  it('are the node builders under branded names', () => {
    expect(WMetric({ label: 'HR', value: 72, unit: 'bpm' })).toEqual({
      type: 'metric',
      label: 'HR',
      value: '72',
      unit: 'bpm',
    })
    expect(WScreen({ title: 'Home', body: [] })).toMatchObject({ type: 'screen', title: 'Home' })
  })
})

describe('defineGlance', () => {
  it('makes a reusable component: props in, node out, composed by nesting', () => {
    const WorkoutStat = defineGlance({
      render: ({ title, value }: { title: string; value: number }) =>
        WMetric({ label: title, value, unit: 'bpm', color: 'accent' }),
    })

    // Reused with different props, nested inside a screen.
    const registry = new HandlerRegistry()
    const tree = serializeScreen(
      WScreen({
        title: 'Vitals',
        body: [WorkoutStat({ title: 'Heart rate', value: 72 }), WorkoutStat({ title: 'Resting', value: 58 })],
      }),
      registry,
    )
    const payload = renderPayload(tree, false)
    expect(payload.screen.body).toEqual([
      { type: 'metric', label: 'Heart rate', value: '72', unit: 'bpm', color: 'accent' },
      { type: 'metric', label: 'Resting', value: '58', unit: 'bpm', color: 'accent' },
    ])
  })

  it('preserves event handlers through composition', () => {
    const onSelect = jest.fn()
    const WorkoutList = defineGlance({
      render: ({ items }: { items: { id: string; label: string }[] }) => WList({ items, onSelect }),
    })
    const registry = new HandlerRegistry()
    const tree = serializeScreen(
      WScreen({ body: [WorkoutList({ items: [{ id: 'run', label: 'Run' }] })] }),
      registry,
    )
    const listNode = tree.body[0] as { onSelect?: string }
    expect(listNode.onSelect).toBe('h1')
    registry.dispatch('h1', 'run')
    expect(onSelect).toHaveBeenCalledWith('run')
  })
})
