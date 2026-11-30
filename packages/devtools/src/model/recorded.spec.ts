import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import {
  NativeBridge,
  onDevtoolsCommand,
  resetPlatform,
  setErrorReporter,
  setPlatform,
} from '@wearjs/core'
import type { DevtoolsEvent } from '@wearjs/core/devtools'
import { createStore } from '@wearjs/wearx'
import {
  BACK_ACTION,
  button,
  card,
  defineApp,
  list,
  metric,
  progressRing,
  screen,
  sectionHeader,
  text,
  toggle,
} from '@wearjs/ui'
import type { ActionPayload, RenderPayload, UiHost } from '@wearjs/ui'
import { createSession } from './session'
import { findNode } from './tree'

const FIXTURE = path.join(__dirname, '..', '..', 'fixtures', 'demo-session.json')

interface Hook {
  subscribe(listener: (event: DevtoolsEvent) => void): () => void
}

interface State {
  selected?: string
  haptics: boolean
}

/**
 * Runs a small app through the real runtime with the developer-tools hook on
 * and returns every event it emitted. Time is faked so the output is stable.
 */
function recordSession(): DevtoolsEvent[] {
  const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }
  let clock = 1_760_000_000_000
  const now = jest.spyOn(Date, 'now').mockImplementation(() => (clock += 7))
  const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined)
  g.__WEAR_DEV__ = true
  setPlatform('dev')
  // Any dev-build call attaches the hook.
  const detach = onDevtoolsCommand('requestSnapshot', () => undefined)
  const events: DevtoolsEvent[] = []
  const unsubscribe = (g.__WEAR_DEVTOOLS__ as Hook).subscribe(event => events.push(event))

  const bridge: NativeBridge = new NativeBridge({
    post: message => {
      const request = JSON.parse(message) as { callbackId: string; method: string }
      if (request.method === 'set') {
        bridge.handleResponse(request.callbackId, JSON.stringify({ stored: true }))
      } else if (request.method === 'get') {
        bridge.handleResponse(request.callbackId, undefined, 'storage unavailable')
      }
      // Any other method is never answered.
    },
  })
  const vitals = createStore({ name: 'vitals', state: { hr: 62, zone: 'rest' } })

  const payloads: RenderPayload[] = []
  let act: ((action: ActionPayload) => void) | undefined
  const host: UiHost = {
    render: payload => payloads.push(payload),
    onAction: listener => {
      act = listener
      return () => undefined
    },
  }
  const last = (): RenderPayload => payloads[payloads.length - 1]
  const bodyNode = (index: number): Record<string, string> =>
    last().screen.body[index] as unknown as Record<string, string>

  const app = defineApp<State>({
    state: { haptics: true },
    screens: {
      home: ({ state, set, navigate }) =>
        screen({
          title: 'Home',
          body: [
            sectionHeader('Today'),
            metric({ label: 'Heart rate', value: vitals.select(s => s.hr), unit: 'bpm' }),
            progressRing({ value: 0.65, label: 'Goal', color: 'accent' }),
            list({
              items: [
                { id: 'run', label: 'Outdoor Run', detail: '5.2 km' },
                { id: 'swim', label: 'Pool Swim' },
              ],
              onSelect: id => set({ selected: id }),
            }),
            toggle({
              label: 'Haptics',
              value: state.haptics,
              onChange: value => set({ haptics: value }),
            }),
            button({
              label: 'Sync',
              onTap: () => {
                void bridge.call('Storage', 'set', { key: 'workouts' })
                bridge.call('Storage', 'get', { key: 'missing' }).catch(() => undefined)
                void bridge.call('Phone', 'ping', {})
                bridge.deliverEvent('Health', 'heartRate', { bpm: 71 })
              },
            }),
            button({ label: 'Details', onTap: () => navigate('details') }),
            button({
              label: 'Explode',
              role: 'destructive',
              onTap: () => {
                throw new Error('workout store is offline')
              },
            }),
          ],
        }),
      details: () =>
        screen({
          title: 'Details',
          body: [
            card({
              body: [text({ value: 'Selected workout', role: 'caption', color: 'muted' })],
            }),
          ],
        }),
    },
  })

  try {
    app.start(host)
    const tap = (index: number, value?: string): void =>
      act?.({
        handlerId: bodyNode(index).onTap ?? bodyNode(index).onChange,
        value,
        renderId: last().renderId,
      })

    act?.({ handlerId: bodyNode(3).onSelect, value: 'run', renderId: last().renderId })
    tap(4, 'false')
    // An action from a render the app never made.
    act?.({ handlerId: 'h-old', renderId: 999 })
    tap(5)
    vitals.setState({ hr: 75, zone: 'fat burn' })
    tap(6)
    act?.({ handlerId: BACK_ACTION })
    // One call site, so the two failures carry the same stack.
    for (let i = 0; i < 2; i++) {
      tap(7)
    }
    return events.map(portable)
  } finally {
    unsubscribe()
    detach()
    app.stop()
    now.mockRestore()
    errors.mockRestore()
    delete g.__WEAR_DEV__
    delete g.__WEAR_DEVTOOLS__
    resetPlatform()
    setErrorReporter()
  }
}

/** Keep a recorded stack to the app's own frames and relative to the repository. */
function portable(event: DevtoolsEvent): DevtoolsEvent {
  if (event.type !== 'error' || !event.stack) {
    return event
  }
  const root = `${path.resolve(__dirname, '..', '..', '..', '..')}${path.sep}`
  const stack = event.stack
    .split('\n')
    .filter(line => !line.includes('node_modules'))
    .map(line => line.split(root).join(''))
    .join('\n')
  return { ...event, stack }
}

const shapeOf = (events: readonly DevtoolsEvent[]): string[] =>
  events.map(event => {
    const detail =
      event.type === 'action'
        ? event.outcome
        : event.type === 'navigation'
          ? event.reason
          : event.type === 'bridge'
            ? event.phase
            : event.type === 'state'
              ? event.scope
              : ''
    return detail ? `${event.type}:${detail}` : event.type
  })

describe('a recorded session of a real app', () => {
  const events = recordSession()
  const { snapshot } = (() => {
    const session = createSession()
    session.pushAll(events)
    return session
  })()

  it('matches the committed demo fixture in shape', () => {
    if (process.env.UPDATE_REFERENCE === '1') {
      fs.writeFileSync(FIXTURE, JSON.stringify(events))
      execFileSync(process.execPath, [
        require.resolve('prettier/bin/prettier.cjs'),
        '--write',
        FIXTURE,
      ])
    }
    expect(fs.existsSync(FIXTURE)).toBe(true)
    const committed = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as DevtoolsEvent[]
    expect(shapeOf(committed)).toEqual(shapeOf(events))
  })

  it('covers every event type of the protocol except log', () => {
    expect(new Set(events.map(event => event.type))).toEqual(
      new Set(['hello', 'render', 'action', 'navigation', 'state', 'bridge', 'error']),
    )
  })

  it('connects from the hello event', () => {
    expect(snapshot.connection).toMatchObject({
      status: 'connected',
      hello: { platform: 'dev', protocolVersion: 1, schemaVersion: 1 },
    })
    expect(snapshot.unknownEvents).toBe(0)
    expect(snapshot.eventCount).toBe(events.length)
  })

  it('builds the outline of the latest render with preview paths and labels', () => {
    const tree = snapshot.render?.tree
    expect(snapshot.render?.screenId).toBe('home')
    expect(tree).toMatchObject({ path: 'screen', type: 'screen', label: 'Home' })
    const outline = (node: NonNullable<typeof tree>): string[] => [
      `${node.path} ${node.type} ${node.label}`,
      ...node.children.flatMap(outline),
    ]
    expect(outline(tree as NonNullable<typeof tree>)).toEqual([
      'screen screen Home',
      'body.0 sectionHeader Today',
      'body.1 metric Heart rate: 75 bpm',
      'body.2 progressRing Goal 65%',
      'body.3 list 2 rows',
      'body.3.items.0 listItem Outdoor Run · 5.2 km',
      'body.3.items.1 listItem Pool Swim',
      'body.4 toggle Haptics (off)',
      'body.5 button Sync',
      'body.6 button Details',
      'body.7 button Explode',
    ])
    const row = findNode(tree ?? null, 'body.3.items.1')
    expect(row?.action).toMatchObject({
      verb: 'Select',
      value: 'swim',
      command: { type: 'dispatchAction', value: 'swim', renderId: snapshot.render?.renderId },
    })
    expect(findNode(tree ?? null, 'body.4')?.action?.value).toBe('true')
  })

  it('records each action outcome', () => {
    expect(snapshot.actions.map(action => action.outcome)).toEqual([
      'handled',
      'handled',
      'dropped-stale',
      'handled',
      'handled',
      'back',
      'error',
      'error',
    ])
  })

  it('tracks the navigation stack through a push and back', () => {
    expect(
      snapshot.navigation.history.map(entry => [entry.reason, entry.stack.map(f => f.screenId)]),
    ).toEqual([
      ['push', ['home', 'details']],
      ['back', ['home']],
    ])
    expect(snapshot.navigation.stack.map(frame => frame.screenId)).toEqual(['home'])
  })

  it('tracks app state, a named store and the keys that changed', () => {
    expect(snapshot.state.app?.state).toEqual({ haptics: false, selected: 'run' })
    expect(snapshot.state.app?.changedKeys).toEqual(['haptics'])
    expect(snapshot.state.app?.timeline.map(change => change.changedKeys)).toEqual([
      ['selected'],
      ['haptics'],
    ])
    expect(snapshot.state.stores).toHaveLength(1)
    expect(snapshot.state.stores[0]).toMatchObject({
      name: 'vitals',
      state: { hr: 75, zone: 'fat burn' },
      changedKeys: ['hr', 'zone'],
    })
  })

  it('collapses the repeated handler error in the console', () => {
    expect(snapshot.console.errors).toBe(2)
    expect(snapshot.console.entries).toHaveLength(1)
    expect(snapshot.console.entries[0]).toMatchObject({
      level: 'error',
      text: 'Error: workout store is offline',
      context: 'handler on screen "home"',
      count: 2,
    })
    expect(snapshot.console.entries[0].stack.length).toBeGreaterThan(0)
  })

  it('pairs bridge calls and keeps native events', () => {
    expect(snapshot.bridge.calls.map(call => [call.plugin, call.method, call.pending])).toEqual([
      ['Storage', 'set', false],
      ['Storage', 'get', false],
      ['Phone', 'ping', true],
    ])
    expect(snapshot.bridge.calls[0]).toMatchObject({
      args: { key: 'workouts' },
      result: { stored: true },
    })
    expect(snapshot.bridge.calls[1].error).toBe('storage unavailable')
    expect(snapshot.bridge.pending).toBe(1)
    expect(snapshot.bridge.events).toMatchObject([
      { plugin: 'Health', event: 'heartRate', data: { bpm: 71 } },
    ])
  })

  it('reports render numbers', () => {
    expect(snapshot.performance.renderCount).toBe(snapshot.renders.length)
    expect(snapshot.performance.maxBytes).toBeGreaterThan(0)
    expect(snapshot.performance.averageBytes).toBeLessThanOrEqual(snapshot.performance.maxBytes)
  })
})
