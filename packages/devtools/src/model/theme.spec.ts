import { isColorScheme, resolveColorScheme, themeAttributes } from './theme'

describe('colour scheme', () => {
  it('knows the four schemes and nothing else', () => {
    for (const scheme of ['light', 'dark', 'high-contrast', 'high-contrast-light']) {
      expect(isColorScheme(scheme)).toBe(true)
    }
    for (const other of ['default', 'vscode-dark', '', undefined, null, 1]) {
      expect(isColorScheme(other)).toBe(false)
    }
  })

  it("uses the host's scheme over the system's", () => {
    expect(resolveColorScheme('light', { dark: true, moreContrast: true })).toBe('light')
    expect(resolveColorScheme('high-contrast', { dark: false })).toBe('high-contrast')
  })

  it('follows the system without a host scheme, or with one it does not know', () => {
    expect(resolveColorScheme(undefined, { dark: false })).toBe('light')
    expect(resolveColorScheme(undefined, { dark: true })).toBe('dark')
    expect(resolveColorScheme(undefined, { dark: true, moreContrast: true })).toBe('high-contrast')
    expect(resolveColorScheme('sepia', { dark: false, moreContrast: true })).toBe(
      'high-contrast-light',
    )
  })

  it('splits a scheme into light or dark and the contrast level', () => {
    expect(themeAttributes('light')).toEqual({ scheme: 'light', contrast: 'normal' })
    expect(themeAttributes('dark')).toEqual({ scheme: 'dark', contrast: 'normal' })
    expect(themeAttributes('high-contrast')).toEqual({ scheme: 'dark', contrast: 'more' })
    expect(themeAttributes('high-contrast-light')).toEqual({ scheme: 'light', contrast: 'more' })
  })
})
