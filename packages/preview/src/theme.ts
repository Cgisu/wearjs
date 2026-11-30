import type { GlanceTheme } from '@wearjs/ui'

/** Brand defaults, identical to the ones the native renderers fall back to. */
export const DEFAULT_THEME: Required<GlanceTheme> = {
  accent: '#4df08c',
  positive: '#4df08c',
  warning: '#f0be3c',
  critical: '#f0645a',
  muted: '#9a9aa2',
}

const HEX = /^#?([0-9a-fA-F]{6})$/

/**
 * CSS custom properties for the semantic palette. A theme entry that is not a
 * six-digit hex string is ignored, the same way the native parsers ignore it.
 */
export const themeVariables = (theme: GlanceTheme | undefined): Record<string, string> => {
  const vars: Record<string, string> = {}
  for (const name of Object.keys(DEFAULT_THEME) as (keyof GlanceTheme)[]) {
    const match = HEX.exec(String(theme?.[name] ?? ''))
    vars[`--wear-${name}`] = match ? `#${match[1].toLowerCase()}` : DEFAULT_THEME[name]
  }
  return vars
}
