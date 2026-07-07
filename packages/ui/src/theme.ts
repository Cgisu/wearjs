import type { GlanceTheme } from './schema/nodes'

/**
 * The app theme, sent with every render so both renderers resolve semantic
 * colors to the app's palette. Set once at startup (or change at runtime to
 * re-theme). Unset colors fall back to each renderer's brand defaults.
 */
let current: GlanceTheme | undefined

/** Override the semantic palette for this app. */
export function defineTheme(theme: GlanceTheme): void {
  current = theme
}

/** The current theme, or undefined when none is set. */
export function currentTheme(): GlanceTheme | undefined {
  return current
}

/** Clear the theme (tests). */
export function resetTheme(): void {
  current = undefined
}
