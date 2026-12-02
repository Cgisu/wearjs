import { BridgeGlobals, resetBridge, resetPlatform, setPlatform } from '@wearjs/core'
import {
  BridgeLocation,
  DEFAULT_TIMEOUT_MS,
  DevLocation,
  Location,
  MAX_DISTANCE_FILTER,
  MAX_TIMEOUT_MS,
  type Position,
} from './index'

afterEach(() => {
  resetPlatform()
  resetBridge()
  delete (globalThis as BridgeGlobals).WearAndroidBridge
  delete (globalThis as BridgeGlobals).WearWatchosBridge
})

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

const fakeShell = (platform: 'watchos' | 'wearos', results: Record<string, unknown> = {}) => {
  const calls: { method: string; args: unknown }[] = []
  const bridge = {
    postMessage: (raw: string) => {
      const request = JSON.parse(raw)
      calls.push({ method: request.method, args: request.args })
      const result = results[request.method]
      setTimeout(() =>
        (globalThis as BridgeGlobals).__wearNativeResponse?.(
          request.callbackId,
          result === undefined ? undefined : JSON.stringify(result),
        ),
      )
    },
  }
  if (platform === 'watchos') (globalThis as BridgeGlobals).WearWatchosBridge = bridge
  else (globalThis as BridgeGlobals).WearAndroidBridge = bridge
  setPlatform(platform)
  return calls
}

const here: Position = {
  latitude: 52.52,
  longitude: 13.405,
  accuracy: 12,
  timestamp: 1_700_000_000_000,
}

describe('BridgeLocation', () => {
  // registerPlugin resolves once and caches, so the singleton is exercised here only.
  it('routes the singleton through the native bridge on a watch', async () => {
    const status = { location: 'granted', precise: false }
    const calls = fakeShell('watchos', { checkPermissions: status })
    await expect(Location.checkPermissions()).resolves.toEqual(status)
    expect(calls).toEqual([{ method: 'checkPermissions', args: {} }])
  })

  it('sends defaults for a current position and checks the options first', async () => {
    const calls = fakeShell('wearos', { getCurrentPosition: here })
    const plugin = new BridgeLocation()
    await expect(plugin.getCurrentPosition()).resolves.toEqual(here)
    await plugin.getCurrentPosition({ accuracy: 'high', timeoutMs: 5000, maxAgeMs: 60_000 })
    await expect(plugin.getCurrentPosition({ accuracy: 'best' as never })).rejects.toThrow(
      'Location.getCurrentPosition accuracy must be one of high, balanced',
    )
    await expect(plugin.getCurrentPosition({ timeoutMs: MAX_TIMEOUT_MS + 1 })).rejects.toThrow(
      `Location.getCurrentPosition timeoutMs must be from 1000 to ${MAX_TIMEOUT_MS}`,
    )
    await expect(plugin.getCurrentPosition({ maxAgeMs: -1 })).rejects.toThrow(
      'Location.getCurrentPosition maxAgeMs must be from 0',
    )
    expect(calls).toEqual([
      {
        method: 'getCurrentPosition',
        args: { accuracy: 'balanced', timeoutMs: DEFAULT_TIMEOUT_MS, maxAgeMs: 0 },
      },
      {
        method: 'getCurrentPosition',
        args: { accuracy: 'high', timeoutMs: 5000, maxAgeMs: 60_000 },
      },
    ])
  })

  it('starts and stops updates with checked options', async () => {
    const calls = fakeShell('watchos')
    const plugin = new BridgeLocation()
    await plugin.startUpdates()
    await plugin.startUpdates({ accuracy: 'high', distanceFilter: 25 })
    await plugin.stopUpdates()
    await expect(plugin.startUpdates({ distanceFilter: MAX_DISTANCE_FILTER + 1 })).rejects.toThrow(
      `Location.startUpdates distanceFilter must be from 0 to ${MAX_DISTANCE_FILTER}`,
    )
    await expect(plugin.startUpdates({ distanceFilter: NaN })).rejects.toThrow(
      'Location.startUpdates distanceFilter',
    )
    expect(calls).toEqual([
      { method: 'startUpdates', args: { accuracy: 'balanced', distanceFilter: 0 } },
      { method: 'startUpdates', args: { accuracy: 'high', distanceFilter: 25 } },
      { method: 'stopUpdates', args: {} },
    ])
  })

  it('delivers position and availability events and rejects other names', async () => {
    fakeShell('wearos')
    const plugin = new BridgeLocation()
    const positions: Position[] = []
    const availability: boolean[] = []
    await plugin.addListener('position', position => positions.push(position))
    await plugin.addListener('availability', data => availability.push(data.available))
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.('Location', 'position', JSON.stringify(here))
    ;(globalThis as BridgeGlobals).__wearNativeEvent?.(
      'Location',
      'availability',
      JSON.stringify({ available: false }),
    )
    await flush()
    expect(positions).toEqual([here])
    expect(availability).toEqual([false])
    await expect(plugin.addListener('heading' as never, () => undefined)).rejects.toThrow(
      'Location.addListener needs position or availability',
    )
  })
})

describe('DevLocation', () => {
  it('grants on request and keeps a denial', async () => {
    const dev = new DevLocation()
    await expect(dev.checkPermissions()).resolves.toEqual({ location: 'prompt', precise: false })
    await expect(dev.requestPermissions()).resolves.toEqual({ location: 'granted', precise: true })
    dev.permission = { location: 'denied', precise: false }
    await expect(dev.requestPermissions()).resolves.toEqual({ location: 'denied', precise: false })
  })

  it('needs permission before a position or updates', async () => {
    const dev = new DevLocation()
    await expect(dev.getCurrentPosition()).rejects.toThrow(
      'Location.getCurrentPosition failed: call requestPermissions first',
    )
    await expect(dev.startUpdates()).rejects.toThrow(
      'Location.startUpdates failed: call requestPermissions first',
    )
  })

  it('returns the last emitted position and records the running updates', async () => {
    const dev = new DevLocation()
    await dev.requestPermissions()
    const seen: Position[] = []
    await dev.addListener('position', position => seen.push(position))
    dev.emit('position', here)
    await expect(dev.getCurrentPosition()).resolves.toEqual(here)
    await dev.startUpdates({ accuracy: 'high' })
    expect(dev.updates).toEqual({ accuracy: 'high', distanceFilter: 0 })
    await dev.stopUpdates()
    expect(dev.updates).toBeUndefined()
    expect(seen).toEqual([here])
  })

  it('stamps the fixed position with the current time', async () => {
    const dev = new DevLocation()
    await dev.requestPermissions()
    const position = await dev.getCurrentPosition()
    expect(position.timestamp).toBeGreaterThan(0)
  })
})
