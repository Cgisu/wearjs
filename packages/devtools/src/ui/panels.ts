import type { Component } from 'vue'
import { PANEL_META } from '../model'
import type { PanelId, PanelMeta } from '../model'
import ActivityPanel from './ActivityPanel.vue'
import NavigationPanel from './NavigationPanel.vue'
import PerformancePanel from './PerformancePanel.vue'
import SimulatePanel from './SimulatePanel.vue'
import StatePanel from './StatePanel.vue'
import TreePanel from './TreePanel.vue'

/**
 * One tab of the inspector. A panel reads what it needs from `useDevtools()`;
 * it receives no props.
 */
export interface PanelDefinition extends PanelMeta {
  component: Component
}

const COMPONENTS: Record<PanelId, Component> = {
  activity: ActivityPanel,
  tree: TreePanel,
  state: StatePanel,
  navigation: NavigationPanel,
  simulate: SimulatePanel,
  performance: PerformancePanel,
}

/**
 * The panels the inspector ships with, in tab order. Adding a panel means
 * adding its entry to `PANEL_META` (model) and its component to `COMPONENTS` here.
 */
export const defaultPanels: readonly PanelDefinition[] = PANEL_META.map(meta => ({
  ...meta,
  component: COMPONENTS[meta.id],
}))
