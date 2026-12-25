import { selectSimulator, watchSimulators } from '../e2e/simulator/lib/select.mjs'

/**
 * Which simulator `e2e/simulator/watchos.mjs` runs on. The spec lives here
 * because no test project collects `e2e/`.
 */
const device = (udid: string, state = 'Shutdown') => ({ udid, name: `Watch ${udid}`, state })
const runtime = (name: string) => `com.apple.CoreSimulator.SimRuntime.${name}`

const listing = (a = 'Shutdown', b = 'Shutdown') => ({
  devices: {
    [runtime('iOS-27-2')]: [device('PHONE', 'Booted')],
    [runtime('watchOS-9-4')]: [device('OLD', a)],
    [runtime('watchOS-27-2')]: [device('NEW-1'), device('NEW-2', b)],
    [runtime('watchOS-27-10')]: [],
    [runtime('watchOS-26-5')]: [device('MIDDLE')],
  },
})

describe('watchSimulators', () => {
  it('lists the watches, the newest watchOS first', () => {
    const watches = watchSimulators(listing())
    expect(watches.map(watch => watch.udid)).toEqual(['NEW-1', 'NEW-2', 'MIDDLE', 'OLD'])
    expect(watches[0]).toEqual({ ...device('NEW-1'), runtime: 'watchOS-27-2' })
  })

  it('compares version parts as numbers', () => {
    const devices = {
      [runtime('watchOS-27-2')]: [device('TWO')],
      [runtime('watchOS-27-10')]: [device('TEN')],
    }
    expect(watchSimulators({ devices }).map(watch => watch.udid)).toEqual(['TEN', 'TWO'])
  })
})

describe('selectSimulator', () => {
  it('takes the first of the newest watchOS when none is named or booted', () => {
    expect(selectSimulator(watchSimulators(listing())).udid).toBe('NEW-1')
  })

  it('takes the booted watch when none is named', () => {
    expect(selectSimulator(watchSimulators(listing('Booted'))).udid).toBe('OLD')
  })

  it('takes the named one', () => {
    expect(selectSimulator(watchSimulators(listing()), 'MIDDLE').udid).toBe('MIDDLE')
  })

  it('refuses a name that is no available watch, and lists the ones that are', () => {
    expect(() => selectSimulator(watchSimulators(listing()), 'PHONE')).toThrow(
      /"PHONE" is not an available watchOS simulator\..*NEW-1 \(Watch NEW-1\), NEW-2/,
    )
  })

  it('refuses to run beside another booted watch', () => {
    expect(() => selectSimulator(watchSimulators(listing('Booted')), 'NEW-1')).toThrow(
      /Another watch simulator is booted \(Watch OLD\)/,
    )
    expect(() => selectSimulator(watchSimulators(listing('Booted', 'Booted')))).toThrow(
      /Another watch simulator is booted/,
    )
  })

  it('says what to do when there is none', () => {
    const phones = { devices: { [runtime('iOS-27-2')]: [device('PHONE')] } }
    for (const wanted of [undefined, 'NEW-1']) {
      expect(() => selectSimulator(watchSimulators(phones), wanted)).toThrow(
        /No watch simulator is available\. Install a watchOS runtime/,
      )
    }
  })
})
