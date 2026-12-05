import { bridgeErrorCount } from './bridge'
import { performanceWarnings } from './performance'
import { requestFailureCount } from './requests'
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
  { id: 'tree', title: 'Tree' },
  { id: 'state', title: 'State' },
  { id: 'navigation', title: 'Navigation' },
  {
    id: 'bridge',
    title: 'Bridge',
    badge: snapshot => bridgeErrorCount(snapshot.bridge.calls),
  },
  {
    id: 'requests',
    title: 'Requests',
    badge: snapshot => requestFailureCount(snapshot.requests.entries),
  },
  {
    id: 'console',
    title: 'Console',
    badge: snapshot => snapshot.console.errors,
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
