import { detectPlatform, getPlatform, isWatch, resetPlatform, setPlatform } from './platform'

afterEach(() => {
  resetPlatform()
})

describe('detectPlatform', () => {
  it('detects watchos from the injected host bridge', () => {
    expect(detectPlatform({ WearWatchosBridge: {} })).toBe('watchos')
  })

  it('detects wearos from the injected host bridge', () => {
    expect(detectPlatform({ WearAndroidBridge: {} })).toBe('wearos')
  })

  it('honors an explicit platform override', () => {
    expect(detectPlatform({ WEAR_PLATFORM: 'wearos' })).toBe('wearos')
    expect(detectPlatform({ WEAR_PLATFORM: 'dev', WearWatchosBridge: {} })).toBe('dev')
  })

  it('ignores an invalid override', () => {
    expect(detectPlatform({ WEAR_PLATFORM: 'tamagotchi' })).toBe('dev')
  })

  it('defaults to dev with no host globals', () => {
    expect(detectPlatform({})).toBe('dev')
  })
})

describe('platform cache', () => {
  it('caches, overrides, and resets', () => {
    setPlatform('watchos')
    expect(getPlatform()).toBe('watchos')
    expect(isWatch()).toBe(true)

    resetPlatform()
    expect(getPlatform()).toBe('dev')
    expect(isWatch()).toBe(false)
  })
})
