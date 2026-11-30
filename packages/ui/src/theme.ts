import type { GlanceTheme } from './schema/nodes'

/**
 * The app theme, sent with every render so both renderers resolve semantic
 * colors to the app's palette. Set once at startup (or change at runtime to
 * re-theme). Unset colors fall back to each renderer's brand defaults.
 */
let current: GlanceTheme | undefined
const listeners = new Set<() => void>()

const notify = (): void => {
  for (const listener of Array.from(listeners)) {
    listener()
  }
}

// Accepts #RRGGBB, RRGGBB and #RGB; returns lowercase #rrggbb.
const normalizeColor = (key: string, value: unknown): string => {
  const match = typeof value === 'string' ? /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(value) : null
  if (!match) {
    throw new Error(
      `defineTheme: "${key}" must be a hex color like #RRGGBB, RRGGBB or #RGB, got ${JSON.stringify(value)}`,
    )
  }
  let hex = match[1].toLowerCase()
  if (hex.length === 3) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2]
  }
  return `#${hex}`
}

/**
 * Override the semantic palette for this app. Colors are validated and
 * normalized to lowercase `#rrggbb`; running apps re-render with the new theme.
 */
export function defineTheme(theme: GlanceTheme): void {
  const normalized: Record<string, string> = {}
  for (const key of Object.keys(theme)) {
    const value = (theme as Record<string, unknown>)[key]
    if (value !== undefined) {
      normalized[key] = normalizeColor(key, value)
    }
  }
  current = normalized as GlanceTheme
  notify()
}

/** The current theme, or undefined when none is set. */
export function currentTheme(): GlanceTheme | undefined {
  return current
}

/** Subscribe to theme changes; returns an unsubscribe. */
export function onThemeChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Clear the theme (tests). */
export function resetTheme(): void {
  current = undefined
  notify()
}
