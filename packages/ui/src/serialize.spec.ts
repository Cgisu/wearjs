import * as fs from 'fs'
import * as path from 'path'
import { setErrorReporter } from '@wearjs/core'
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
import type { AuthoredBodyNode } from './builders'
import type { BodyNode, ScreenNode } from './schema/nodes'
import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import { SCHEMA_VERSION } from './schema/nodes'
import { NODE_SPECS } from './schema/specs'
import { defineTheme, resetTheme } from './theme'

const goldenFixture = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures/workouts-home.json'), 'utf8'),
)

describe('builders', () => {
  it('stringifies metric values and clamps progress', () => {
    expect(metric({ label: 'HR', value: 72 }).value).toBe('72')
    expect(progressRing({ value: 1.4 }).value).toBe(1)
    expect(progressRing({ value: -0.2 }).value).toBe(0)
  })

  it('builds text with role and color', () => {
    expect(text('Hello', { role: 'title', color: 'muted' })).toEqual({
      type: 'text',
      value: 'Hello',
      role: 'title',
      color: 'muted',
    })
  })

  it('builds an icon node with optional color and size', () => {
    expect(icon({ name: 'heart' })).toEqual({ type: 'icon', name: 'heart' })
    expect(icon({ name: 'bell', color: 'warning', size: 'large' })).toEqual({
      type: 'icon',
      name: 'bell',
      color: 'warning',
      size: 'large',
    })
  })

  it('builds an image node with optional alt, height, fit and radius', () => {
    expect(image({ src: 'assets/a.png' })).toEqual({ type: 'image', src: 'assets/a.png' })
    expect(image({ src: 'assets/a.jpg', alt: 'Map', height: 90, fit: 'cover', radius: 8 })).toEqual(
      {
        type: 'image',
        src: 'assets/a.jpg',
        alt: 'Map',
        height: 90,
        fit: 'cover',
        radius: 8,
      },
    )
  })

  it('serializes an image inside a card without registering a handler', () => {
    const registry = new HandlerRegistry()
    const tree = serializeScreen(
      screen({ body: [card({ body: [image({ src: 'assets/a.png', height: 40 })] })] }),
      registry,
    )
    expect(tree.body[0]).toEqual({
      type: 'card',
      body: [{ type: 'image', src: 'assets/a.png', height: 40 }],
    })
    expect(registry.size()).toBe(0)
  })

  it('passes the icon prop of buttons and list items through', () => {
    const onTap = (): void => undefined
    expect(button({ label: 'Go', onTap, icon: 'play' })).toMatchObject({ icon: 'play' })
    expect(button({ label: 'Go', onTap })).not.toHaveProperty('icon')
    expect(list({ items: [{ id: 'a', label: 'A', icon: 'home' }] }).items[0].icon).toBe('home')
  })

  it('builds structural nodes', () => {
    expect(sectionHeader('Workouts')).toEqual({ type: 'sectionHeader', label: 'Workouts' })
    expect(divider()).toEqual({ type: 'divider' })
  })
})

describe('serializeScreen', () => {
  it('serializes icons, icon buttons and icon rows as plain data', () => {
    const registry = new HandlerRegistry()
    const onTap = jest.fn()
    const tree = serializeScreen(
      screen({
        body: [
          icon({ name: 'heart', size: 'small' }),
          button({ label: 'Go', onTap, icon: 'play' }),
          list({ items: [{ id: 'a', label: 'A', icon: 'home' }] }),
        ],
      }),
      registry,
    )
    expect(JSON.parse(JSON.stringify(tree.body))).toEqual([
      { type: 'icon', name: 'heart', size: 'small' },
      { type: 'button', label: 'Go', onTap: 'h1', icon: 'play' },
      { type: 'list', items: [{ id: 'a', label: 'A', icon: 'home' }] },
    ])
    // Only the button registers a handler; the icon node has none.
    expect(registry.size()).toBe(1)
  })

  it('swaps interaction functions for registry ids', () => {
    const registry = new HandlerRegistry()
    const onSelect = jest.fn()
    const onTap = jest.fn()

    const tree = serializeScreen(
      screen({
        body: [
          list({ items: [{ id: 'a', label: 'A' }], onSelect }),
          button({ label: 'Go', onTap }),
        ],
      }),
      registry,
    )

    const [listNode, buttonNode] = tree.body as [{ onSelect?: string }, { onTap: string }]
    expect(listNode.onSelect).toBe('h1')
    expect(buttonNode.onTap).toBe('h2')
    expect(registry.size()).toBe(2)

    registry.dispatch('h1', 'a')
    expect(onSelect).toHaveBeenCalledWith('a')
    registry.dispatch('h2')
    expect(onTap).toHaveBeenCalled()
    expect(registry.dispatch('missing')).toBe(false)
  })

  it('registers toggle onChange and converts the string value to a boolean', () => {
    const registry = new HandlerRegistry()
    const onChange = jest.fn()
    const tree = serializeScreen(
      screen({ body: [toggle({ label: 'Alerts', value: false, onChange })] }),
      registry,
    )
    const toggleNode = tree.body[0] as { type: string; value: boolean; onChange: string }
    expect(toggleNode).toMatchObject({ type: 'toggle', value: false, onChange: 'h1' })

    registry.dispatch('h1', 'true')
    expect(onChange).toHaveBeenCalledWith(true)
    registry.dispatch('h1', 'false')
    expect(onChange).toHaveBeenLastCalledWith(false)
  })

  it('allows one primary action per screen, also inside a card', () => {
    const registry = new HandlerRegistry()
    const go = button({ label: 'Go', onTap: () => undefined, primaryAction: true })
    const tree = serializeScreen(screen({ body: [card({ body: [go] })] }), registry)
    expect((tree.body[0] as { body: { primaryAction?: boolean }[] }).body[0].primaryAction).toBe(
      true,
    )
    expect(() =>
      serializeScreen(screen({ title: 'Run', body: [go, card({ body: [go] })] }), registry),
    ).toThrow('screen "Run" has 2 buttons with primaryAction; a screen has at most one')
    expect(() => serializeScreen(screen({ body: [go, go] }), registry)).toThrow(
      'a screen has 2 buttons with primaryAction; a screen has at most one',
    )
  })

  it('leaves the authored nodes as they were, so one node can be placed in several trees', () => {
    const freeze = <T>(value: T): T => {
      if (typeof value === 'object' && value !== null) {
        Object.values(value).forEach(freeze)
        Object.freeze(value)
      }
      return value
    }
    const onTap = jest.fn()
    const shared = freeze(button({ key: 'stop', label: 'Stop', onTap }))
    const group = freeze(
      card({
        key: 'laps',
        body: [text('Laps'), list({ items: [{ id: 'a', title: 'Lap 1', onTap }] })],
      }),
    )
    // A key that is present without a value is left out of the payload.
    const unkeyed = freeze({ ...text('Total'), key: undefined })
    const before = JSON.stringify([shared, group, unkeyed])

    const first = new HandlerRegistry()
    const second = new HandlerRegistry()
    const a = serializeScreen(screen({ title: 'A', body: [shared, group, unkeyed] }), first)
    const b = serializeScreen(screen({ title: 'B', body: [unkeyed, group, shared] }), second)

    expect(JSON.stringify([shared, group, unkeyed])).toBe(before)
    expect(b.body).toEqual([a.body[2], a.body[1], a.body[0]])
    expect('key' in a.body[2]).toBe(false)
    first.dispatch((a.body[0] as { onTap: string }).onTap)
    second.dispatch((b.body[2] as { onTap: string }).onTap)
    expect(onTap).toHaveBeenCalledTimes(2)
  })

  it('leaves lists without onSelect handler-free', () => {
    const registry = new HandlerRegistry()
    const tree = serializeScreen(
      screen({ body: [list({ items: [{ id: 'a', label: 'A' }] }), spacer()] }),
      registry,
    )
    expect((tree.body[0] as { onSelect?: string }).onSelect).toBeUndefined()
    expect(registry.size()).toBe(0)
  })

  it('matches the golden render payload for the demo screen', () => {
    const registry = new HandlerRegistry()
    const tree = serializeScreen(
      screen({
        title: 'Workouts',
        body: [
          metric({ label: 'Heart rate', value: 72, unit: 'bpm', color: 'accent' }),
          progressRing({ value: 0.65, label: 'Daily goal', color: 'positive' }),
          list({
            items: [
              { id: 'run', label: 'Outdoor Run', detail: '5.2 km' },
              { id: 'swim', label: 'Pool Swim' },
            ],
            onSelect: () => undefined,
          }),
          spacer(),
          button({ label: 'Start workout', role: 'primary', onTap: () => undefined }),
        ],
      }),
      registry,
    )

    const payload = JSON.parse(JSON.stringify(renderPayload(tree, false, 1, 0)))
    expect(payload).toEqual(goldenFixture)
    expect(payload.version).toBe(SCHEMA_VERSION)
  })
})

describe('renderPayload depth', () => {
  it('carries the render id and the depth it is given, also 0', () => {
    const tree = serializeScreen(screen({ title: 'T', body: [] }), new HandlerRegistry())
    const nested = renderPayload(tree, true, 3, 2)
    expect([nested.renderId, nested.depth]).toEqual([3, 2])
    const root = JSON.parse(JSON.stringify(renderPayload(tree, false, 0, 0)))
    expect([root.renderId, root.depth]).toEqual([0, 0])
  })
})

describe('theme', () => {
  afterEach(() => resetTheme())

  it('omits theme by default and includes it once defined', () => {
    const tree = serializeScreen(screen({ title: 'T', body: [] }), new HandlerRegistry())
    expect(renderPayload(tree, false, 1, 0).theme).toBeUndefined()

    defineTheme({ accent: '#4df08c', critical: '#f0645a' })
    expect(renderPayload(tree, false, 1, 0).theme).toEqual({
      accent: '#4df08c',
      critical: '#f0645a',
    })
  })
})

describe('keys', () => {
  const noop = (): void => undefined
  const serialize = (body: AuthoredBodyNode[], registry = new HandlerRegistry()): ScreenNode =>
    serializeScreen(screen({ title: 'Keys', body }), registry)
  const ids = (nodes: BodyNode[]): string[] =>
    nodes.flatMap(node => {
      const own = Object.entries(node)
        .filter(([prop]) => /^on[A-Z]/.test(prop))
        .map(([, id]) => id as string)
      return 'body' in node ? [...own, ...ids(node.body)] : own
    })
  let reported: [unknown, string][]

  beforeEach(() => {
    reported = []
    setErrorReporter((error, context) => reported.push([error, context]))
  })
  afterEach(() => setErrorReporter())

  it('gives a keyed handler node an id from its key that an inserted node does not change', () => {
    const before = serialize([button({ label: 'Go', onTap: noop, key: 'start' })])
    const after = serialize([
      button({ label: 'New', onTap: noop }),
      button({ label: 'Go', onTap: noop, key: 'start' }),
    ])
    expect(ids(before.body)).toEqual(['k:start#onTap'])
    expect(ids(after.body)).toEqual(['h1', 'k:start#onTap'])
    expect(after.body[1]).toEqual(before.body[0])
  })

  it('numbers only the positional handlers', () => {
    const tree = serialize([
      button({ label: 'A', onTap: noop, key: 'a' }),
      button({ label: 'B', onTap: noop }),
      toggle({ label: 'T', value: true, onChange: noop, key: 't' }),
      chip({ label: 'C', onTap: noop }),
    ])
    expect(ids(tree.body)).toEqual(['k:a#onTap', 'h1', 'k:t#onChange', 'h2'])
  })

  it('names every handler prop of a keyed node', () => {
    const tree = serialize([
      list({ items: [{ id: 'a', label: 'A' }], onSelect: noop, key: 'l' }),
      slider({ value: 0.5, onChange: noop, key: 's' }),
      stepper({ value: 1, onChange: noop, key: 'n' }),
      chip({ label: 'C', onTap: noop, key: 'c' }),
    ])
    expect(ids(tree.body)).toEqual(['k:l#onSelect', 'k:s#onChange', 'k:n#onChange', 'k:c#onTap'])
  })

  it('prefixes the keys of the enclosing keyed cards', () => {
    const tree = serialize([
      card({
        key: 'settings',
        body: [
          slider({ value: 0.5, onChange: noop, key: 'volume' }),
          card({ key: 'more', body: [button({ label: 'B', onTap: noop, key: 'b' })] }),
        ],
      }),
    ])
    expect(ids(tree.body)).toEqual(['k:settings/volume#onChange', 'k:settings/more/b#onTap'])
  })

  it('keeps positional ids below an unkeyed card, even for keyed nodes', () => {
    const tree = serialize([
      button({ label: 'A', onTap: noop, key: 'a' }),
      card({
        body: [
          button({ label: 'B', onTap: noop, key: 'b' }),
          card({ key: 'inner', body: [button({ label: 'C', onTap: noop, key: 'c' })] }),
        ],
      }),
    ])
    expect(ids(tree.body)).toEqual(['k:a#onTap', 'h1', 'h2'])
    // The keys themselves stay in the payload.
    const outer = tree.body[1] as { body: { key?: string }[] }
    expect(outer.body.map(node => node.key)).toEqual(['b', 'inner'])
  })

  // Every container of the schema takes the path of a card: its key scopes
  // the handler ids below it, and a primary action inside it is counted.
  const containers = Object.entries(NODE_SPECS)
    .filter(([type, spec]) => spec.container && type !== 'screen')
    .map(([type]) => type)

  it.each(containers)('treats a %s as a container', type => {
    const go = button({ label: 'Go', onTap: noop, key: 'go', primaryAction: true })
    const group = { type, key: 'group', body: [go] } as unknown as AuthoredBodyNode
    expect(ids(serialize([group]).body)).toEqual(['k:group/go#onTap'])
    const unkeyed = { type, body: [go] } as unknown as AuthoredBodyNode
    expect(ids(serialize([button({ label: 'A', onTap: noop }), unkeyed]).body)).toEqual([
      'h1',
      'h2',
    ])
    expect(() => serialize([go, group])).toThrow(
      'screen "Keys" has 2 buttons with primaryAction; a screen has at most one',
    )
  })

  it('escapes the separators in keys', () => {
    const tree = serialize([
      card({ key: 'a/b', body: [button({ label: 'B', onTap: noop, key: '50%#1' })] }),
    ])
    expect(ids(tree.body)).toEqual(['k:a%2Fb/50%25%231#onTap'])
  })

  it('drops a duplicate key from the later node, reports it once, and dispatches both', () => {
    const registry = new HandlerRegistry()
    const first = jest.fn()
    const second = jest.fn()
    const tree = serialize(
      [
        button({ label: 'A', onTap: first, key: 'dup' }),
        button({ label: 'B', onTap: second, key: 'dup' }),
        chip({ label: 'C', onTap: noop, key: 'dup' }),
      ],
      registry,
    )
    expect(tree.body.map(node => node.key)).toEqual(['dup', undefined, undefined])
    expect(tree.body.map(node => 'key' in node)).toEqual([true, false, false])
    expect(ids(tree.body)).toEqual(['k:dup#onTap', 'h1', 'h2'])
    expect(reported).toHaveLength(1)
    expect((reported[0][0] as Error).message).toBe('duplicate key "dup" in screen "Keys"')
    expect(reported[0][1]).toBe('render')
    expect(registry.dispatch('k:dup#onTap')).toBe(true)
    expect(registry.dispatch('h1')).toBe(true)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('allows the same key in different bodies', () => {
    const tree = serialize([
      button({ label: 'A', onTap: noop, key: 'x' }),
      card({ key: 'c', body: [button({ label: 'B', onTap: noop, key: 'x' })] }),
    ])
    expect(ids(tree.body)).toEqual(['k:x#onTap', 'k:c/x#onTap'])
    expect(reported).toEqual([])
  })

  it('drops an empty, overlong or non-string key and reports the first', () => {
    // Without a title, the report names "a screen".
    const tree = serializeScreen(
      screen({
        body: [
          button({ label: 'A', onTap: noop, key: '' }),
          button({ label: 'B', onTap: noop, key: 'x'.repeat(65) }),
          { type: 'text', value: 'T', key: 7 } as unknown as AuthoredBodyNode,
          button({ label: 'C', onTap: noop, key: 'x'.repeat(64) }),
        ],
      }),
      new HandlerRegistry(),
    )
    expect(tree.body.map(node => 'key' in node)).toEqual([false, false, false, true])
    expect(ids(tree.body)).toEqual(['h1', 'h2', `k:${'x'.repeat(64)}#onTap`])
    expect(reported.map(([error]) => (error as Error).message)).toEqual([
      'key "" in a screen is not a string of 1 to 64 characters',
    ])
  })

  it('does not change the authored nodes', () => {
    const node = button({ label: 'A', onTap: noop, key: 'a' })
    const twin = button({ label: 'B', onTap: noop, key: 'a' })
    serialize([node, twin])
    expect(twin.key).toBe('a')
    expect(typeof twin.onTap).toBe('function')
  })

  it('serializes an unchanged keyed tree to equal JSON in two renders', () => {
    const body = (): AuthoredBodyNode[] => [
      text('Hi', { key: 'hi' }),
      card({ key: 'c', body: [toggle({ label: 'T', value: false, onChange: noop, key: 't' })] }),
      button({ label: 'Go', onTap: noop, key: 'go' }),
    ]
    const one = JSON.stringify(renderPayload(serialize(body()), false, 1, 0))
    const two = JSON.stringify(renderPayload(serialize(body()), false, 1, 0))
    expect(two).toBe(one)
  })

  it('leaves a payload without keys as it was', () => {
    const tree = serialize([
      button({ label: 'A', onTap: noop }),
      card({ body: [toggle({ label: 'T', value: false, onChange: noop })] }),
    ])
    expect(ids(tree.body)).toEqual(['h1', 'h2'])
    expect(JSON.stringify(tree)).not.toContain('"key"')
    expect(reported).toEqual([])
  })
})

describe('containment', () => {
  const noop = (): void => undefined
  let reported: [unknown, string][]

  beforeEach(() => {
    reported = []
    setErrorReporter((error, context) => reported.push([error, context]))
  })
  afterEach(() => setErrorReporter())

  const messages = (): string[] => reported.map(([error]) => (error as Error).message)

  it('sends a stack that holds a node it cannot hold, and reports the first one of the screen', () => {
    const refused = card({ body: [button({ label: 'A', onTap: noop })] })
    const tree = serializeScreen(
      screen({
        title: 'Group',
        body: [
          stack({ body: [text('T'), refused, list({ items: [] })] }),
          stack({ body: [stack({ body: [] })] }),
        ],
      }),
      new HandlerRegistry(),
    )
    expect(messages()).toEqual(['in screen "Group", a stack cannot hold "card"'])
    expect(reported[0][1]).toBe('render')
    // The refused card is in the payload, with its handler registered.
    expect((tree.body[0] as { body: BodyNode[] }).body[1]).toEqual({
      type: 'card',
      body: [{ type: 'button', label: 'A', onTap: 'h1' }],
    })
  })

  it('reports nothing for a stack of nodes it holds, or for a card that holds a stack', () => {
    serializeScreen(
      screen({
        body: [
          stack({
            gap: 'none',
            align: 'start',
            body: [
              text('T'),
              chip({ label: 'C', onTap: noop }),
              button({ label: 'B', onTap: noop }),
            ],
          }),
          card({ body: [stack({ body: [text('In a card')] })] }),
        ],
      }),
      new HandlerRegistry(),
    )
    expect(reported).toEqual([])
  })

  it('reports a node a row cannot hold, and draws the rest', () => {
    const toggled = serializeScreen(
      screen({
        title: 'Run',
        body: [
          row({
            body: [
              metric({ label: 'Pace', value: '5:26' }),
              toggle({ label: 'T', value: true, onChange: noop }),
            ],
          }),
        ],
      }),
      new HandlerRegistry(),
    )
    expect(messages()).toEqual(['in screen "Run", a row cannot hold "toggle"'])
    expect((toggled.body[0] as { body: BodyNode[] }).body[1]).toMatchObject({
      type: 'toggle',
      onChange: 'h1',
    })
  })

  it.each([
    [
      'four nodes',
      [text('a'), spacer(), text('b'), text('c'), text('d')],
      'a row holds at most 3 nodes besides spacers, got 4',
    ],
    [
      'three buttons when one shows its label',
      [
        button({ label: 'A', icon: 'play', iconOnly: true, onTap: noop }),
        button({ label: 'B', icon: 'pause', onTap: noop }),
        button({ label: 'C', icon: 'stop', iconOnly: true, onTap: noop }),
      ],
      'a row holds at most 2 buttons when one shows its label, got 3',
    ],
    [
      'an image without a height',
      [image({ src: 'assets/a.png' })],
      'required for an image in a row',
    ],
    [
      'a stack of a button',
      [stack({ body: [text('a'), button({ label: 'B', onTap: noop })] })],
      'a stack inside a row cannot hold "button"',
    ],
    [
      'a picker',
      [picker({ label: 'Minutes', min: 0, max: 59, value: 0, onChange: noop })],
      'a row cannot hold "picker"',
    ],
  ])('reports a row of %s', (_name, body, message) => {
    serializeScreen(screen({ title: 'Row', body: [row({ body })] }), new HandlerRegistry())
    expect(messages()).toEqual([`in screen "Row", ${message}`])
  })

  it('reports nothing for rows of the nodes they hold', () => {
    serializeScreen(
      screen({
        body: [
          row({
            body: [
              button({ label: 'A', icon: 'play', iconOnly: true, onTap: noop }),
              button({ label: 'B', icon: 'pause', iconOnly: true, onTap: noop }),
              button({ label: 'C', icon: 'stop', iconOnly: true, onTap: noop }),
            ],
          }),
          row({
            arrange: 'start',
            body: [
              progressRing({ value: 0.5 }),
              stack({ body: [text('Move'), metric({ label: 'kcal', value: 420 })] }),
              image({ src: 'assets/a.png', height: 32 }),
            ],
          }),
          stack({ body: [row({ body: [text('In a stack')] })] }),
          card({ body: [row({ body: [icon({ name: 'timer' }), text('In a card'), spacer()] })] }),
        ],
      }),
      new HandlerRegistry(),
    )
    expect(reported).toEqual([])
  })

  it('gives the handlers in a keyed row ids from its key path', () => {
    const tree = serializeScreen(
      screen({
        body: [
          row({
            key: 'controls',
            body: [
              button({ key: 'pause', label: 'Pause', icon: 'pause', iconOnly: true, onTap: noop }),
              button({ key: 'end', label: 'End', icon: 'stop', iconOnly: true, onTap: noop }),
            ],
          }),
        ],
      }),
      new HandlerRegistry(),
    )
    expect((tree.body[0] as { body: { onTap: string }[] }).body.map(b => b.onTap)).toEqual([
      'k:controls/pause#onTap',
      'k:controls/end#onTap',
    ])
  })

  it('names an untitled screen in the report', () => {
    serializeScreen(
      screen({ body: [stack({ body: [list({ items: [] })] })] }),
      new HandlerRegistry(),
    )
    expect(messages()).toEqual(['in a screen, a stack cannot hold "list"'])
  })
})

describe('motion hint', () => {
  const noop = (): void => undefined
  let reported: [unknown, string][]

  beforeEach(() => {
    reported = []
    setErrorReporter((error, context) => reported.push([error, context]))
  })
  afterEach(() => setErrorReporter())

  const messages = (): string[] => reported.map(([error]) => (error as Error).message)

  it('sends the hint of a keyed text or metric below keyed containers, and reports nothing', () => {
    const tree = serializeScreen(
      screen({
        body: [
          text('Running', { key: 'status', animate: 'value' }),
          card({
            key: 'stats',
            body: [
              row({
                key: 'figures',
                body: [metric({ key: 'laps', label: 'Laps', value: 3, animate: 'value' })],
              }),
            ],
          }),
        ],
      }),
      new HandlerRegistry(),
    )
    expect(reported).toEqual([])
    expect(tree.body[0]).toEqual({
      type: 'text',
      value: 'Running',
      key: 'status',
      animate: 'value',
    })
    const figures = (tree.body[1] as { body: { body: BodyNode[] }[] }).body[0].body
    expect(figures[0]).toMatchObject({ key: 'laps', animate: 'value' })
  })

  it('reports the first hint below a container without a key, once per screen, and sends the node', () => {
    const tree = serializeScreen(
      screen({
        title: 'Run',
        body: [
          card({
            body: [
              metric({ key: 'laps', label: 'Laps', value: 3, animate: 'value' }),
              text('Again', { key: 'again', animate: 'value' }),
            ],
          }),
        ],
      }),
      new HandlerRegistry(),
    )
    expect(messages()).toEqual([
      'in screen "Run", a metric with animate needs a key, and a key on every container above it; it is drawn without motion',
    ])
    expect(reported[0][1]).toBe('render')
    expect((tree.body[0] as { body: BodyNode[] }).body[0]).toMatchObject({ animate: 'value' })
  })

  it('reports a hint whose key is taken by an earlier node', () => {
    serializeScreen(
      screen({
        title: 'Run',
        body: [
          text('First', { key: 'status' }),
          text('Second', { key: 'status', animate: 'value' }),
        ],
      }),
      new HandlerRegistry(),
    )
    expect(messages()).toContain(
      'in screen "Run", a text with animate needs a key, and a key on every container above it; it is drawn without motion',
    )
  })

  it('reports a hint on a node that does not take it', () => {
    serializeScreen(
      screen({
        title: 'Run',
        body: [
          {
            ...button({ label: 'Go', onTap: noop }),
            key: 'go',
            animate: 'value',
          } as AuthoredBodyNode,
        ],
      }),
      new HandlerRegistry(),
    )
    expect(messages()).toEqual([
      'in screen "Run", a button does not take animate; only text and metric do',
    ])
  })
})

describe('picker', () => {
  const sports = [
    { id: 'run', label: 'Run' },
    { id: 'swim', label: 'Swim' },
  ]

  it('passes the id of an option to the handler and drops any other value', () => {
    const registry = new HandlerRegistry()
    const onChange = jest.fn()
    const tree = serializeScreen(
      screen({ body: [picker({ label: 'Sport', options: sports, value: 'run', onChange })] }),
      registry,
    )
    expect(tree.body[0]).toEqual({
      type: 'picker',
      label: 'Sport',
      options: sports,
      value: 'run',
      onChange: 'h1',
    })
    registry.dispatch('h1', 'swim')
    expect(onChange).toHaveBeenCalledWith('swim')
    expect(() => registry.dispatch('h1', 'walk')).toThrow(
      'picker action dropped: "walk" matches no option id',
    )
    expect(() => registry.dispatch('h1')).toThrow(
      'picker action dropped: undefined matches no option id',
    )
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('parses the number of the range form and snaps it to the grid', () => {
    const registry = new HandlerRegistry()
    const onChange = jest.fn()
    serializeScreen(
      screen({
        body: [picker({ label: 'Weight', min: 40, max: 120, step: 0.5, value: 72.5, onChange })],
      }),
      registry,
    )
    registry.dispatch('h1', '72.74')
    expect(onChange).toHaveBeenLastCalledWith(72.5)
    registry.dispatch('h1', '120')
    expect(onChange).toHaveBeenLastCalledWith(120)
    for (const bad of ['121', '39.5', 'five', '1e2', '']) {
      expect(() => registry.dispatch('h1', bad)).toThrow(/^picker action dropped: /)
    }
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('gives a keyed picker a handler id from its key path', () => {
    const registry = new HandlerRegistry()
    const tree = serializeScreen(
      screen({
        body: [
          card({
            key: 'timer',
            body: [
              picker({
                key: 'm',
                label: 'Minutes',
                min: 0,
                max: 59,
                value: 0,
                onChange: jest.fn(),
              }),
            ],
          }),
        ],
      }),
      registry,
    )
    expect((tree.body[0] as { body: { onChange: string }[] }).body[0].onChange).toBe(
      'k:timer/m#onChange',
    )
  })
})

describe('input', () => {
  it('passes the confirmed text to the handler, an empty text too', () => {
    const registry = new HandlerRegistry()
    const onChange = jest.fn()
    const tree = serializeScreen(
      screen({ body: [input({ label: 'Note', placeholder: 'Add a note', value: '', onChange })] }),
      registry,
    )
    expect(tree.body[0]).toEqual({
      type: 'input',
      label: 'Note',
      placeholder: 'Add a note',
      value: '',
      onChange: 'h1',
    })
    registry.dispatch('h1', 'Easy pace')
    expect(onChange).toHaveBeenLastCalledWith('Easy pace')
    registry.dispatch('h1', '')
    expect(onChange).toHaveBeenLastCalledWith('')
    registry.dispatch('h1')
    expect(onChange).toHaveBeenLastCalledWith('')
    expect(onChange).toHaveBeenCalledTimes(3)
  })

  it('gives the handler one line, cut to maxLength, whatever the renderer sent', () => {
    const registry = new HandlerRegistry()
    const onChange = jest.fn()
    serializeScreen(screen({ body: [input({ value: 'a', maxLength: 5, onChange })] }), registry)
    registry.dispatch('h1', 'one\r\ntwo\nthree')
    expect(onChange).toHaveBeenLastCalledWith('one t')
    registry.dispatch('h1', 'abcd\ud83c\udfc3')
    expect(onChange).toHaveBeenLastCalledWith('abcd')
  })

  it('gives a keyed input a handler id from its key path', () => {
    const tree = serializeScreen(
      screen({ body: [input({ key: 'note', value: '', onChange: jest.fn() })] }),
      new HandlerRegistry(),
    )
    expect((tree.body[0] as { onChange: string }).onChange).toBe('k:note#onChange')
  })

  it('turns a value given as a number into text, and an absent one into the empty text', () => {
    const noop = (): void => undefined
    expect(input({ value: 42 as unknown as string, onChange: noop }).value).toBe('42')
    expect(input({ value: undefined as unknown as string, onChange: noop }).value).toBe('')
  })
})

describe('picker group', () => {
  it('gives the pickers of a keyed group handler ids from its key path, each its own', () => {
    const registry = new HandlerRegistry()
    const hours = jest.fn()
    const minutes = jest.fn()
    const tree = serializeScreen(
      screen({
        body: [
          pickerGroup({
            key: 'time',
            label: 'Duration',
            separator: ':',
            body: [
              picker({ key: 'h', label: 'Hours', min: 0, max: 23, value: 1, onChange: hours }),
              picker({ key: 'm', label: 'Minutes', min: 0, max: 59, value: 30, onChange: minutes }),
            ],
          }),
        ],
      }),
      registry,
    )
    const group = tree.body[0] as { body: { onChange: string }[] }
    expect(group.body.map(node => node.onChange)).toEqual([
      'k:time/h#onChange',
      'k:time/m#onChange',
    ])
    registry.dispatch('k:time/m#onChange', '45')
    expect(minutes).toHaveBeenCalledWith(45)
    expect(hours).not.toHaveBeenCalled()
  })

  it('reports a node the group cannot hold, once per screen', () => {
    const reported: string[] = []
    setErrorReporter(error => reported.push((error as Error).message))
    serializeScreen(
      screen({
        title: 'Timer',
        body: [
          pickerGroup({
            label: 'Duration',
            body: [
              text('h') as never,
              picker({ label: 'M', min: 0, max: 9, value: 0, onChange: jest.fn() }),
            ],
          }),
        ],
      }),
      new HandlerRegistry(),
    )
    setErrorReporter()
    expect(reported).toEqual(['in screen "Timer", a picker group cannot hold "text"'])
  })
})

describe('HandlerRegistry stable ids', () => {
  it('uses a stable id once and falls back to the next positional id when it is taken', () => {
    const registry = new HandlerRegistry()
    expect(registry.register(() => undefined, 'k:a#onTap')).toBe('k:a#onTap')
    expect(registry.register(() => undefined, 'k:a#onTap')).toBe('h1')
    expect(registry.register(() => undefined)).toBe('h2')
    expect(registry.size()).toBe(3)
  })
})
