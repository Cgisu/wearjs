import {
  DEVTOOLS_PROTOCOL_VERSION,
  isDevtoolsCommand,
  isDevtoolsEvent,
  isRecordEvent,
  isTestEvent,
} from './protocol'
import type { DevtoolsCommand, DevtoolsEvent } from './protocol'

describe('devtools protocol guards', () => {
  it('exposes the protocol version', () => {
    expect(DEVTOOLS_PROTOCOL_VERSION).toBe(1)
  })

  it('accepts events with a string type and a numeric timestamp, known or not', () => {
    expect(isDevtoolsEvent({ type: 'render', at: 1 })).toBe(true)
    expect(isDevtoolsEvent({ type: 'from-the-future', at: 1, extra: true })).toBe(true)
  })

  it('rejects malformed events', () => {
    for (const value of [null, undefined, 'x', 3, {}, { type: 'x' }, { type: 1, at: 1 }]) {
      expect(isDevtoolsEvent(value)).toBe(false)
    }
  })

  it('accepts commands with a string type, known or not', () => {
    expect(isDevtoolsCommand({ type: 'back' })).toBe(true)
    expect(isDevtoolsCommand({ type: 'from-the-future' })).toBe(true)
  })

  it('carries the answers of the tools as new commands and events, at the same version', () => {
    const commands: DevtoolsCommand[] = [
      {
        type: 'setPluginAnswer',
        plugin: 'Health',
        method: 'readHeartRate',
        answer: { kind: 'failure', failure: 'readHeartRateFailed', params: { reason: 'busy' } },
        repeat: true,
      },
      {
        type: 'setPluginAnswer',
        plugin: 'Health',
        method: 'startWorkout',
        answer: { kind: 'permissionsDenied' },
      },
      {
        type: 'setPluginAnswer',
        plugin: 'Health',
        method: 'readHeartRate',
        answer: { kind: 'shellFailure', failure: 'notImplemented', params: { platform: 'wearos' } },
      },
      { type: 'clearPluginAnswers', plugin: 'Health' },
      { type: 'requestFailures' },
    ]
    const events: DevtoolsEvent[] = [
      {
        type: 'bridge',
        phase: 'response',
        plugin: 'Health',
        method: 'readHeartRate',
        callbackId: 'Health.readHeartRate.1',
        error: 'Health.readHeartRate failed: busy',
        code: 'NATIVE_ERROR',
        simulated: true,
        at: 1,
      },
      { type: 'failureTables', tables: [], shell: [], plugins: ['Health'], platform: 'dev', at: 1 },
      { type: 'pluginAnswers', answers: [], refused: 'why', at: 1 },
      { type: 'test', run: 'a1', part: 0, of: 1, text: '{"status":"done"}', at: 1 },
      { type: 'record', seq: 3, text: '{"n":2}', at: 1 },
    ]
    commands.forEach(command => expect(isDevtoolsCommand(command)).toBe(true))
    events.forEach(event => expect(isDevtoolsEvent(event)).toBe(true))
    // Optional fields, new events and new commands: the protocol number stays.
    expect(DEVTOOLS_PROTOCOL_VERSION).toBe(1)
  })

  it('reads a test event only with its fields typed and its part within the parts', () => {
    const event = { type: 'test', run: 'a1', part: 1, of: 2, text: 'x', at: 1 }
    expect(isTestEvent(event)).toBe(true)
    expect(isTestEvent({ ...event, part: 2 })).toBe(false)
    expect(isTestEvent({ ...event, part: -1 })).toBe(false)
    expect(isTestEvent({ ...event, of: 1.5 })).toBe(false)
    expect(isTestEvent({ ...event, run: 1 })).toBe(false)
    expect(isTestEvent({ ...event, text: undefined })).toBe(false)
    expect(isTestEvent({ ...event, type: 'log' })).toBe(false)
  })

  it('reads a record event whole or as a part within its parts', () => {
    const whole = { type: 'record', seq: 0, text: '{"format":1}', at: 1 }
    expect(isRecordEvent(whole)).toBe(true)
    const part = { ...whole, seq: 4, part: 1, of: 2 }
    expect(isRecordEvent(part)).toBe(true)
    expect(isRecordEvent({ ...part, part: 2 })).toBe(false)
    expect(isRecordEvent({ ...part, part: -1 })).toBe(false)
    expect(isRecordEvent({ ...whole, part: 0 })).toBe(false)
    expect(isRecordEvent({ ...whole, of: 1 })).toBe(false)
    expect(isRecordEvent({ ...whole, seq: -1 })).toBe(false)
    expect(isRecordEvent({ ...whole, seq: 1.5 })).toBe(false)
    expect(isRecordEvent({ ...whole, text: 3 })).toBe(false)
    expect(isRecordEvent({ ...whole, type: 'test' })).toBe(false)
  })

  it('rejects malformed commands', () => {
    for (const value of [null, undefined, 'back', 4, {}, { type: 2 }]) {
      expect(isDevtoolsCommand(value)).toBe(false)
    }
  })
})
