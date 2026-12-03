import { currentTheme, defineTheme, onThemeChange, resetTheme } from './theme'

afterEach(() => resetTheme())

describe('defineTheme', () => {
  it('normalizes #RRGGBB, RRGGBB and #RGB to lowercase #rrggbb', () => {
    defineTheme({ accent: '#FF8800', positive: '00AA55', warning: '#fa0', muted: 'ABC' })
    expect(currentTheme()).toEqual({
      accent: '#ff8800',
      positive: '#00aa55',
      warning: '#ffaa00',
      muted: '#aabbcc',
    })
  })

  it.each(['red', '#12345', '#1234567', '#GGGGGG', '', '#12', 'rgb(1,2,3)'])(
    'rejects %p and names the key',
    bad => {
      expect(() => defineTheme({ critical: bad })).toThrow(/"critical"/)
      expect(currentTheme()).toBeUndefined()
    },
  )

  it('rejects non-string values', () => {
    expect(() => defineTheme({ accent: 0xff0000 as unknown as string })).toThrow(/"accent"/)
  })

  it('does not apply any color when one is invalid', () => {
    defineTheme({ accent: '#111111' })
    expect(() => defineTheme({ accent: '#222222', muted: 'nope' })).toThrow(/"muted"/)
    expect(currentTheme()).toEqual({ accent: '#111111' })
  })

  it('notifies subscribers until they unsubscribe', () => {
    const listener = jest.fn()
    const off = onThemeChange(listener)
    defineTheme({ accent: '#000' })
    expect(listener).toHaveBeenCalledTimes(1)
    off()
    defineTheme({ accent: '#fff' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('notifies every subscriber when one throws, then throws the first error', () => {
    const seen: string[] = []
    const offs = [
      onThemeChange(() => {
        seen.push('first')
        throw new Error('first failed')
      }),
      onThemeChange(() => seen.push('second')),
    ]
    try {
      expect(() => defineTheme({ accent: '#123456' })).toThrow('first failed')
      expect(seen).toEqual(['first', 'second'])
      expect(currentTheme()).toEqual({ accent: '#123456' })
    } finally {
      offs.forEach(off => off())
    }
  })
})
