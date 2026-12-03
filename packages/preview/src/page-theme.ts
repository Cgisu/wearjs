// The preview page's colour scheme: the system's, or the one an embedding
// host (an editor's webview) posts to the page. No DOM access here.

/**
 * `high-contrast` is a dark high-contrast theme, `high-contrast-light` a
 * light one. The same names as the inspector's `ColorScheme`.
 */
export type PageColorScheme = 'light' | 'dark' | 'high-contrast' | 'high-contrast-light'

/** `type` of the message a host frame posts to the embedded page with its theme. */
export const HOST_THEME_MESSAGE = 'wear-host-theme'

/**
 * Accepted `theme` values: a scheme name, or the theme kind an editor webview
 * carries on its body (`data-vscode-theme-kind`, one of the `vscode-*` classes):
 * code.visualstudio.com/api/extension-guides/webview#theming-webview-content
 */
const THEMES: Readonly<Record<string, PageColorScheme>> = {
  light: 'light',
  dark: 'dark',
  'high-contrast': 'high-contrast',
  'high-contrast-light': 'high-contrast-light',
  'vscode-light': 'light',
  'vscode-dark': 'dark',
  'vscode-high-contrast': 'high-contrast',
  'vscode-high-contrast-light': 'high-contrast-light',
}

/**
 * The scheme in a host theme message, `{ type: 'wear-host-theme', theme }`;
 * null for any other message or an unknown theme.
 */
export const hostThemeFromMessage = (data: unknown): PageColorScheme | null => {
  if (typeof data !== 'object' || data === null) {
    return null
  }
  const message = data as { type?: unknown; theme?: unknown }
  if (message.type !== HOST_THEME_MESSAGE || typeof message.theme !== 'string') {
    return null
  }
  return Object.prototype.hasOwnProperty.call(THEMES, message.theme) ? THEMES[message.theme] : null
}

/** The scheme in effect: the host's once it sent one, the system's before. */
export const resolvePageScheme = (
  host: PageColorScheme | null,
  system: { dark: boolean; moreContrast: boolean },
): PageColorScheme =>
  host ??
  (system.moreContrast
    ? system.dark
      ? 'high-contrast'
      : 'high-contrast-light'
    : system.dark
      ? 'dark'
      : 'light')

/** The attributes the page stylesheet selects on. */
export const pageThemeAttributes = (
  scheme: PageColorScheme,
): { scheme: 'light' | 'dark'; contrast: 'normal' | 'more' } => ({
  scheme: scheme === 'dark' || scheme === 'high-contrast' ? 'dark' : 'light',
  contrast: scheme === 'high-contrast' || scheme === 'high-contrast-light' ? 'more' : 'normal',
})
