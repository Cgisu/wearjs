import * as fs from 'fs'
import * as path from 'path'
import {
  button,
  card,
  divider,
  icon,
  image,
  list,
  metric,
  progressRing,
  screen,
  sectionHeader,
  spacer,
  text,
  toggle,
} from './builders'
import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import { SCHEMA_VERSION } from './schema/nodes'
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

    const payload = JSON.parse(JSON.stringify(renderPayload(tree, false)))
    expect(payload).toEqual(goldenFixture)
    expect(payload.version).toBe(SCHEMA_VERSION)
  })
})

describe('renderPayload depth', () => {
  it('omits depth unless one is passed', () => {
    const tree = serializeScreen(screen({ title: 'T', body: [] }), new HandlerRegistry())
    expect('depth' in renderPayload(tree, false)).toBe(false)
    expect('depth' in renderPayload(tree, false, 3)).toBe(false)
    expect(renderPayload(tree, true, 3, 2).depth).toBe(2)
    expect(renderPayload(tree, false, undefined, 0).depth).toBe(0)
  })
})

describe('theme', () => {
  afterEach(() => resetTheme())

  it('omits theme by default and includes it once defined', () => {
    const tree = serializeScreen(screen({ title: 'T', body: [] }), new HandlerRegistry())
    expect(renderPayload(tree, false).theme).toBeUndefined()

    defineTheme({ accent: '#4df08c', critical: '#f0645a' })
    expect(renderPayload(tree, false).theme).toEqual({ accent: '#4df08c', critical: '#f0645a' })
  })
})
