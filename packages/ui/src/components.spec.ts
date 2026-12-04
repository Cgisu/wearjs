import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import {
  WScreen,
  WMetric,
  WList,
  WCard,
  WToggle,
  WButton,
  WIcon,
  WImage,
  defineGlance,
} from './components'
import { icon, image } from './builders'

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

describe('WIcon', () => {
  it('is the icon builder, and its props reach WButton and WList', () => {
    expect(WIcon).toBe(icon)
    expect(WIcon({ name: 'check', color: 'positive', size: 'medium' })).toEqual({
      type: 'icon',
      name: 'check',
      color: 'positive',
      size: 'medium',
    })
    expect(WButton({ label: 'Add', onTap: () => undefined, icon: 'plus' })).toMatchObject({
      type: 'button',
      icon: 'plus',
    })
    expect(WList({ items: [{ id: 'a', label: 'A', icon: 'star' }] }).items[0]).toEqual({
      id: 'a',
      label: 'A',
      icon: 'star',
    })
  })
})

describe('WImage', () => {
  it('is the image builder', () => {
    expect(WImage).toBe(image)
    expect(
      WImage({ src: 'assets/a.png', alt: 'A', height: 64, fit: 'contain', radius: 4 }),
    ).toEqual({
      type: 'image',
      src: 'assets/a.png',
      alt: 'A',
      height: 64,
      fit: 'contain',
      radius: 4,
    })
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
        body: [
          WorkoutStat({ title: 'Heart rate', value: 72 }),
          WorkoutStat({ title: 'Resting', value: 58 }),
        ],
      }),
      registry,
    )
    const payload = renderPayload(tree, false, 1, 0)
    expect(payload.screen.body).toEqual([
      { type: 'metric', label: 'Heart rate', value: '72', unit: 'bpm', color: 'accent' },
      { type: 'metric', label: 'Resting', value: '58', unit: 'bpm', color: 'accent' },
    ])
  })

  it('serializes nested card children recursively, registering their handlers', () => {
    const onChange = jest.fn()
    const registry = new HandlerRegistry()
    const tree = serializeScreen(
      WScreen({
        body: [
          WCard({
            body: [
              WMetric({ label: 'HR', value: 72, unit: 'bpm' }),
              WToggle({ label: 'Alerts', value: true, onChange }),
            ],
          }),
        ],
      }),
      registry,
    )
    const cardNode = tree.body[0] as {
      type: string
      body: Array<{ type: string; onChange?: string }>
    }
    expect(cardNode.type).toBe('card')
    expect(cardNode.body[0]).toMatchObject({ type: 'metric', label: 'HR', value: '72' })
    // The nested toggle's handler was registered during recursion.
    expect(cardNode.body[1]).toMatchObject({ type: 'toggle', onChange: 'h1' })
    registry.dispatch('h1', 'false')
    expect(onChange).toHaveBeenCalledWith(false)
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
