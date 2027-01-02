import { resetBridge, resetPlatform } from '@wearjs/core'
import {
  answer,
  fail,
  installFakeHost,
  removeFakeHosts,
  type HostRequest,
} from '../../../../test-support/fake-host'
import { DevWidgets, MAX_CONTENT_CHARACTERS, defineWidgets } from './index'

// One platform for the file: registerPlugin resolves the singleton once.
let requests: HostRequest[]
let reply: (request: HostRequest) => void
beforeEach(() => {
  resetBridge()
  reply = request => answer(request.callbackId)
  requests = installFakeHost('wearos', request => setTimeout(() => reply(request)))
})
afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})

const sent = (): unknown[] => requests.map(({ plugin, method, args }) => [plugin, method, args])

const widgets = defineWidgets({
  water: {
    name: 'Water',
    template: 'progress',
    values: { cups: 0, goal: 8 },
    show: { value: 'cups', max: 'goal', text: '{cups} of {goal}' },
  },
  steps: {
    name: 'Steps',
    template: 'value',
    values: { steps: '0', day: 'Today' },
    show: { text: '{steps}', unit: 'steps', label: '{day}' },
  },
  tea: {
    name: 'Tea',
    template: 'countdown',
    values: { endsAt: 0 },
    show: { endsAt: 'endsAt', done: 'Ready' },
  },
})

describe('defineWidgets', () => {
  it('names each widget by its key', () => {
    expect(Object.keys(widgets)).toEqual(['water', 'steps', 'tea'])
    expect(widgets.water.id).toBe('water')
    expect(widgets.water.declaration.name).toBe('Water')
    expect(requests).toEqual([])
  })

  it('sends the content, not the values', async () => {
    await widgets.water.publish({ cups: 4, goal: 8 })
    await widgets.steps.publish({ steps: '6,240', day: 'Monday' })
    await widgets.tea.publish({ endsAt: 1798872912000.4 })
    await widgets.water.clear()
    expect(sent()).toEqual([
      [
        'Widgets',
        'publish',
        { id: 'water', content: { text: '4 of 8', label: 'Water', progress: 0.5 } },
      ],
      [
        'Widgets',
        'publish',
        { id: 'steps', content: { text: '6,240', label: 'Monday', unit: 'steps' } },
      ],
      [
        'Widgets',
        'publish',
        { id: 'tea', content: { endsAt: 1798872912000, label: 'Tea', done: 'Ready' } },
      ],
      ['Widgets', 'clear', { id: 'water' }],
    ])
  })

  it('keeps the progress from 0 to 1', async () => {
    for (const [cups, goal] of [
      [9, 8],
      [-1, 8],
      [3, 0],
      [0, 0],
    ]) {
      await widgets.water.publish({ cups, goal })
    }
    expect(
      requests.map(({ args }) => (args as { content: { progress: number } }).content.progress),
    ).toEqual([1, 0, 0, 0])
  })

  it('replaces the names of the pattern once, also when a value looks like one', async () => {
    await widgets.steps.publish({ steps: '{day}', day: '{steps}' })
    expect(requests[0].args).toMatchObject({ content: { text: '{day}', label: '{steps}' } })
  })

  it.each([
    [{ cups: 4 }, 'the value goal of water must be a number'],
    [{ cups: '4', goal: 8 }, 'the value cups of water must be a number'],
    [{ cups: NaN, goal: 8 }, 'the value cups of water must be a number'],
    [undefined, 'the value cups of water must be a number'],
  ])('rejects values that are not those declared: %j', async (values, message) => {
    const published = widgets.water.publish(values as never)
    await expect(published).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
      message: `Widgets.publish: ${message}`,
    })
    expect(requests).toEqual([])
  })

  it('rejects content over the limit', async () => {
    await expect(
      widgets.steps.publish({ steps: 'x'.repeat(MAX_CONTENT_CHARACTERS), day: '' }),
    ).rejects.toThrow(`the limit is ${MAX_CONTENT_CHARACTERS}`)
  })

  it('rejects with the failure of the watch', async () => {
    reply = request =>
      fail(
        request.callbackId,
        'NATIVE_ERROR',
        'Widgets.publish failed: the values could not be stored',
      )
    await expect(widgets.tea.publish({ endsAt: 1 })).rejects.toMatchObject({ code: 'NATIVE_ERROR' })
  })
})

describe('DevWidgets', () => {
  it('keeps what was published until it is cleared', async () => {
    const dev = new DevWidgets()
    const content = { text: '4 of 8', label: 'Water', progress: 0.5 }
    await dev.publish({ id: 'water', content })
    expect(dev.contents).toEqual({ water: content })
    await dev.clear({ id: 'water' })
    expect(dev.contents).toEqual({})
  })

  it('shows the widgets in the page of wear dev, and a click there submits their open request', async () => {
    const scope = globalThis as Record<string, unknown>
    const showWidgets = vi.fn()
    scope.__WEAR_HOST__ = { showWidgets }
    try {
      const dev = new DevWidgets()
      dev.declare({
        water: {
          name: 'Water',
          template: 'progress',
          values: { cups: 0, goal: 8 },
          show: { value: 'cups', max: 'goal', text: '{cups} of {goal}', icon: 'drop' },
          tile: true,
          open: { route: 'day', params: { offset: -1 } },
        },
      })
      const shown = { id: 'water', name: 'Water', tint: '#4DDC8C', icon: 'drop', tile: true }
      const start = { text: '0 of 8', label: 'Water', progress: 0 }
      expect(showWidgets.mock.lastCall?.[0]).toEqual([{ ...shown, content: start }])
      const content = { text: '4 of 8', label: 'Water', progress: 0.5 }
      await dev.publish({ id: 'water', content })
      expect(showWidgets.mock.lastCall?.[0]).toEqual([{ ...shown, content }])
      await dev.clear({ id: 'water' })
      expect(showWidgets.mock.lastCall?.[0]).toEqual([{ ...shown, content: start }])
      showWidgets.mock.lastCall?.[1]('water')
      expect(JSON.parse(String(scope.__WEAR_OPEN__))).toEqual({
        v: 1,
        source: 'surface',
        route: 'day',
        params: { offset: -1 },
        detail: { widget: 'water' },
      })
    } finally {
      delete scope.__WEAR_HOST__
      delete scope.__WEAR_OPEN__
    }
  })
})
