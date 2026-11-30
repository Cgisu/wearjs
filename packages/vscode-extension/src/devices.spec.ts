import {
  deviceDescription,
  groupDevices,
  loadDevices,
  parseDevices,
  reconcileTarget,
  statusText,
} from './devices'
import type { RunResult } from './devices'
import type { Target } from './cli'
import { buildInvocation, devicesCommand } from './cli'

const device = (over: Partial<Target> = {}): Target => ({
  platform: 'watchos',
  name: 'Apple Watch Series 10 (46mm)',
  kind: 'simulator',
  state: 'ready',
  id: 'UDID-1',
  ...over,
})
const ok = (stdout: string): RunResult => ({ code: 0, stdout, stderr: '' })

describe('parseDevices', () => {
  it('reads a valid list', () => {
    const list = [
      device(),
      device({ platform: 'wearos', name: 'Wear emulator', id: 'emulator-5554' }),
    ]
    expect(parseDevices(ok(JSON.stringify(list)))).toEqual({ ok: true, devices: list })
  })

  it('reads an empty list', () => {
    expect(parseDevices(ok('[]\n'))).toEqual({ ok: true, devices: [] })
  })

  it('leaves out a platform this extension does not know', () => {
    const unknown = { ...device(), platform: 'huawei' }
    expect(parseDevices(ok(JSON.stringify([unknown, device()])))).toEqual({
      ok: true,
      devices: [device()],
    })
  })

  it('reports malformed JSON as one message', () => {
    const result = parseDevices(ok('Need to install the following packages: wear'))
    expect(result).toEqual({
      ok: false,
      message: 'wear devices printed output that is not valid JSON.',
    })
  })

  it('reports JSON of another shape', () => {
    expect(parseDevices(ok('{"a":1}'))).toMatchObject({ ok: false })
    expect(parseDevices(ok('[{"platform":"watchos"}]'))).toMatchObject({ ok: false })
    expect(parseDevices(ok('[1]'))).toMatchObject({ ok: false })
  })

  it('reports a non-zero exit with the first line of stderr', () => {
    const result = parseDevices({
      code: 1,
      stdout: '',
      stderr: "error: unknown option '--json'\nmore",
    })
    expect(result).toEqual({
      ok: false,
      message: "wear devices exited with code 1: error: unknown option '--json'",
    })
  })

  it('reports a CLI that cannot start', () => {
    const result = parseDevices({ code: null, stdout: '', stderr: '', error: 'ENOENT' })
    expect(result.ok).toBe(false)
    expect(result.ok === false && result.message).toContain('ENOENT')
    expect(result.ok === false && result.message).toContain('wearjs.cliCommand')
  })
})

describe('loadDevices', () => {
  it('runs the injected runner with the invocation and the project directory', async () => {
    const calls: unknown[] = []
    const runner = async (invocation: unknown, cwd: string): Promise<RunResult> => {
      calls.push([invocation, cwd])
      return ok('[]')
    }
    const invocation = buildInvocation('npx wear', devicesCommand())
    expect(await loadDevices(runner, invocation, '/project')).toEqual({ ok: true, devices: [] })
    expect(calls).toEqual([[invocation, '/project']])
  })
})

describe('grouping and labels', () => {
  it('groups by platform in a fixed order and omits empty groups', () => {
    const groups = groupDevices([
      device({ platform: 'wearos', id: 'b' }),
      device({ id: 'a' }),
      device({ id: 'c' }),
    ])
    expect(groups.map(group => [group.platform, group.devices.map(d => d.id)])).toEqual([
      ['watchos', ['a', 'c']],
      ['wearos', ['b']],
    ])
    expect(groupDevices([device({ platform: 'wearos' })]).map(group => group.platform)).toEqual([
      'wearos',
    ])
    expect(groupDevices([])).toEqual([])
  })

  it('describes kind and readiness', () => {
    expect(deviceDescription(device())).toBe('simulator · ready')
    expect(deviceDescription(device({ kind: 'physical', state: 'developer mode off' }))).toBe(
      'physical · developer mode off',
    )
  })
})

describe('the selected target', () => {
  it('shows platform and name when ready', () => {
    expect(statusText(device({ name: 'Pixel Watch', platform: 'wearos' }))).toEqual({
      text: '$(watch) wearos · Pixel Watch',
      tooltip: 'wear.js target: wearos · Pixel Watch (simulator, ready). Select another target.',
      warning: false,
    })
  })

  it('shows a warning icon and the reason when not ready', () => {
    const status = statusText(device({ state: 'developer mode off' }))
    expect(status.text).toBe('$(warning) watchos · Apple Watch Series 10 (46mm)')
    expect(status.warning).toBe(true)
    expect(status.tooltip).toContain('not ready (developer mode off)')
  })

  it('invites a selection when there is none', () => {
    const status = statusText(undefined)
    expect(status.text).toBe('$(watch) wear: no target')
    expect(status.warning).toBe(false)
  })

  it('is refreshed from the list, and marked when it is gone', () => {
    const stored = device({ state: 'ready' })
    expect(reconcileTarget(stored, [device({ state: 'booting' })])?.state).toBe('booting')
    expect(reconcileTarget(stored, [])?.state).toBe('not available')
    expect(reconcileTarget(undefined, [stored])).toBeUndefined()
  })
})
