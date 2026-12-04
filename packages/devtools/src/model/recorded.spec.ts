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
  WButton,
  WCard,
  defineApp,
  WList,
  WMetric,
  WProgressRing,
  WScreen,
  WSectionHeader,
  WText,
  WToggle,
} from '@wearjs/ui'
import type { ActionPayload, RenderPayload, UiHost } from '@wearjs/ui'
import { bridgeErrorCount, filterCalls, isSlowPending, slowestCalls } from './bridge'
import { knownScreenIds, navigationLines } from './navigation'
import { performanceWarnings, renderChart } from './performance'
import { createSession } from './session'
import { diffState } from './state'
import { findNode } from './tree'
import type { SessionSnapshot } from './types'

const FIXTURE = path.join(__dirname, '..', '..', 'fixtures', 'demo-session.json')

interface Hook {
  subscribe(listener: (event: DevtoolsEvent) => void): () => void
}

interface State {
  selected?: string
  haptics: boolean
  goal: number
  unlocked: boolean
  profile: { name: string; zones: number[] }
}

/**
 * Runs a small app through the real runtime with the developer-tools hook on
 * and returns every event it emitted. Time is faked so the output is stable.
 * Outside an action the runtime renders in a promise job, so each sample of
 * the heart-rate stream arrives on its own turn, as sensor events do.
 */
async function recordSession(): Promise<DevtoolsEvent[]> {
  const nextTurn = () => new Promise(resolve => setImmediate(resolve))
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

  let slowCallback: string | undefined
  const bridge: NativeBridge = new NativeBridge({
    post: (callbackId, _plugin, method) => {
      const request = { callbackId, method }
      if (request.method === 'set') {
        bridge.handleResponse(request.callbackId, JSON.stringify({ stored: true }))
      } else if (request.method === 'get') {
        bridge.handleResponse(request.callbackId, undefined, 'NATIVE_ERROR', 'storage unavailable')
      } else if (request.method === 'sync') {
        // Answered by the script after the clock has moved on.
        slowCallback = request.callbackId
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
  const body = (): Record<string, string>[] =>
    last().screen.body as unknown as Record<string, string>[]
  const byLabel = (label: string): Record<string, string> =>
    body().find(node => node.label === label) as Record<string, string>

  const app = defineApp<State>({
    state: {
      haptics: true,
      goal: 5000,
      unlocked: false,
      profile: { name: 'Ada', zones: [120, 140, 160] },
    },
    screens: {
      home: ({ state, set, navigate }) =>
        WScreen({
          title: 'Home',
          body: [
            WSectionHeader('Today'),
            WMetric({ label: 'Heart rate', value: vitals.select(s => s.hr), unit: 'bpm' }),
            WProgressRing({ value: state.goal / 10000, label: 'Goal', color: 'accent' }),
            WList({
              items: [
                { id: 'run', label: 'Outdoor Run', detail: '5.2 km' },
                { id: 'swim', label: 'Pool Swim' },
              ],
              onSelect: id => set({ selected: id }),
            }),
            WToggle({
              label: 'Haptics',
              value: state.haptics,
              onChange: value => set({ haptics: value }),
            }),
            WButton({
              label: 'Sync',
              onTap: () => {
                void bridge.call('Storage', 'set', { key: 'workouts' })
                bridge.call('Storage', 'get', { key: 'missing' }).catch(() => undefined)
                void bridge.call('Phone', 'ping', {})
                void bridge.call('Workouts', 'sync', { since: 0 })
                bridge.deliverEvent('Health', 'heartRate', { bpm: 71 })
              },
            }),
            WButton({
              label: 'Details',
              onTap: () => navigate('details', { id: state.selected ?? 'none' }),
            }),
            WButton({ label: 'Settings', onTap: () => navigate('settings') }),
            WButton({ label: 'Vault', onTap: () => navigate('vault') }),
            WButton({ label: 'Log', onTap: () => navigate('log') }),
            WButton({ label: 'Goal +', onTap: () => set({ goal: state.goal + 500 }) }),
            WButton({
              label: 'Rename',
              onTap: () => set({ profile: { ...state.profile, name: 'Grace' } }),
            }),
            WButton({
              label: 'Explode',
              role: 'destructive',
              onTap: () => {
                throw new Error('workout store is offline')
              },
            }),
          ],
        }),
      details: ({ params }) =>
        WScreen({
          title: 'Details',
          body: [
            WCard({
              body: [WText(`Workout ${String(params.id)}`, { role: 'caption', color: 'muted' })],
            }),
          ],
        }),
      settings: {
        // A locked app sends the user to the PIN screen first.
        canEnter: ({ state }) => (state.unlocked ? true : { redirect: 'pin' }),
        render: () => WScreen({ title: 'Settings', body: [WText('Preferences')] }),
      },
      pin: ({ set }) =>
        WScreen({
          title: 'PIN',
          body: [WButton({ label: 'Unlock', onTap: () => set({ unlocked: true }) })],
        }),
      vault: {
        canEnter: () => false,
        render: () => WScreen({ title: 'Vault', body: [] }),
      },
      log: () => {
        // A long list that takes a while to build.
        clock += 30
        return WScreen({
          title: 'Log',
          body: [
            WList({
              items: Array.from({ length: 160 }, (_, i) => ({
                id: `entry-${i}`,
                label: `Workout entry number ${i}`,
                detail: `${40 + (i % 20)} min`,
              })),
            }),
          ],
        })
      },
    },
  })

  try {
    app.start(host)
    const tap = (label: string, value?: string): void => {
      const node = byLabel(label)
      act?.({ handlerId: node.onTap ?? node.onChange, value, renderId: last().renderId })
    }
    const goBack = (): void => act?.({ handlerId: BACK_ACTION })

    const rows = body().find(node => (node as unknown as { type: string }).type === 'list')
    act?.({ handlerId: rows?.onSelect as string, value: 'run', renderId: last().renderId })
    tap('Haptics', 'false')
    // An action from a render the app never made.
    act?.({ handlerId: 'h-old', renderId: 999 })
    tap('Sync')
    clock += 1500
    if (slowCallback) {
      bridge.handleResponse(slowCallback, JSON.stringify({ synced: 12 }))
    }
    vitals.setState({ hr: 75, zone: 'fat burn' })
    await nextTurn()
    for (let hr = 76; hr <= 86; hr++) {
      vitals.setState({ hr })
      await nextTurn()
    }
    tap('Details')
    goBack()
    // A guard refuses this screen.
    tap('Vault')
    // A guard sends the locked app to the PIN screen, which unlocks it.
    tap('Settings')
    tap('Unlock')
    goBack()
    tap('Settings')
    goBack()
    for (let i = 0; i < 3; i++) {
      tap('Goal +')
    }
    tap('Rename')
    tap('Log')
    goBack()
    // Time passes without an answer to the ping.
    clock += 6000
    // One call site, so the two failures carry the same stack.
    for (let i = 0; i < 2; i++) {
      tap('Explode')
    }
    vitals.setState({ hr: 64, zone: 'rest' })
    await nextTurn()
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
    // Frames of the test runner and of node itself vary with how the test is
    // started; only frames of the project are recorded.
    .filter(line => !line.includes('node_modules') && !line.includes('(node:'))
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
  let events: DevtoolsEvent[] = []
  let snapshot: SessionSnapshot
  beforeAll(async () => {
    events = await recordSession()
    const session = createSession()
    session.pushAll(events)
    snapshot = session.snapshot
  })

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

  it('matches the committed demo fixture in content, apart from error stacks', () => {
    const committed = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) as DevtoolsEvent[]
    const plain = (list: readonly DevtoolsEvent[]): unknown[] =>
      list.map(event => (event.type === 'error' ? { ...event, stack: undefined } : event))
    expect(plain(committed)).toEqual(plain(events))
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
      compatibility: { ok: true },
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
      'body.1 metric Heart rate: 64 bpm',
      'body.2 progressRing Goal 65%',
      'body.3 list 2 rows',
      'body.3.items.0 listItem Outdoor Run · 5.2 km',
      'body.3.items.1 listItem Pool Swim',
      'body.4 toggle Haptics (off)',
      'body.5 button Sync',
      'body.6 button Details',
      'body.7 button Settings',
      'body.8 button Vault',
      'body.9 button Log',
      'body.10 button Goal +',
      'body.11 button Rename',
      'body.12 button Explode',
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
    const outcomes = snapshot.actions.map(action => action.outcome)
    expect(outcomes.slice(0, 3)).toEqual(['handled', 'handled', 'dropped-stale'])
    expect(outcomes.filter(outcome => outcome === 'back')).toHaveLength(4)
    expect(outcomes.slice(-2)).toEqual(['error', 'error'])
  })

  it('tracks the navigation stack through pushes, backs, a block and a redirect', () => {
    const lines = navigationLines(snapshot.navigation.history)
    expect(lines.map(line => [line.reason.reason, line.path])).toEqual([
      // The runtime announces its stack when it starts.
      ['snapshot', 'home'],
      ['push', 'home > details'],
      ['back', 'home'],
      ['blocked', 'home'],
      ['redirect', 'home'],
      ['push', 'home > pin'],
      ['back', 'home'],
      ['push', 'home > settings'],
      ['back', 'home'],
      ['push', 'home > log'],
      ['back', 'home'],
    ])
    expect(lines.filter(line => line.reason.blocked)).toHaveLength(1)
    expect(snapshot.navigation.history[1].stack[1].params).toEqual({ id: 'run' })
    expect(snapshot.navigation.stack.map(frame => frame.screenId)).toEqual(['home'])
    expect(knownScreenIds(snapshot)).toEqual(['home', 'details', 'pin', 'settings', 'log'])
  })

  it('tracks app state, a named store and the keys that changed', () => {
    expect(snapshot.state.app?.state).toEqual({
      haptics: false,
      selected: 'run',
      goal: 6500,
      unlocked: true,
      profile: { name: 'Grace', zones: [120, 140, 160] },
    })
    expect(snapshot.state.app?.changedKeys).toEqual(['profile'])
    expect(snapshot.state.app?.timeline.map(change => change.changedKeys)).toEqual([
      // The starting state, announced with every key.
      ['haptics', 'goal', 'unlocked', 'profile'],
      ['selected'],
      ['haptics'],
      ['unlocked'],
      ['goal'],
      ['goal'],
      ['goal'],
      ['profile'],
    ])
    expect(snapshot.state.stores).toHaveLength(1)
    expect(snapshot.state.stores[0]).toMatchObject({
      name: 'vitals',
      state: { hr: 64, zone: 'rest' },
      changedKeys: ['hr', 'zone'],
    })
    expect(snapshot.state.stores[0].timeline).toHaveLength(14)
  })

  it('diffs a nested change against the previous snapshot of the timeline', () => {
    const timeline = snapshot.state.app?.timeline ?? []
    const diff = diffState(timeline[timeline.length - 2].state, timeline[timeline.length - 1].state)
    expect(diff.changed).toEqual(['profile'])
    expect(diff.added).toEqual([])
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
      ['Workouts', 'sync', false],
    ])
    expect(snapshot.bridge.calls[0]).toMatchObject({
      args: { key: 'workouts' },
      result: { stored: true },
    })
    expect(snapshot.bridge.calls[1].error).toBe('storage unavailable')
    expect(snapshot.bridge.calls[3]).toMatchObject({ result: { synced: 12 } })
    expect(snapshot.bridge.pending).toBe(1)
    expect(snapshot.bridge.events).toMatchObject([
      { plugin: 'Health', event: 'heartRate', data: { bpm: 71 } },
    ])
    expect(bridgeErrorCount(snapshot.bridge.calls)).toBe(1)
  })

  it('flags the unanswered call as slow and ranks the slow answer first', () => {
    const [ping] = filterCalls(snapshot.bridge.calls, { text: 'phone.ping' })
    expect(isSlowPending(ping, snapshot.latestAt)).toBe(true)
    expect(slowestCalls(snapshot.bridge.calls)[0]).toMatchObject({ method: 'sync' })
    expect(slowestCalls(snapshot.bridge.calls)[0].durationMs).toBeGreaterThan(1000)
  })

  it('reports render numbers', () => {
    expect(snapshot.performance.renderCount).toBe(snapshot.renders.length)
    expect(snapshot.renders.length).toBeGreaterThan(20)
    expect(snapshot.performance.maxBytes).toBeGreaterThan(8192)
    expect(snapshot.performance.averageBytes).toBeLessThanOrEqual(snapshot.performance.maxBytes)
  })

  it('has data for every performance warning and for both charts', () => {
    const warnings = performanceWarnings(snapshot)
    expect(warnings.map(warning => warning.kind)).toEqual([
      'payload',
      'render-time',
      'render-rate',
      'bridge-call',
    ])
    const bytes = renderChart(snapshot.renders, 'bytes')
    const durations = renderChart(snapshot.renders, 'durationMs')
    expect(bytes.bars).toHaveLength(snapshot.renders.length)
    expect(bytes.bars.some(bar => bar.over)).toBe(true)
    expect(durations.bars.some(bar => bar.over)).toBe(true)
  })
})
