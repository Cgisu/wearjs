import { trackRun } from './commands/dev-run'
import type { TargetState } from './commands/dev-run'
import type { SessionRegistry, SessionSummary } from './commands/dev-sessions'

describe('the run of wear dev --target, as the page is told', () => {
  let shown: TargetState[]
  let clock: number
  let tell: (sessions: SessionSummary[]) => void
  let unsubscribed: boolean
  const registry = {
    subscribe(listener: (sessions: SessionSummary[]) => void) {
      tell = listener
      return () => {
        unsubscribed = true
      }
    },
  } as unknown as SessionRegistry
  const session = (id: string, connectedAt: number, more = {}): SessionSummary => ({
    id,
    platform: 'wearos',
    protocolVersion: 1,
    connectedAt,
    lastSeenAt: connectedAt,
    status: 'connected',
    ...more,
  })
  const last = (): TargetState => shown[shown.length - 1]

  beforeEach(() => {
    shown = []
    clock = 100
    unsubscribed = false
  })
  const track = (kind: 'watch' | 'emulator' = 'emulator') =>
    trackRun(
      kind,
      state => shown.push(state),
      () => clock,
    )

  it('names the stage, the retry of it, and what stopped it', () => {
    const run = track('watch')
    run.stage('build')
    run.stage('install', 0)
    run.stage('install', 1)
    run.stopped('install')
    run.stopped('start', 'It ended.')
    expect(shown).toEqual([
      { run: { kind: 'watch', stage: 'build', state: 'running' } },
      { run: { kind: 'watch', stage: 'install', state: 'running' } },
      { run: { kind: 'watch', stage: 'install', state: 'running', retry: 1 } },
      { run: { kind: 'watch', stage: 'install', state: 'stopped' } },
      { run: { kind: 'watch', stage: 'start', state: 'stopped', reason: 'It ended.' } },
    ])
    run.live('s1')
    expect(last()).toEqual({ session: 's1' })
  })

  it('takes the session that says hello after the start as the app', () => {
    const run = track()
    run.followSessions(registry, 'wearos')
    run.stage('install')
    // An app that still runs from an earlier start is not the new one.
    tell([session('old', 90)])
    expect(last().run?.stage).toBe('install')
    run.stage('start')
    tell([session('old', 90), session('replayed', 120, { replay: true })])
    tell([session('other', 120, { platform: 'watchos' })])
    expect(last().run).toMatchObject({ stage: 'start', state: 'running' })
    tell([session('old', 90), session('new', 130)])
    expect(last()).toEqual({ session: 'new' })
  })

  it('says that the app is gone with its session, and that it is back', () => {
    const run = track()
    const stop = run.followSessions(registry, 'wearos')
    run.stage('start')
    tell([session('s1', 110)])
    const before = shown.length
    tell([session('s1', 110, { status: 'idle' })])
    tell([session('s1', 110), session('s2', 111)])
    expect(shown).toHaveLength(before)
    clock = 200
    tell([session('s2', 111)])
    expect(last()).toEqual({
      run: {
        kind: 'emulator',
        stage: 'start',
        state: 'stopped',
        reason: 'The app on the emulator no longer answers.',
      },
      session: 's1',
    })
    tell([session('s2', 111)])
    expect(last().run?.state).toBe('stopped')
    tell([session('s2', 111), session('s3', 210)])
    expect(last()).toEqual({ session: 's3' })
    stop()
    expect(unsubscribed).toBe(true)
  })
})
