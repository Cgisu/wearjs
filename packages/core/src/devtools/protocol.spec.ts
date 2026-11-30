import { DEVTOOLS_PROTOCOL_VERSION, isDevtoolsCommand, isDevtoolsEvent } from './protocol'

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

  it('rejects malformed commands', () => {
    for (const value of [null, undefined, 'back', 4, {}, { type: 2 }]) {
      expect(isDevtoolsCommand(value)).toBe(false)
    }
  })
})
