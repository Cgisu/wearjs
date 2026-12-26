import { clampSplit, splitKey, storedSplit } from './split'

describe('clampSplit', () => {
  const limits = { total: 1000, min: [200, 300] } as const

  it('keeps a position both panes have room for', () => {
    expect(clampSplit(50, limits)).toBe(50)
  })

  it('stops at the least size of each pane', () => {
    expect(clampSplit(5, limits)).toBe(20)
    expect(clampSplit(95, limits)).toBe(70)
  })

  it('shares too little room in the ratio of the least sizes', () => {
    expect(clampSplit(90, { total: 250, min: [200, 300] })).toBe(40)
    expect(clampSplit(90, { total: 100, min: [0, 0] })).toBe(90)
  })

  it('answers with a usable position for no size or no number', () => {
    expect(clampSplit(120, { total: 0, min: [200, 300] })).toBe(100)
    expect(clampSplit(NaN, limits)).toBe(50)
  })
})

describe('splitKey', () => {
  it('moves by keys and leaves other keys alone', () => {
    expect(splitKey('ArrowLeft', 50)).toBe(48)
    expect(splitKey('ArrowDown', 50)).toBe(52)
    expect(splitKey('PageDown', 50)).toBe(60)
    expect(splitKey('Home', 50)).toBe(0)
    expect(splitKey('End', 50)).toBe(100)
    expect(splitKey('Tab', 50)).toBeUndefined()
  })
})

describe('storedSplit', () => {
  it('reads a position and falls back for anything else', () => {
    expect(storedSplit('42.5', 60)).toBe(42.5)
    for (const text of [null, undefined, '', 'wide', '140', '-1']) {
      expect(storedSplit(text, 60)).toBe(60)
    }
  })
})
