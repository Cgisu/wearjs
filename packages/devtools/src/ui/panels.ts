import type { Component } from 'vue'
import type { SessionSnapshot } from '../model'
import ConsolePanel from './ConsolePanel.vue'
import TreePanel from './TreePanel.vue'

/**
 * One tab of the inspector. A panel reads what it needs from `useDevtools()`;
 * it receives no props.
 */
export interface PanelDefinition {
  /** Stable id, used to remember the active tab. */
  id: string
  title: string
  component: Component
  /** A count or short text shown beside the title; hidden when undefined or 0. */
  badge?: (snapshot: SessionSnapshot) => number | string | undefined
}

/**
 * The panels the inspector ships with, in tab order. Adding a panel means
 * adding its component and one entry here.
 */
export const defaultPanels: readonly PanelDefinition[] = [
  { id: 'tree', title: 'Tree', component: TreePanel },
  {
    id: 'console',
    title: 'Console',
    component: ConsolePanel,
    badge: snapshot => snapshot.console.errors,
  },
]
