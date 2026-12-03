import { isSyncTask, syncedPlatforms, syncStatus } from './syncstatus'

describe('isSyncTask', () => {
  it('matches the wear sync task and nothing else', () => {
    expect(isSyncTask({ type: 'wear', command: 'sync' })).toBe(true)
    expect(isSyncTask({ type: 'wear', command: 'run watchos' })).toBe(false)
    expect(isSyncTask({ type: 'npm', command: 'sync' })).toBe(false)
  })
})

describe('syncedPlatforms', () => {
  it('names the platforms a successful task synced', () => {
    expect(syncedPlatforms({ type: 'wear', command: 'sync' })).toEqual(['watchos', 'wearos'])
    expect(syncedPlatforms({ type: 'wear', command: 'run watchos' })).toEqual(['watchos'])
    expect(syncedPlatforms({ type: 'wear', command: 'build wearos' })).toEqual(['wearos'])
    expect(syncedPlatforms({ type: 'wear', command: 'add wearos' })).toBeUndefined()
    expect(syncedPlatforms({ type: 'wear', command: 'doctor' })).toBeUndefined()
    expect(syncedPlatforms({ type: 'wear', command: 'run tizen' })).toBeUndefined()
    expect(syncedPlatforms({ type: 'shell', command: 'sync' })).toBeUndefined()
  })
})

describe('syncStatus', () => {
  it('spins while a sync runs', () => {
    expect(syncStatus({ running: true, platforms: [] })).toMatchObject({
      visible: true,
      text: '$(sync~spin) wear: syncing',
    })
  })

  it('shows a failed sync until the next one starts', () => {
    expect(syncStatus({ running: false, lastExitCode: 1, platforms: ['synced'] })).toMatchObject({
      text: '$(error) wear: sync failed',
    })
  })

  it('is hidden without a platform', () => {
    expect(syncStatus({ running: false, platforms: ['not-added', 'not-added'] }).visible).toBe(
      false,
    )
  })

  it('follows the platform states', () => {
    expect(
      syncStatus({ running: false, lastExitCode: 0, platforms: ['synced', 'not-added'] }).text,
    ).toBe('$(check) wear: synced')
    expect(syncStatus({ running: false, platforms: ['synced', 'changed'] }).text).toBe(
      '$(sync) wear: needs sync',
    )
    expect(syncStatus({ running: false, platforms: ['cli-changed'] }).text).toBe(
      '$(sync) wear: needs sync',
    )
    expect(syncStatus({ running: false, platforms: ['added', 'synced'] }).text).toBe('$(sync) wear')
  })
})
