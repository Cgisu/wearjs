import { parseSessionMessage } from './page-model'
import type { DeviceTarget, PageTarget } from './page-model'
import { parseRecordingsState, recordingControls } from './page-recording'
import type { RecordingsState } from './page-recording'

const web: PageTarget = { kind: 'web' }
const session: DeviceTarget = { id: 's1', platform: 'wearos', status: 'connected' }
const device: PageTarget = { kind: 'device', session }
const replaySession: PageTarget = { kind: 'device', session: { ...session, replay: true } }

const state = (changes: Partial<RecordingsState> = {}): RecordingsState => ({
  on: false,
  statement: 'recording each script start',
  active: [],
  list: [],
  ...changes,
})

describe('the recordings message', () => {
  it('keeps the well-formed parts of a state and drops the rest', () => {
    const parsed = parseRecordingsState({
      on: true,
      statement: 'one statement',
      active: ['a', 3, 'b'],
      list: [
        {
          name: '2026-12-04-0905-watch',
          platform: 'wearos',
          device: 'Watch',
          entries: 12,
          events: true,
        },
        { name: '', entries: 1 },
        { entries: 2 },
        'junk',
      ],
      replay: { name: 'a', state: 'running', inspector: 'ws://127.0.0.1:9229/x', text: 'waiting' },
    })
    expect(parsed).toEqual({
      on: true,
      statement: 'one statement',
      active: ['a', 'b'],
      list: [
        {
          name: '2026-12-04-0905-watch',
          platform: 'wearos',
          device: 'Watch',
          entries: 12,
          events: true,
        },
      ],
      replay: { name: 'a', state: 'running', inspector: 'ws://127.0.0.1:9229/x', text: 'waiting' },
    })
    expect(parseRecordingsState({ on: 'yes' })).toBeNull()
    expect(parseRecordingsState(null)).toBeNull()
    expect(parseRecordingsState({ on: false, replay: { name: 'a', state: 'lost' } })).toEqual({
      on: false,
      statement: '',
      active: [],
      list: [],
    })
  })

  it('arrives as a session message', () => {
    expect(
      parseSessionMessage(JSON.stringify({ type: 'recordings', state: { on: false, list: [] } })),
    ).toEqual({
      type: 'recordings',
      state: { on: false, statement: '', active: [], list: [] },
    })
    expect(parseSessionMessage(JSON.stringify({ type: 'recordings', state: 3 }))).toBeNull()
  })

  it('marks the session of a replay in the list of sessions', () => {
    const message = parseSessionMessage(
      JSON.stringify({
        type: 'sessions',
        sessions: [
          { id: 'a', platform: 'watchos', status: 'connected', replay: true },
          { id: 'b', platform: 'wearos', status: 'idle' },
        ],
      }),
    )
    expect(message).toMatchObject({
      sessions: [{ id: 'a', replay: true }, { id: 'b' }],
    })
    expect((message as { sessions: DeviceTarget[] }).sessions[1]).not.toHaveProperty('replay')
  })
})

describe('the recording controls', () => {
  it('shows nothing until the dev server has said what it records', () => {
    expect(recordingControls(undefined, device)).toEqual({
      record: false,
      stop: false,
      replay: false,
      note: '',
    })
  })

  it('offers Record for a device and not for the web preview or the session of a replay', () => {
    expect(recordingControls(state(), device)).toMatchObject({ record: true, stop: false })
    expect(recordingControls(state(), web).record).toBe(false)
    expect(recordingControls(state(), replaySession).record).toBe(false)
  })

  it('offers Stop while a recording is on or written, whatever the target', () => {
    const waiting = recordingControls(state({ on: true }), web)
    expect(waiting).toMatchObject({ record: false, stop: true })
    expect(waiting.note).toContain('waiting for the device')
    const writing = recordingControls(state({ on: true, active: ['x', 'y'] }), device)
    expect(writing).toMatchObject({ record: false, stop: true, note: 'recording x, y' })
    // A recording still written after Stop keeps Stop and says so.
    expect(recordingControls(state({ active: ['x'] }), device).stop).toBe(true)
  })

  it('offers Replay when the project has recordings and no replay runs', () => {
    const list = [{ name: 'a', entries: 3, events: false }]
    expect(recordingControls(state({ list }), web).replay).toBe(true)
    expect(recordingControls(state(), web).replay).toBe(false)
    const running = recordingControls(
      state({ list, replay: { name: 'a', state: 'running', text: '' } }),
      web,
    )
    expect(running).toMatchObject({ replay: false, note: 'replaying a' })
    const waiting = recordingControls(
      state({
        list,
        replay: { name: 'a', state: 'running', inspector: 'ws://127.0.0.1:1/x', text: '' },
      }),
      web,
    )
    expect(waiting.note).toBe('replaying a: waiting for a debugger on ws://127.0.0.1:1/x')
    const done = recordingControls(
      state({
        list,
        replay: { name: 'a', state: 'done', text: 'no difference in 4 entries.' },
      }),
      web,
    )
    expect(done).toMatchObject({ replay: true, note: 'replay of a: no difference in 4 entries.' })
  })
})
