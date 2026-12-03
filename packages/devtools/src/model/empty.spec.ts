import { emptyState, WAITING_STATE } from './empty'
import { PANEL_META } from './panels'

describe('empty states', () => {
  const connected = { connection: { status: 'connected' as const } }
  const waiting = { connection: { status: 'waiting' as const } }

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
    expect(emptyState('console', connected).refresh).toBeUndefined()
  })
})
