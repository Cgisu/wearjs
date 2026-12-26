import { activityProblems } from './activity'
import { performanceWarnings } from './performance'
import { DEFAULT_THRESHOLDS } from './thresholds'
import type { Thresholds } from './thresholds'
import type { SessionSnapshot } from './types'

/** What the shell needs to know about a tab besides its component. */
export interface PanelMeta {
  /** Stable id, used to remember the active tab. */
  readonly id: string
  readonly title: string
  /** A count or short text shown beside the title; hidden when undefined, 0 or empty. */
  readonly badge?: (
    snapshot: SessionSnapshot,
    thresholds: Thresholds,
  ) => number | string | undefined
  /** Colour of the badge. Default `error`. */
  readonly badgeTone?: 'error' | 'warn'
}

/** The tabs the inspector ships with, in order. The UI attaches a component to each id. */
export const PANEL_META = [
  { id: 'activity', title: 'Activity', badge: activityProblems },
  { id: 'tree', title: 'Screen' },
  { id: 'state', title: 'State' },
  { id: 'navigation', title: 'Navigation' },
  {
    id: 'simulate',
    title: 'Simulate',
    // The answers that still wait for a call.
    badge: snapshot => snapshot.answers.active.length,
    badgeTone: 'warn',
  },
  {
    id: 'performance',
    title: 'Performance',
    badge: (snapshot, thresholds = DEFAULT_THRESHOLDS) =>
      performanceWarnings(snapshot, thresholds).length,
    badgeTone: 'warn',
  },
] as const satisfies readonly PanelMeta[]

export type PanelId = (typeof PANEL_META)[number]['id']
