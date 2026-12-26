import { commandsAllowed, emptyState, treeShown, WAITING_STATE } from './empty'
import { PANEL_META } from './panels'
import { compatibilityOf } from './session'
import { DEVTOOLS_PROTOCOL_VERSION } from '@wearjs/core/devtools'
import { SCHEMA_VERSION } from '@wearjs/ui'

describe('empty states', () => {
  const ok = { ok: true } as const
  const connected = { connection: { status: 'connected' as const, compatibility: ok } }
  const waiting = { connection: { status: 'waiting' as const, compatibility: ok } }
  const otherTools = {
    connection: {
      status: 'connected' as const,
      compatibility: compatibilityOf(DEVTOOLS_PROTOCOL_VERSION + 1, SCHEMA_VERSION),
    },
  }
  const otherSchema = {
    connection: {
      status: 'connected' as const,
      compatibility: compatibilityOf(DEVTOOLS_PROTOCOL_VERSION, SCHEMA_VERSION + 1),
    },
  }

  it('says the app is not connected yet on every panel before hello, with one step', () => {
    for (const panel of PANEL_META) {
      expect(emptyState(panel.id, waiting)).toBe(WAITING_STATE)
    }
    expect(WAITING_STATE.step).toMatch(/wear dev/)
  })

  it('says what appears in each panel and one next step once connected', () => {
    for (const panel of PANEL_META) {
      const state = emptyState(panel.id, connected)
      expect(state.title).toMatch(/appears? here|appear here/)
      expect(state.step.length).toBeGreaterThan(0)
      // Short and active: one sentence each, no apologies.
      expect(state.title.split('. ')).toHaveLength(1)
      expect(`${state.title} ${state.step}`).not.toMatch(/sorry|unfortunately|oops/i)
    }
    expect(emptyState('tree', connected).refresh).toBe(true)
    expect(emptyState('activity', connected).refresh).toBeUndefined()
  })

  it('gives every panel the message of another developer-tools protocol, and refuses commands', () => {
    const message = otherTools.connection.compatibility.ok
      ? ''
      : otherTools.connection.compatibility.message
    expect(message).toMatch(
      /^This app speaks developer-tools protocol \d+; these tools speak \d+\./,
    )
    for (const panel of PANEL_META) {
      expect(emptyState(panel.id, otherTools)).toEqual({
        title: 'These tools cannot read this app.',
        step: message,
      })
    }
    expect(commandsAllowed(otherTools)).toBe(false)
    expect(treeShown(otherTools)).toBe(false)
  })

  it('gives only the Screen panel the message of another schema, and still allows commands', () => {
    const message = otherSchema.connection.compatibility.ok
      ? ''
      : otherSchema.connection.compatibility.message
    expect(message).toBe(
      `This app renders schema version ${SCHEMA_VERSION + 1}; these tools read ${SCHEMA_VERSION}. The tree and the preview are not shown.`,
    )
    expect(emptyState('tree', otherSchema)).toEqual({
      title: 'The screen tree is not shown.',
      step: message,
    })
    for (const panel of PANEL_META.filter(item => item.id !== 'tree')) {
      expect(emptyState(panel.id, otherSchema)).toBe(emptyState(panel.id, connected))
    }
    expect(commandsAllowed(otherSchema)).toBe(true)
    expect(treeShown(otherSchema)).toBe(false)
    expect(commandsAllowed(connected)).toBe(true)
    expect(treeShown(connected)).toBe(true)
  })
})
