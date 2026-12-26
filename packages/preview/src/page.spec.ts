import {
  BoundedQueue,
  adapterKind,
  chunkEntries,
  cutStack,
  deviceResolveBody,
  isBundleUrl,
  parseStackLocations,
  MAX_STACK_TEXT,
  canInspect,
  currentTarget,
  initialTargets,
  mirrorCommand,
  mirrorOptions,
  renderPayloadOf,
  selectTarget,
  sessionUrl,
  showTargetSelector,
  skinForPlatform,
  targetLabel,
  targetOptions,
  updateTargets,
  createPageLifecycle,
  encodeReloadSnapshot,
  readReloadSnapshot,
  RELOAD_SNAPSHOT_KEY,
  withMirror,
  completePick,
  togglePick,
  DEFAULT_MAX_ENTRIES,
  eventToEntry,
  formatArgs,
  normalizePageOptions,
  pageCommandOf,
  pageCommandRoute,
  parseSessionMessage,
  truncate,
} from './page-model'
import type { DeviceTarget } from './page-model'
import { BACK_HANDLER } from './render'
import { PAGE_CSS, PREVIEW_CSS } from './index'
import type { ActionPayload, RenderPayload } from '@wearjs/ui'

describe('eventToEntry', () => {
  it('describes an action with its outcome', () => {
    expect(
      eventToEntry({ type: 'action', at: 1, handlerId: 'h1', renderId: 3, outcome: 'handled' }),
    ).toEqual({ kind: 'action', text: 'action h1 #3 → handled' })
  })

  it('describes navigation as a stack path', () => {
    const entry = eventToEntry({
      type: 'navigation',
      at: 1,
      reason: 'push',
      stack: [
        { screenId: 'home', params: {} },
        { screenId: 'details', params: {} },
      ],
    })
    expect(entry).toEqual({ kind: 'navigation', text: 'navigation push: home > details' })
  })

  it('describes bridge calls and marks failures as errors', () => {
    expect(
      eventToEntry({ type: 'bridge', at: 1, phase: 'request', plugin: 'Haptics', method: 'tap' }),
    ).toEqual({ kind: 'bridge', text: 'bridge request Haptics.tap' })
    expect(
      eventToEntry({
        type: 'bridge',
        at: 1,
        phase: 'response',
        plugin: 'Storage',
        method: 'get',
        error: 'denied',
      })?.kind,
    ).toBe('error')
  })

  it('maps log levels', () => {
    expect(eventToEntry({ type: 'log', at: 1, level: 'info', message: 'hi' })).toEqual({
      kind: 'log',
      text: 'hi',
    })
    expect(eventToEntry({ type: 'log', at: 1, level: 'warn', message: 'x' })).toEqual({
      kind: 'log',
      text: 'warn: x',
    })
    expect(eventToEntry({ type: 'log', at: 1, level: 'error', message: 'x' })?.kind).toBe('error')
  })

  it('describes errors and renders', () => {
    expect(
      eventToEntry({ type: 'error', at: 1, context: 'action', name: 'TypeError', message: 'bad' }),
    ).toEqual({ kind: 'error', text: 'TypeError in action: bad' })
    expect(
      eventToEntry({ type: 'render', at: 1, renderId: 4, bytes: 512, durationMs: 1.26 }),
    ).toEqual({ kind: 'render', text: 'render #4 512 B 1.3 ms' })
    expect(eventToEntry({ type: 'render', at: 1, renderId: 5 })?.text).toBe('render #5')
  })

  it('skips events it does not show and tolerates junk', () => {
    expect(eventToEntry({ type: 'state', at: 1 })).toBeNull()
    expect(eventToEntry({ type: 'hello', at: 1 })).toBeNull()
    expect(eventToEntry(null)).toBeNull()
    expect(eventToEntry('x')).toBeNull()
  })

  it('truncates long values onto one line', () => {
    const entry = eventToEntry({
      type: 'log',
      at: 1,
      level: 'info',
      message: `a\n${'b'.repeat(900)}`,
    })
    expect(entry?.text.length).toBeLessThanOrEqual(400)
    expect(entry?.text).not.toContain('\n')
    expect(entry?.text.endsWith('…')).toBe(true)
    expect(truncate('short')).toBe('short')
  })
})

describe('formatArgs', () => {
  it('joins strings, errors and values', () => {
    expect(formatArgs(['a', 1, { k: 'v' }, new Error('boom')])).toBe('a 1 {"k":"v"} Error: boom')
  })
  it('survives cycles', () => {
    const a: Record<string, unknown> = {}
    a.self = a
    expect(formatArgs([a])).toBe('[unserializable]')
  })
})

describe('parseSessionMessage', () => {
  it('parses the known messages', () => {
    expect(parseSessionMessage('{"type":"reload","id":"3"}')).toEqual({ type: 'reload', id: '3' })
    expect(parseSessionMessage('{"type":"build-ok"}')).toEqual({ type: 'build-ok', id: undefined })
    expect(parseSessionMessage('{"type":"build-error","text":"nope"}')).toEqual({
      type: 'build-error',
      text: 'nope',
    })
  })
  it('parses a navigate or back command for the app on show', () => {
    expect(
      parseSessionMessage(
        '{"type":"command","command":{"type":"navigate","screenId":"plan","params":{"planId":"easy"}}}',
      ),
    ).toEqual({
      type: 'command',
      command: { type: 'navigate', screenId: 'plan', params: { planId: 'easy' } },
    })
    expect(parseSessionMessage('{"type":"command","command":{"type":"back"}}')).toEqual({
      type: 'command',
      command: { type: 'back' },
    })
    for (const command of [
      '{"type":"setState","partial":{}}',
      '{"type":"navigate"}',
      '{"type":"navigate","screenId":""}',
      '{"type":"navigate","screenId":"a","params":[1]}',
      'null',
    ]) {
      expect(parseSessionMessage(`{"type":"command","command":${command}}`)).toBeNull()
    }
    expect(pageCommandOf({ type: 'navigate', screenId: 'home' })).toEqual({
      type: 'navigate',
      screenId: 'home',
    })
  })
  it('routes a command to the hook for the web preview and to the relay for a device', () => {
    const relay = { eventsUrl: '/e?token=t', commandsUrl: '/c?token=t' }
    const session: DeviceTarget = { id: 's 1', platform: 'watchos', status: 'connected' }
    expect(pageCommandRoute({ kind: 'web' }, relay)).toEqual({ kind: 'hook' })
    expect(pageCommandRoute({ kind: 'device', session }, relay)).toEqual({
      kind: 'relay',
      url: '/c?token=t&session=s%201',
    })
    expect(pageCommandRoute({ kind: 'device', session }, undefined)).toEqual({ kind: 'hook' })
  })
  it('rejects malformed and unknown messages', () => {
    expect(parseSessionMessage('{')).toBeNull()
    expect(parseSessionMessage('[]')).toBeNull()
    expect(parseSessionMessage('{"type":"other"}')).toBeNull()
    expect(parseSessionMessage(undefined)).toBeNull()
  })
})

describe('normalizePageOptions', () => {
  it('defaults to watchOS and its size', () => {
    expect(normalizePageOptions()).toEqual({
      skin: 'watchos',
      size: 'watchos-45',
      sizes: { watchos: 'watchos-45', wearos: 'wearos-large' },
      session: undefined,
      maxEntries: DEFAULT_MAX_ENTRIES,
      panel: 'console',
      embedded: false,
    })
  })
  it('takes embed mode only when it is true', () => {
    expect(normalizePageOptions({ embedded: true }).embedded).toBe(true)
    expect(normalizePageOptions({ embedded: 'yes' as unknown as boolean }).embedded).toBe(false)
  })
  it('keeps a size per skin for compare mode', () => {
    expect(
      normalizePageOptions(
        {},
        { skin: 'watchos', size: 'watchos-41', sizes: { wearos: 'wearos-small' } },
      ).sizes,
    ).toEqual({ watchos: 'watchos-41', wearos: 'wearos-small' })
  })
  it('keeps the asset base for the previews and drops a value that is not text', () => {
    expect(normalizePageOptions({ assetBase: '/__wear/' }).assetBase).toBe('/__wear/')
    expect(normalizePageOptions().assetBase).toBeUndefined()
    expect(normalizePageOptions({ assetBase: 5 as unknown as string }).assetBase).toBeUndefined()
  })
  it('prefers explicit options over stored choices and ignores invalid values', () => {
    const stored = { skin: 'wearos', size: 'wearos-small' }
    expect(normalizePageOptions({}, stored)).toMatchObject({ skin: 'wearos', size: 'wearos-small' })
    expect(normalizePageOptions({ skin: 'watchos' }, stored)).toMatchObject({
      skin: 'watchos',
      size: 'wearos-small',
    })
    expect(normalizePageOptions({}, { skin: 'tizen', size: 'huge' })).toMatchObject({
      skin: 'watchos',
      size: 'watchos-45',
    })
    expect(normalizePageOptions({ maxEntries: 0 }).maxEntries).toBe(DEFAULT_MAX_ENTRIES)
    expect(normalizePageOptions({ maxEntries: 10 }).maxEntries).toBe(10)
  })
})

describe('BoundedQueue', () => {
  it('drops the oldest items and counts them', () => {
    const queue = new BoundedQueue<number>(3)
    for (let i = 1; i <= 5; i++) {
      queue.push(i)
    }
    expect(queue.size).toBe(3)
    expect(queue.dropped).toBe(2)
    expect(queue.drain()).toEqual([3, 4, 5])
    expect(queue.size).toBe(0)
    expect(queue.dropped).toBe(0)
  })
})

describe('PAGE_CSS', () => {
  it('gives the room beside the watch to the inspector or the console', () => {
    expect(PAGE_CSS).toMatch(/\.wear-panel-root \{[^}]*flex: 1 1 0/)
    expect(PAGE_CSS).toMatch(/\.wear-console \{[^}]*flex: 1 1 0/)
    expect(PAGE_CSS).toMatch(/\.wear-stacked \{[^}]*flex-direction: column/)
  })

  it('shares no class with the drawing of the watch, and styles no control of the app', () => {
    const classes = (css: string): Set<string> => new Set(css.match(/\.wear-[a-z-]+/g) ?? [])
    const drawn = classes(PREVIEW_CSS)
    expect(drawn.size).toBeGreaterThan(20)
    expect([...classes(PAGE_CSS)].filter(name => drawn.has(name))).toEqual([])
    // A selector on the page as a whole would reach the buttons on the watch.
    expect(PAGE_CSS).not.toMatch(/\.wear-page(\[[^\]]*\])* (button|select)/)
  })

  it('hides what the page hides, whatever its display', () => {
    expect(PAGE_CSS).toContain('.wear-page [hidden] { display: none !important; }')
  })
})
describe('panel option', () => {
  it('defaults to the console and accepts only none as the other value', () => {
    expect(normalizePageOptions().panel).toBe('console')
    expect(normalizePageOptions({ panel: 'none' }).panel).toBe('none')
    expect(normalizePageOptions({ panel: 'other' as never }).panel).toBe('console')
  })
})

describe('inspect toggle state', () => {
  it('is offered only while a listener exists', () => {
    expect(canInspect(0)).toBe(false)
    expect(canInspect(1)).toBe(true)
  })

  it('arms for one pick and then turns off', () => {
    const armed = togglePick(completePick())
    expect(armed).toEqual({ armed: true })
    expect(togglePick(armed)).toEqual({ armed: false })
    expect(completePick()).toEqual({ armed: false })
  })
})

describe('targets', () => {
  const watch: DeviceTarget = {
    id: 's1',
    platform: 'watchos',
    name: 'Series 9',
    status: 'connected',
  }
  const wear: DeviceTarget = { id: 's2', platform: 'wearos', appId: 'com.example', status: 'idle' }
  const bare: DeviceTarget = { id: 's3', platform: 'wearos', status: 'connected' }

  it('labels a session with its platform, best name and status', () => {
    expect(targetLabel(watch)).toBe('watchos · Series 9 (connected)')
    expect(targetLabel(wear)).toBe('wearos · com.example (idle)')
    expect(targetLabel(bare)).toBe('wearos · s3 (connected)')
  })

  it('offers the targets only while a session exists, the devices by name first', () => {
    const state = initialTargets()
    expect(showTargetSelector(state)).toBe(false)
    expect(targetOptions(state).map(item => item.label)).toEqual(['Copy on this computer'])
    const next = updateTargets(state, [watch, wear]).state
    expect(showTargetSelector(next)).toBe(true)
    expect(targetOptions(next).map(({ value, label }) => [value, label])).toEqual([
      ['s1', 'Series 9'],
      ['s2', 'com.example'],
      ['', 'Copy on this computer'],
    ])
    expect(targetOptions(next)[0].title).toBe('watchos · Series 9 (connected)')
  })

  it('tells devices of the same name apart by platform, then by id', () => {
    const labels = (sessions: DeviceTarget[]): string[] =>
      targetOptions(updateTargets(initialTargets(), sessions).state).map(item => item.label)
    const same = { ...wear, name: 'Series 9' }
    expect(labels([watch, same]).slice(0, 2)).toEqual(['Series 9 · watchos', 'Series 9 · wearos'])
    expect(labels([same, { ...same, id: 's4' }]).slice(0, 2)).toEqual([
      'Series 9 · s2',
      'Series 9 · s4',
    ])
  })

  it('shows a device that connects, unless the user chose otherwise', () => {
    const chosen = (state: ReturnType<typeof initialTargets>): string | null => state.selected
    const idle: DeviceTarget = { ...watch, status: 'idle' }
    const waiting = updateTargets(initialTargets(), [idle]).state
    expect(chosen(waiting)).toBeNull()
    const arrived = updateTargets(waiting, [watch]).state
    expect(chosen(arrived)).toBe('s1')
    // A second device does not take over from the first.
    expect(chosen(updateTargets(arrived, [watch, { ...wear, status: 'connected' }]).state)).toBe(
      's1',
    )
    // The replay of a recording is chosen by the user who starts it.
    expect(chosen(updateTargets(initialTargets(), [{ ...watch, replay: true }]).state)).toBeNull()
    // The app in the page, once chosen, stays when a device connects again.
    const kept = updateTargets(selectTarget(arrived, ''), [idle]).state
    expect(chosen(updateTargets(kept, [watch]).state)).toBeNull()
    expect(chosen(updateTargets(initialTargets(true), [watch]).state)).toBeNull()
    // Choosing a device again ends that.
    expect(selectTarget(kept, 's1').keepWeb).toBe(false)
  })

  it('selects a session, the web preview, and ignores an unknown value', () => {
    let state = updateTargets(initialTargets(true), [watch, wear]).state
    expect(currentTarget(state)).toEqual({ kind: 'web' })
    state = selectTarget(state, 's2')
    expect(currentTarget(state)).toEqual({ kind: 'device', session: wear })
    expect(selectTarget(state, 'nope')).toBe(state)
    expect(currentTarget(selectTarget(state, ''))).toEqual({ kind: 'web' })
  })

  it('returns to the web preview with a notice when the chosen session disappears', () => {
    let state = updateTargets(initialTargets(), [watch, wear]).state
    state = selectTarget(state, 's1')
    const same = updateTargets(state, [{ ...watch, status: 'idle' }, wear])
    expect(same.notice).toBeUndefined()
    expect(currentTarget(same.state)).toEqual({
      kind: 'device',
      session: { ...watch, status: 'idle' },
    })
    const gone = updateTargets(state, [wear])
    expect(gone.state.selected).toBeNull()
    expect(gone.notice).toBe('Series 9 disconnected')
    // Losing a session that is not chosen is silent.
    expect(updateTargets(selectTarget(state, ''), [wear]).notice).toBeUndefined()
  })

  it('picks the inspector adapter from the target', () => {
    expect(adapterKind({ kind: 'web' })).toBe('page-hook')
    expect(adapterKind({ kind: 'device', session: watch })).toBe('relay')
  })

  it('chooses skin and size for a session from its platform', () => {
    expect(skinForPlatform('watchos')).toBe('watchos')
    expect(skinForPlatform('wearos')).toBe('wearos')
    expect(skinForPlatform('dev')).toBeUndefined()
    expect(mirrorOptions('wearos', { skin: 'watchos', size: 'watchos-41' })).toEqual({
      skin: 'wearos',
      size: 'wearos-large',
    })
    expect(mirrorOptions('watchos', { skin: 'watchos', size: 'watchos-41' })).toEqual({
      skin: 'watchos',
      size: 'watchos-41',
    })
    expect(mirrorOptions('unknown', { skin: 'wearos', size: 'wearos-small' })).toEqual({
      skin: 'wearos',
      size: 'wearos-small',
    })
  })

  it('turns a tap in the mirror into a command, and the back affordance into back', () => {
    expect(mirrorCommand({ handlerId: 'h1', renderId: 4 })).toEqual({
      type: 'dispatchAction',
      handlerId: 'h1',
      renderId: 4,
    })
    expect(mirrorCommand({ handlerId: 'h2', value: 'on' })).toEqual({
      type: 'dispatchAction',
      handlerId: 'h2',
      value: 'on',
    })
    expect(mirrorCommand({ handlerId: BACK_HANDLER, renderId: 4 })).toEqual({ type: 'back' })
  })

  it('reads the payload of a render event only', () => {
    expect(renderPayloadOf({ type: 'render', payload: { renderId: 1 } })).toEqual({ renderId: 1 })
    expect(renderPayloadOf({ type: 'render', payload: 'x' })).toBeNull()
    expect(renderPayloadOf({ type: 'log', payload: {} })).toBeNull()
    expect(renderPayloadOf(null)).toBeNull()
  })

  it('draws render events in the mirror, forwards every event and sends taps', () => {
    const drawn: unknown[] = []
    let tap: ((action: { handlerId: string; renderId?: number }) => void) | undefined
    let untapped = false
    const mirror = {
      render: (payload: unknown) => drawn.push(payload),
      onAction: (listener: typeof tap) => {
        tap = listener
        return () => {
          untapped = true
        }
      },
    }
    const sent: unknown[] = []
    let disconnected = false
    let deliver: ((event: unknown) => void) | undefined
    const connect = withMirror(mirror as never, (onEvent: (event: unknown) => void) => {
      deliver = onEvent
      return {
        send: (command: unknown) => sent.push(command),
        disconnect: () => {
          disconnected = true
        },
      }
    })
    const seen: unknown[] = []
    const connection = connect(event => seen.push(event))
    deliver?.({ type: 'render', payload: { renderId: 1 } })
    deliver?.({ type: 'log', message: 'x' })
    deliver?.({ type: 'render', payload: { renderId: 2 } })
    expect(drawn).toEqual([{ renderId: 1 }, { renderId: 2 }])
    expect(seen).toHaveLength(3)
    tap?.({ handlerId: 'h1', renderId: 2 })
    tap?.({ handlerId: BACK_HANDLER })
    connection.send({ type: 'requestSnapshot' } as never)
    expect(sent).toEqual([
      { type: 'dispatchAction', handlerId: 'h1', renderId: 2 },
      { type: 'back' },
      { type: 'requestSnapshot' },
    ])
    connection.disconnect()
    expect(untapped).toBe(true)
    expect(disconnected).toBe(true)
  })

  it('adds the session to a URL with or without a query', () => {
    expect(sessionUrl('/a?token=t', 'x y')).toBe('/a?token=t&session=x%20y')
    expect(sessionUrl('/a', 's1')).toBe('/a?session=s1')
  })

  it('parses a sessions message and drops malformed entries', () => {
    const message = JSON.stringify({
      type: 'sessions',
      sessions: [
        { id: 's1', platform: 'watchos', name: 'W', appId: 'a', status: 'idle', extra: 1 },
        { id: 's2', platform: 'wearos' },
        { id: 3, platform: 'x' },
        null,
        'x',
      ],
    })
    expect(parseSessionMessage(message)).toEqual({
      type: 'sessions',
      sessions: [
        { id: 's1', platform: 'watchos', name: 'W', appId: 'a', status: 'idle' },
        { id: 's2', platform: 'wearos', status: 'connected' },
      ],
    })
    expect(parseSessionMessage('{"type":"sessions"}')).toEqual({ type: 'sessions', sessions: [] })
  })
})

describe('stack positions of the page', () => {
  const url = 'http://127.0.0.1:5180/__wear/app.js'

  it('reads the Chromium and the WebKit and Gecko forms', () => {
    const stack = [
      'TypeError: x',
      `    at onTap (${url}:12:5)`,
      `    at ${url}:30:2`,
      `    at async run (${url}:7:1)`,
      `press@${url}:3:9`,
      `@${url}:4:1`,
      '    at new Promise (<anonymous>)',
      'global code@',
    ].join('\n')
    expect(parseStackLocations(stack)).toEqual([
      { file: url, line: 12, column: 5 },
      { file: url, line: 30, column: 2 },
      { file: url, line: 7, column: 1 },
      { file: url, line: 3, column: 9 },
      { file: url, line: 4, column: 1 },
    ])
    expect(parseStackLocations(undefined)).toEqual([])
    expect(parseStackLocations(stack, 2)).toHaveLength(2)
  })

  it('knows the bundle by its address on the page origin', () => {
    expect(isBundleUrl(url, 'http://127.0.0.1:5180')).toBe(true)
    expect(isBundleUrl(url, 'http://localhost:5180')).toBe(false)
    expect(isBundleUrl(`${url}?x`, 'http://127.0.0.1:5180')).toBe(false)
    expect(isBundleUrl('http://127.0.0.1:5180/other.js', 'http://127.0.0.1:5180')).toBe(false)
  })

  it('carries the stack of an error event, cut to a size a request can hold', () => {
    const entry = eventToEntry({
      type: 'error',
      name: 'TypeError',
      context: 'handler',
      message: 'x',
      stack: `TypeError: x\n    at f (${url}:1:1)`,
    })
    expect(entry).toMatchObject({ kind: 'error', stack: expect.stringContaining(`${url}:1:1`) })
    expect(
      eventToEntry({ type: 'error', name: 'E', context: 'c', message: 'm' }),
    ).not.toHaveProperty('stack')
    expect(eventToEntry({ type: 'log', level: 'error', message: 'm' })).not.toHaveProperty('stack')
    expect(cutStack('x'.repeat(MAX_STACK_TEXT + 50))).toHaveLength(MAX_STACK_TEXT)
  })

  it('splits entries into requests that stay under the size limit', () => {
    const entries = Array.from({ length: 30 }, (_, index) => ({
      kind: 'error',
      text: 'x'.repeat(900),
      index,
    }))
    const chunks = chunkEntries(entries, 10_000)
    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks.flat()).toEqual(entries)
    for (const chunk of chunks) {
      expect(JSON.stringify(chunk).length).toBeLessThan(10_000 + 1000)
    }
    expect(chunkEntries([{ text: 'x'.repeat(50_000) }], 10_000)).toHaveLength(1)
    expect(chunkEntries([], 10)).toEqual([])
  })
})

describe('the request that maps positions of a device script', () => {
  it('names the session, the script when one is known, and the frames with a column only when there is one', () => {
    expect(
      deviceResolveBody('s1', 'abc', [
        { file: 'app.js', line: 12, column: 5 },
        { file: 'app/app.js', line: 7 },
      ]),
    ).toEqual({
      session: 's1',
      script: 'abc',
      frames: [
        { file: 'app.js', line: 12, column: 5 },
        { file: 'app/app.js', line: 7 },
      ],
    })
    const without = deviceResolveBody('s1', undefined, [{ file: 'app.js', line: 1 }])
    expect('script' in without).toBe(false)
    expect(without.frames).toEqual([{ file: 'app.js', line: 1 }])
  })
})

/** A page's visibility, changed by the test. */
const visibility = (state: string) => {
  const listeners = new Set<() => void>()
  return {
    visibilityState: state,
    addEventListener: (_type: 'visibilitychange', fn: () => void) => void listeners.add(fn),
    removeEventListener: (_type: 'visibilitychange', fn: () => void) => void listeners.delete(fn),
    listeners,
    set(next: string) {
      this.visibilityState = next
      for (const fn of Array.from(listeners)) fn()
    },
  }
}

describe('createPageLifecycle', () => {
  it('tells the phase at once, then a hidden page as inactive and a visible one as active, until unsubscribed', () => {
    const source = visibility('visible')
    const lifecycle = createPageLifecycle(source)
    const phases: string[] = []
    const stop = lifecycle.subscribe(phase => phases.push(phase))
    expect(lifecycle.visible).toBe(true)
    source.set('hidden')
    expect(lifecycle.visible).toBe(false)
    source.set('visible')
    expect(phases).toEqual(['active', 'inactive', 'active'])
    stop()
    expect(source.listeners.size).toBe(0)
  })

  it('tells a page loaded hidden as inactive first', () => {
    const phases: string[] = []
    createPageLifecycle(visibility('hidden')).subscribe(phase => phases.push(phase))
    expect(phases).toEqual(['inactive'])
  })

  it('tells every listener inactive when the page leaves, and no change after it', () => {
    const source = visibility('visible')
    const lifecycle = createPageLifecycle(source)
    const first: string[] = []
    const second: string[] = []
    lifecycle.subscribe(phase => first.push(phase))
    lifecycle.subscribe(phase => second.push(phase))
    lifecycle.leave()
    source.set('hidden')
    source.set('visible')
    expect(first).toEqual(['active', 'inactive'])
    expect(second).toEqual(['active', 'inactive'])
  })

  it('dims as a watch does: the display event, then inactive; on again, then active', () => {
    const source = visibility('visible')
    const lifecycle = createPageLifecycle(source)
    const told: string[] = []
    lifecycle.onDisplay(display => told.push('display ' + display.state))
    lifecycle.subscribe(phase => told.push(phase))
    lifecycle.setDimmed(true)
    expect(lifecycle.dimmed).toBe(true)
    expect(lifecycle.visible).toBe(true)
    // Visible again while dimmed: still inactive.
    source.set('hidden')
    source.set('visible')
    lifecycle.setDimmed(true)
    lifecycle.setDimmed(false)
    expect(told).toEqual([
      'active',
      'display dimmed',
      'inactive',
      'inactive',
      'inactive',
      'display on',
      'active',
    ])
  })

  it('keeps a hidden page inactive when the screen comes on, and dims no more after it left', () => {
    const source = visibility('hidden')
    const lifecycle = createPageLifecycle(source)
    const told: string[] = []
    lifecycle.onDisplay(display => told.push('display ' + display.state))
    lifecycle.subscribe(phase => told.push(phase))
    lifecycle.setDimmed(true)
    lifecycle.setDimmed(false)
    lifecycle.leave()
    lifecycle.setDimmed(true)
    expect(told).toEqual(['inactive', 'display dimmed', 'display on', 'inactive'])
  })
})

describe('the snapshot a reload for a new build carries', () => {
  const text = JSON.stringify({ v: 1, state: { details: false }, stack: [], maxAgeSeconds: 60 })

  it('reads back what was stored, with the snapshot parsed', () => {
    const saved = { text, maxAgeSeconds: 60, savedAt: 1_000 }
    const read = readReloadSnapshot(encodeReloadSnapshot(saved), 2_000)
    expect(read).toEqual({ saved, snapshot: JSON.parse(text) })
    expect(RELOAD_SNAPSHOT_KEY).toBe('wear-preview-snapshot')
  })

  it('drops a snapshot older than its window, or saved later than now', () => {
    const entry = encodeReloadSnapshot({ text, maxAgeSeconds: 60, savedAt: 1_000 })
    expect(readReloadSnapshot(entry, 61_000)).toBeDefined()
    expect(readReloadSnapshot(entry, 61_001)).toBeUndefined()
    expect(readReloadSnapshot(entry, 999)).toBeUndefined()
  })

  it('drops an entry that is missing or malformed', () => {
    expect(readReloadSnapshot(null, 0)).toBeUndefined()
    expect(readReloadSnapshot(undefined, 0)).toBeUndefined()
    expect(readReloadSnapshot('{', 0)).toBeUndefined()
    expect(readReloadSnapshot('[]', 0)).toBeUndefined()
    expect(readReloadSnapshot(JSON.stringify({ text: 7, maxAgeSeconds: 60, savedAt: 0 }), 0)).toBe(
      undefined,
    )
    expect(
      readReloadSnapshot(JSON.stringify({ text: '{', maxAgeSeconds: 60, savedAt: 0 }), 0),
    ).toBeUndefined()
  })
})

describe('an app in the page keeps its place across a reload for a new build', () => {
  type Ui = typeof import('@wearjs/ui')
  const holder = globalThis as { __WEAR_RESTORE__?: unknown }
  afterEach(() => {
    delete holder.__WEAR_RESTORE__
  })

  /** The page's host, lifecycle and reload, as `createPreviewPage` wires them, around `defineApp`. */
  const runPage = (
    ui: Ui,
    restore: boolean,
    stored: string | null,
    now: number,
    shown: 'visible' | 'hidden' = 'visible',
  ) => {
    const offered = readReloadSnapshot(stored, now)
    if (offered) holder.__WEAR_RESTORE__ = offered.snapshot
    const source = visibility(shown)
    const lifecycle = createPageLifecycle(source)
    let saved = offered?.saved
    lifecycle.subscribe(phase => {
      if (phase === 'active') saved = undefined
    })
    const rendered: { title?: string; depth?: number }[] = []
    let act: (action: ActionPayload) => void = () => undefined
    const app = ui.defineApp({
      state: { details: true },
      ...(restore ? { restore: true } : {}),
      screens: {
        home: ({ state, set, navigate }) =>
          ui.WScreen({
            title: `Home ${String(state.details)}`,
            body: [
              ui.WButton({ label: 'Hide', onTap: () => set({ details: false }) }),
              ui.WButton({ label: 'Open', onTap: () => navigate('detail', { workout: 'run' }) }),
            ],
          }),
        detail: ({ params, state }) =>
          ui.WScreen({
            title: `Detail ${String(params.workout)} ${String(state.details)}`,
            body: [ui.WText(String(params.workout))],
          }),
      },
    })
    let last: RenderPayload | undefined
    app.start({
      render: payload => {
        last = payload
        rendered.push({ title: payload.screen.title, depth: payload.depth })
      },
      onAction: listener => {
        act = listener
        return () => undefined
      },
      onLifecycle: lifecycle.subscribe,
      saveSnapshot: (text, maxAgeSeconds) => {
        saved = { text, maxAgeSeconds, savedAt: now }
      },
    })
    const tap = (label: string) => {
      const body = (last?.screen.body ?? []) as { label?: string; onTap?: string }[]
      const button = body.find(node => node.label === label)
      act({ handlerId: String(button?.onTap), renderId: last?.renderId })
    }
    const reload = (): string | null => {
      if (lifecycle.visible) {
        saved = undefined
        lifecycle.leave()
      }
      app.stop()
      return saved ? encodeReloadSnapshot(saved) : null
    }
    return { rendered, tap, reload, source }
  }

  it('starts the new script on the screen and with the state the old one had, with restore on', async () => {
    const ui: Ui = await import('@wearjs/ui')
    const first = runPage(ui, true, null, 1_000)
    first.tap('Hide')
    first.tap('Open')
    expect(first.rendered[first.rendered.length - 1]).toEqual({
      title: 'Detail run false',
      depth: 1,
    })
    const stored = first.reload()
    const second = runPage(ui, true, stored, 2_000)
    expect(second.rendered[0]).toEqual({ title: 'Detail run false', depth: 1 })
  })

  it('carries a snapshot the app saved when the page was hidden, and the offered one while the page stays hidden', async () => {
    const ui: Ui = await import('@wearjs/ui')
    const first = runPage(ui, true, null, 1_000)
    first.tap('Open')
    first.source.set('hidden')
    const stored = first.reload()
    expect(stored).not.toBeNull()
    const second = runPage(ui, true, stored, 2_000, 'hidden')
    expect(second.rendered[0]).toEqual({ title: 'Detail run true', depth: 1 })
    const third = runPage(ui, true, second.reload(), 3_000)
    expect(third.rendered[0]).toEqual({ title: 'Detail run true', depth: 1 })
  })

  it('starts at home without restore, and with a snapshot whose screen the new script has not', async () => {
    const ui: Ui = await import('@wearjs/ui')
    const plain = runPage(ui, false, null, 1_000)
    plain.tap('Open')
    expect(plain.reload()).toBeNull()

    const stale = encodeReloadSnapshot({
      text: JSON.stringify({
        v: 1,
        state: { details: false },
        stack: [
          { screenId: 'home', params: {} },
          { screenId: 'gone', params: {} },
        ],
        maxAgeSeconds: 600,
      }),
      maxAgeSeconds: 600,
      savedAt: 1_000,
    })
    const restarted = runPage(ui, true, stale, 2_000)
    expect(restarted.rendered[0]).toEqual({ title: 'Home true', depth: 0 })
  })
})
