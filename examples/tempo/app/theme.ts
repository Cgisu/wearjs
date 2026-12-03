import { defineTheme } from '@wearjs/ui'

// The palette "Night Track". `defineTheme` replaces the whole theme, so an
// accent change passes every color again.

export type AccentId = 'lime' | 'coral' | 'sky' | 'violet'

export const ACCENTS: { id: AccentId; label: string; color: string }[] = [
  { id: 'lime', label: 'Lime', color: '#4DDC8C' },
  { id: 'coral', label: 'Coral', color: '#FF8C42' },
  { id: 'sky', label: 'Sky', color: '#5CC8FF' },
  { id: 'violet', label: 'Violet', color: '#B69CFF' },
]

const BASE = {
  positive: '#7CE0A5',
  warning: '#F0BE3C',
  critical: '#FF6B5E',
  muted: '#9AA6A0',
}

/** The accent with that id, or Lime. */
export const accentOf = (id: string): { id: AccentId; label: string; color: string } =>
  ACCENTS.filter(accent => accent.id === id)[0] ?? ACCENTS[0]

/** Apply an accent; a running app renders again with it. */
export function applyAccent(id: string): void {
  defineTheme({ accent: accentOf(id).color, ...BASE })
}

applyAccent('lime')
