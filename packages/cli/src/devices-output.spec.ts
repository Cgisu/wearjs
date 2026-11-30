import { formatDevicesJson } from './commands/vendor'
import type { DeviceListing } from './platforms'

describe('wear devices --json', () => {
  it('prints an empty array when there are no devices', () => {
    expect(formatDevicesJson([])).toBe('[]')
  })

  it('lists exactly platform, name, kind, state and id for each device', () => {
    const devices = [
      {
        platform: 'watchos',
        name: 'Apple Watch "Series" 10',
        kind: 'simulator',
        state: 'ready',
        id: 'A-1',
        extra: 'dropped',
      },
      { platform: 'wearos', name: 'Pixel Watch', kind: 'physical', state: 'offline', id: 'adb-2' },
    ] as unknown as DeviceListing[]
    const parsed = JSON.parse(formatDevicesJson(devices))
    expect(parsed).toEqual([
      {
        platform: 'watchos',
        name: 'Apple Watch "Series" 10',
        kind: 'simulator',
        state: 'ready',
        id: 'A-1',
      },
      { platform: 'wearos', name: 'Pixel Watch', kind: 'physical', state: 'offline', id: 'adb-2' },
    ])
    expect(Object.keys(parsed[0])).toEqual(['platform', 'name', 'kind', 'state', 'id'])
  })

  it('is a single line that a tool can parse', () => {
    expect(
      formatDevicesJson([
        { platform: 'wearos', name: 'a\nb', kind: 'simulator', state: 'ready', id: 'x' },
      ]),
    ).not.toContain('\n')
  })
})
