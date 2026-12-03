/**
 * The colour scheme a host asks for. `high-contrast` is a dark high-contrast
 * theme and `high-contrast-light` a light one, as editors name them.
 */
export type ColorScheme = 'light' | 'dark' | 'high-contrast' | 'high-contrast-light'

/** The two axes the stylesheet selects on: light or dark, and normal or more contrast. */
export interface ThemeAttributes {
  readonly scheme: 'light' | 'dark'
  readonly contrast: 'normal' | 'more'
}

const SCHEMES: readonly string[] = ['light', 'dark', 'high-contrast', 'high-contrast-light']

export const isColorScheme = (value: unknown): value is ColorScheme =>
  typeof value === 'string' && SCHEMES.includes(value)

/** What the system reports through `prefers-color-scheme` and `prefers-contrast`. */
export interface SystemPreference {
  readonly dark: boolean
  readonly moreContrast?: boolean
}

/**
 * The scheme in effect: the host's when it sets one, otherwise the system's.
 * A host value that is not a known scheme counts as not set.
 */
export function resolveColorScheme(host: unknown, system: SystemPreference): ColorScheme {
  if (isColorScheme(host)) {
    return host
  }
  if (system.moreContrast) {
    return system.dark ? 'high-contrast' : 'high-contrast-light'
  }
  return system.dark ? 'dark' : 'light'
}

/** Split a scheme into the attributes the stylesheet selects on. */
export function themeAttributes(scheme: ColorScheme): ThemeAttributes {
  switch (scheme) {
    case 'dark':
      return { scheme: 'dark', contrast: 'normal' }
    case 'high-contrast':
      return { scheme: 'dark', contrast: 'more' }
    case 'high-contrast-light':
      return { scheme: 'light', contrast: 'more' }
    default:
      return { scheme: 'light', contrast: 'normal' }
  }
}
