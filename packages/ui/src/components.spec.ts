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
  WText,
  WStack,
  WRow,
  WSpacer,
  WPicker,
  WPickerGroup,
  defineGlance,
} from './components'
import { icon, image, picker, pickerGroup, row, stack } from './builders'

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

describe('WStack', () => {
  it('is the stack builder, passing its tokens and its key', () => {
    expect(WStack).toBe(stack)
    expect(WStack({ body: [WText('A')], gap: 'small', align: 'start', key: 'group' })).toEqual({
      type: 'stack',
      body: [{ type: 'text', value: 'A' }],
      gap: 'small',
      align: 'start',
      key: 'group',
    })
    expect(WStack({ body: [] })).toEqual({ type: 'stack', body: [] })
  })
})

describe('WRow', () => {
  it('is the row builder, passing its tokens and its key', () => {
    expect(WRow).toBe(row)
    const tap = (): void => undefined
    expect(
      WRow({
        key: 'controls',
        gap: 'large',
        align: 'top',
        arrange: 'start',
        body: [
          WButton({ label: 'Pause', icon: 'pause', iconOnly: true, onTap: tap }),
          WSpacer(),
          WText('1:30'),
        ],
      }),
    ).toEqual({
      type: 'row',
      key: 'controls',
      gap: 'large',
      align: 'top',
      arrange: 'start',
      body: [
        { type: 'button', label: 'Pause', icon: 'pause', iconOnly: true, onTap: tap },
        { type: 'spacer' },
        { type: 'text', value: '1:30' },
      ],
    })
    expect(WRow({ body: [] })).toEqual({ type: 'row', body: [] })
  })
})

describe('WPicker', () => {
  it('is the picker builder, in each form', () => {
    expect(WPicker).toBe(picker)
    const choose = (): void => undefined
    expect(
      WPicker({
        key: 'sport',
        label: 'Sport',
        options: [{ id: 'run', label: 'Run' }],
        value: 'run',
        onChange: choose,
      }),
    ).toEqual({
      type: 'picker',
      key: 'sport',
      label: 'Sport',
      options: [{ id: 'run', label: 'Run' }],
      value: 'run',
      onChange: choose,
    })
    expect(
      WPicker({
        label: 'Minutes',
        min: 0,
        max: 59,
        minDigits: 2,
        wrap: true,
        value: 5,
        onChange: choose,
      }),
    ).toEqual({
      type: 'picker',
      label: 'Minutes',
      min: 0,
      max: 59,
      minDigits: 2,
      wrap: true,
      value: '5',
      onChange: choose,
    })
  })
})

describe('WPickerGroup', () => {
  it('is the picker group builder, holding pickers', () => {
    expect(WPickerGroup).toBe(pickerGroup)
    const set = (): void => undefined
    const hours = WPicker({ key: 'h', label: 'Hours', min: 0, max: 23, value: 1, onChange: set })
    expect(WPickerGroup({ key: 'time', label: 'Duration', separator: ':', body: [hours] })).toEqual(
      {
        type: 'pickerGroup',
        key: 'time',
        label: 'Duration',
        separator: ':',
        body: [hours],
      },
    )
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

  describe('key', () => {
    const Row = defineGlance({
      render: ({ label, onTap }: { label: string; onTap: () => void }) => WButton({ label, onTap }),
    })

    it('gives the key of the call to the node the render returns', () => {
      const onTap = jest.fn()
      const registry = new HandlerRegistry()
      const tree = serializeScreen(
        WScreen({
          body: [Row({ key: 'b', label: 'B', onTap }), Row({ key: 'a', label: 'A', onTap })],
        }),
        registry,
      )
      expect(tree.body).toEqual([
        { type: 'button', label: 'B', key: 'b', onTap: 'k:b#onTap' },
        { type: 'button', label: 'A', key: 'a', onTap: 'k:a#onTap' },
      ])
      registry.dispatch('k:a#onTap')
      expect(onTap).toHaveBeenCalledTimes(1)
    })

    it('passes the key to render among the props', () => {
      const render = jest.fn(({ label }: { label: string }) => WText(label))
      defineGlance({ render })({ key: 'x', label: 'X' })
      expect(render).toHaveBeenCalledWith({ key: 'x', label: 'X' })
    })

    it('replaces a key the render gave the node: the call names it among its siblings', () => {
      const Fixed = defineGlance({
        render: ({ label }: { label: string }) => WText(label, { key: 'line' }),
      })
      expect(Fixed({ label: 'A' })).toEqual({ type: 'text', value: 'A', key: 'line' })
      const registry = new HandlerRegistry()
      const tree = serializeScreen(
        WScreen({ body: [Fixed({ key: 'a', label: 'A' }), Fixed({ key: 'b', label: 'B' })] }),
        registry,
      )
      expect(tree.body.map(node => node.key)).toEqual(['a', 'b'])
    })

    it('writes a key that is not a string as a string, as the builders do', () => {
      const Line = defineGlance({ render: ({ label }: { label: string }) => WText(label) })
      const call = Line as unknown as (props: { key: unknown; label: string }) => unknown
      expect(call({ key: 7, label: 'A' })).toEqual({ type: 'text', value: 'A', key: '7' })
      expect(call({ key: null, label: 'A' })).toEqual({ type: 'text', value: 'A' })
    })

    it('copies the node, and returns it unchanged without a key', () => {
      const shared = WText('Same')
      const Same = defineGlance({ render: () => shared })
      expect(Same({})).toBe(shared)
      expect(Same({ key: 'a' })).toEqual({ type: 'text', value: 'Same', key: 'a' })
      expect(shared).toEqual({ type: 'text', value: 'Same' })
    })

    it('leaves a screen, an array and a value that is not a node as they are', () => {
      const screen = WScreen({ title: 'S', body: [] })
      const nodes = [WText('a'), WText('b')]
      expect(defineGlance({ render: () => screen })({ key: 'k' })).toBe(screen)
      expect(defineGlance({ render: () => nodes })({ key: 'k' })).toBe(nodes)
      expect(defineGlance({ render: () => 'text' })({ key: 'k' })).toBe('text')
      expect(defineGlance({ render: () => null })({ key: 'k' })).toBeNull()
    })
  })
})
