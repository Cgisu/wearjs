import {
  defaultStage,
  readStage,
  stageKey,
  stageKeySize,
  stageSize,
  STAGE_HIDDEN_KEY,
} from './page-layout'

const beside = { total: 1360, stacked: false, comparing: false }
const stacked = { total: 760, stacked: true, comparing: false }

describe('the stage of the page', () => {
  it('starts at a size that fits the watch, wider for two of them', () => {
    expect(stageSize(undefined, beside)).toBe(defaultStage(beside))
    expect(defaultStage({ ...beside, comparing: true })).toBeGreaterThan(defaultStage(beside))
    expect(stageSize(undefined, stacked)).toBe(defaultStage(stacked))
  })

  it('takes the size the divider is moved to, and leaves room for both parts', () => {
    expect(stageSize(500, beside)).toBe(500)
    expect(stageSize(10, beside)).toBe(240)
    expect(stageSize(5000, beside)).toBe(1360 - 340)
    expect(stageSize(5000, stacked)).toBe(760 - 200)
  })

  it('shares a window that is too small for both', () => {
    const size = stageSize(400, { total: 400, stacked: false, comparing: false })
    expect(size).toBeGreaterThan(0)
    expect(size).toBeLessThan(400)
    expect(stageSize(400, { total: 0, stacked: true, comparing: false })).toBe(0)
  })

  it('keeps a size for each layout', () => {
    const keys = [beside, stacked, { ...beside, comparing: true }].map(stageKey)
    expect(new Set([...keys, STAGE_HIDDEN_KEY]).size).toBe(4)
    expect(readStage('412')).toBe(412)
    for (const text of [null, '', 'wide', '-3', '0', 'NaN']) {
      expect(readStage(text)).toBeUndefined()
    }
  })

  it('moves with the arrow keys, Home and End', () => {
    expect(stageKeySize('ArrowLeft', 300)).toBeLessThan(300)
    expect(stageKeySize('ArrowDown', 300)).toBeGreaterThan(300)
    expect(stageSize(stageKeySize('Home', 300), beside)).toBe(240)
    expect(stageSize(stageKeySize('End', 300), beside)).toBe(1020)
    expect(stageKeySize('Tab', 300)).toBeUndefined()
  })
})
