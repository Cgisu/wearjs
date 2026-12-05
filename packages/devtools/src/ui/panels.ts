import type { Component } from 'vue'
import { PANEL_META } from '../model'
import type { PanelId, PanelMeta } from '../model'
import BridgePanel from './BridgePanel.vue'
import ConsolePanel from './ConsolePanel.vue'
import NavigationPanel from './NavigationPanel.vue'
import PerformancePanel from './PerformancePanel.vue'
import RequestsPanel from './RequestsPanel.vue'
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
  tree: TreePanel,
  state: StatePanel,
  navigation: NavigationPanel,
  bridge: BridgePanel,
  requests: RequestsPanel,
  console: ConsolePanel,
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
