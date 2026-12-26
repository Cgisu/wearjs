import * as fs from 'fs'
import * as path from 'path'
import { PANEL_META } from './panels'
import { createSession } from './session'
import { DEFAULT_THRESHOLDS } from './thresholds'
import type { DevtoolsEvent } from '@wearjs/core/devtools'

describe('panel registry', () => {
  it('lists the panels in tab order with unique ids', () => {
    const ids = PANEL_META.map(panel => panel.id)
    expect(ids).toEqual(['activity', 'tree', 'state', 'navigation', 'simulate', 'performance'])
    expect(new Set(ids).size).toBe(ids.length)
    expect(PANEL_META.map(panel => panel.title)).toEqual([
      'Activity',
      'Screen',
      'State',
      'Navigation',
      'Simulate',
      'Performance',
    ])
  })

  it('attaches a component to every id in the UI list', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'ui', 'panels.ts'), 'utf8')
    const body = source.slice(source.indexOf('const COMPONENTS'), source.indexOf('};'))
    const ids = Array.from(body.matchAll(/^\s+(\w+): \w+Panel,$/gm), match => match[1])
    expect(ids).toEqual(PANEL_META.map(panel => panel.id))
  })

  it('counts what failed in the badge of the Activity panel', () => {
    const session = createSession()
    session.pushAll([
      { type: 'request', phase: 'request', id: 1, method: 'GET', url: 'https://a.test/', at: 1 },
      {
        type: 'request',
        phase: 'response',
        id: 1,
        method: 'GET',
        url: 'https://a.test/',
        status: 500,
        at: 2,
      },
      { type: 'request', phase: 'request', id: 2, method: 'GET', url: 'https://b.test/', at: 3 },
      {
        type: 'request',
        phase: 'response',
        id: 2,
        method: 'GET',
        url: 'https://b.test/',
        error: 'blocked by network policy: host b.test is not in network.allow',
        code: 'BLOCKED',
        refused: 'host b.test is not in network.allow',
        at: 4,
      },
      { type: 'request', phase: 'request', id: 3, method: 'GET', url: 'https://a.test/x', at: 5 },
    ] satisfies DevtoolsEvent[])
    const activity = PANEL_META.find(panel => panel.id === 'activity')
    // The answer 500 and the refusal; the pending request has not failed.
    expect(activity?.badge?.(session.snapshot, DEFAULT_THRESHOLDS)).toBe(2)
  })

  it('counts failed calls, waiting answers and performance warnings in the badges', () => {
    const session = createSession()
    const events: DevtoolsEvent[] = [
      { type: 'bridge', phase: 'request', plugin: 'A', method: 'm', callbackId: '1', at: 1 },
      {
        type: 'bridge',
        phase: 'response',
        plugin: 'A',
        callbackId: '1',
        error: 'no',
        durationMs: 5,
        at: 2,
      },
      {
        type: 'render',
        screenId: 'home',
        renderId: 1,
        depth: 0,
        payload: {},
        durationMs: 40,
        bytes: 10,
        at: 3,
      },
    ]
    session.pushAll(events)
    const byId = Object.fromEntries(PANEL_META.map(panel => [panel.id, panel]))
    const thresholds = {
      payloadBytes: 8192,
      renderMs: 16,
      rendersPerSecond: 10,
      bridgeCallMs: 1000,
      slowPendingMs: 5000,
    }
    expect(byId.activity.badge?.(session.snapshot, thresholds)).toBe(1)
    expect(byId.simulate.badge?.(session.snapshot, thresholds)).toBe(0)
    expect(byId.performance.badge?.(session.snapshot, thresholds)).toBe(1)
    expect(byId.performance.badgeTone).toBe('warn')
    expect(byId.tree.badge).toBeUndefined()
  })
})
