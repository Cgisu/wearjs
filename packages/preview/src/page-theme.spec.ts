import {
  HOST_THEME_MESSAGE,
  hostThemeFromMessage,
  pageThemeAttributes,
  resolvePageScheme,
} from './page-theme'
import {
  HOST_THEME_MESSAGE as RELAY_MESSAGE,
  THEME_KINDS,
} from '../../vscode-extension/src/webview'

describe('host theme messages', () => {
  it('maps the theme kinds of an editor webview', () => {
    const scheme = (theme: string) => hostThemeFromMessage({ type: HOST_THEME_MESSAGE, theme })
    expect(scheme('vscode-light')).toBe('light')
    expect(scheme('vscode-dark')).toBe('dark')
    expect(scheme('vscode-high-contrast')).toBe('high-contrast')
    expect(scheme('vscode-high-contrast-light')).toBe('high-contrast-light')
  })

  it('takes scheme names as they are', () => {
    for (const theme of ['light', 'dark', 'high-contrast', 'high-contrast-light']) {
      expect(hostThemeFromMessage({ type: 'wear-host-theme', theme })).toBe(theme)
    }
  })

  it('understands every message the editor panel relays', () => {
    // The relay lives in the editor extension; the two sides share only this shape.
    expect(RELAY_MESSAGE).toBe(HOST_THEME_MESSAGE)
    for (const theme of THEME_KINDS) {
      expect(hostThemeFromMessage({ type: RELAY_MESSAGE, theme })).not.toBeNull()
    }
  })

  it('ignores other messages and unknown themes', () => {
    expect(hostThemeFromMessage(null)).toBeNull()
    expect(hostThemeFromMessage('vscode-dark')).toBeNull()
    expect(hostThemeFromMessage({ type: 'other', theme: 'dark' })).toBeNull()
    expect(hostThemeFromMessage({ type: HOST_THEME_MESSAGE, theme: 'sepia' })).toBeNull()
    expect(hostThemeFromMessage({ type: HOST_THEME_MESSAGE, theme: 'constructor' })).toBeNull()
    expect(hostThemeFromMessage({ type: HOST_THEME_MESSAGE })).toBeNull()
  })
})

describe('page scheme', () => {
  it("follows the system until a host sends its theme, then the host's", () => {
    expect(resolvePageScheme(null, { dark: false, moreContrast: false })).toBe('light')
    expect(resolvePageScheme(null, { dark: true, moreContrast: false })).toBe('dark')
    expect(resolvePageScheme(null, { dark: true, moreContrast: true })).toBe('high-contrast')
    expect(resolvePageScheme(null, { dark: false, moreContrast: true })).toBe('high-contrast-light')
    expect(resolvePageScheme('light', { dark: true, moreContrast: true })).toBe('light')
  })

  it('splits a scheme into light or dark and the contrast level', () => {
    expect(pageThemeAttributes('light')).toEqual({ scheme: 'light', contrast: 'normal' })
    expect(pageThemeAttributes('dark')).toEqual({ scheme: 'dark', contrast: 'normal' })
    expect(pageThemeAttributes('high-contrast')).toEqual({ scheme: 'dark', contrast: 'more' })
    expect(pageThemeAttributes('high-contrast-light')).toEqual({
      scheme: 'light',
      contrast: 'more',
    })
  })
})
