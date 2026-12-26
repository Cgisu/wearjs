import { parseSessionMessage } from './page-model'
import type { DeviceTarget, PageTarget } from './page-model'
import { heldSessions, parseRunState, runAlert, runSteps } from './page-run'
import type { TargetRun } from './page-run'
import { pageStatus, stageNote } from './page-status'

const run = (more: Partial<TargetRun> = {}): TargetRun => ({
  kind: 'watch',
  stage: 'install',
  state: 'running',
  ...more,
})
const web: PageTarget = { kind: 'web' }
const watch: DeviceTarget = { id: 's1', platform: 'watchos', status: 'connected' }
const device: PageTarget = { kind: 'device', session: watch }

describe('the app of wear dev --target on its way to the device', () => {
  it('reads the message of the dev server and leaves out what it does not know', () => {
    const message = (value: unknown): unknown =>
      parseSessionMessage(JSON.stringify({ type: 'target', ...(value as object) }))
    expect(message({ run: run({ retry: 1 }) })).toEqual({
      type: 'target',
      state: { run: run({ retry: 1 }) },
    })
    expect(message({ session: 's1' })).toEqual({ type: 'target', state: { session: 's1' } })
    expect(message({})).toEqual({ type: 'target', state: {} })
    for (const bad of [
      { ...run(), stage: 'fly' },
      { ...run(), kind: 'car' },
      { ...run(), state: 1 },
    ]) {
      expect(parseRunState({ run: bad })).toEqual({})
    }
    expect(parseRunState({ run: { ...run(), retry: 'x', reason: 5 } })).toEqual({ run: run() })
  })

  it('shows the three steps, with what to do during the one that runs', () => {
    expect(runSteps(run()).map(step => [step.word, step.text])).toEqual([
      ['Done', 'Build the app'],
      ['Now', 'Copy it to the watch'],
      ['Next', 'Start it and connect'],
    ])
    expect(runSteps(run())[1].hint).toContain('half a minute')
    expect(runSteps(run({ retry: 1 }))[1].hint).toContain('trying again')
    expect(runSteps(run({ state: 'stopped' }))[1]).toEqual({
      state: 'stopped',
      word: 'Stopped',
      text: 'Copy it to the watch',
    })
    expect(runSteps(run({ kind: 'emulator' }))[1].hint).toBeUndefined()
    expect(runSteps(run({ stage: 'build' })).map(step => step.state)).toEqual([
      'now',
      'next',
      'next',
    ])
  })

  it('says what stopped it and offers to go on', () => {
    expect(runAlert(undefined)).toBeUndefined()
    expect(runAlert(run())).toBeUndefined()
    expect(runAlert(run({ state: 'stopped' }))).toEqual({
      title: 'The connection to the watch dropped while the app was being copied.',
      text: 'Unlock the watch and keep its screen on. The app was built and is ready to copy.',
      button: 'Try again',
    })
    const refused = 'There is no space left.'
    expect(runAlert(run({ kind: 'emulator', state: 'stopped', reason: refused }))).toEqual({
      title: 'The app could not be copied to the emulator.',
      text: 'There is no space left. The app was built and is ready to copy.',
      button: 'Try again',
    })
    const ended = runAlert(run({ stage: 'start', state: 'stopped', reason: 'It ended.' }))
    expect(ended).toMatchObject({ title: 'It ended.', button: 'Start the app' })
    const emulator = runAlert(run({ kind: 'emulator', stage: 'start', state: 'stopped' }))
    expect(emulator).toMatchObject({
      title: 'The app could not be started on the emulator.',
      text: '',
    })
  })

  it('is what the status says, for the copy in the page and for the device', () => {
    const say = (target: PageTarget, more: Partial<TargetRun> = {}): string =>
      pageStatus({ link: 'open', buildFailed: false, target, run: run(more) }).text
    expect(say(web, { stage: 'build' })).toBe('Building the app')
    expect(say(web)).toBe('Copying to the watch')
    expect(say(device, { stage: 'start' })).toBe('Starting on the watch')
    expect(say(device, { state: 'stopped' })).toBe('Not connected')
    const replay: PageTarget = { kind: 'device', session: { ...watch, replay: true } }
    expect(say(replay)).toBe('Replay of a recording')
    expect(stageNote(web, run())).toContain('as soon as it is connected')
    expect(stageNote(device, run({ state: 'stopped' }))).toContain('last screen')
  })

  it('does not show a device before the app on it has started', () => {
    const held = heldSessions([watch], run({ stage: 'start' }), null)
    expect(held[0].status).toBe('idle')
    // The device on show stays as it is while its app starts again.
    expect(heldSessions([watch], run({ stage: 'start' }), 's1')).toEqual([watch])
    expect(heldSessions([watch], undefined, null)).toEqual([watch])
    expect(heldSessions([watch], run({ state: 'stopped' }), null)).toEqual([watch])
  })
})
