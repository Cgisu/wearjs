import * as vscode from 'vscode'
import type { Platform } from './cli'
import type { CapabilityRead, CapabilityState } from './capabilities'
import { PLATFORM_STATE_TEXT, PLATFORM_TITLE } from './platformstate'
import type { PlatformState } from './platformstate'

export const PROJECT_VIEW_ID = 'wear.project'

/** The `viewItem` values the menus in package.json match. */
export const PROJECT_CONTEXT = {
  platforms: 'wearPlatforms',
  platform: 'wearPlatform',
  missingPlatform: 'wearPlatformMissing',
  capability: 'wearCapability',
} as const

export interface ProjectModel {
  platforms: { platform: Platform; state: PlatformState }[]
  capabilities: CapabilityRead
}

export type ProjectNode =
  | { kind: 'platforms' }
  | { kind: 'platform'; platform: Platform; state: PlatformState }
  | { kind: 'capabilities' }
  | { kind: 'capability'; capability: CapabilityState }
  | { kind: 'message'; text: string }

export const isPlatformNode = (
  value: unknown,
): value is Extract<ProjectNode, { kind: 'platform' }> =>
  typeof value === 'object' && value !== null && (value as ProjectNode).kind === 'platform'

export const isCapabilityNode = (
  value: unknown,
): value is Extract<ProjectNode, { kind: 'capability' }> =>
  typeof value === 'object' && value !== null && (value as ProjectNode).kind === 'capability'

/**
 * The Wear Project view: the platforms with what can be told about their sync
 * state, and the capabilities of `wear.config.json` as checkboxes. Without a
 * model (no project, no CLI) it has no items, so the welcome text shows.
 */
export class ProjectTreeProvider implements vscode.TreeDataProvider<ProjectNode> {
  private readonly changed = new vscode.EventEmitter<ProjectNode | undefined>()
  readonly onDidChangeTreeData = this.changed.event
  private model: ProjectModel | undefined

  setModel(model: ProjectModel | undefined): void {
    this.model = model
    this.changed.fire(undefined)
  }

  getChildren(element?: ProjectNode): ProjectNode[] {
    const { model } = this
    if (!model) {
      return []
    }
    if (!element) {
      return [{ kind: 'platforms' }, { kind: 'capabilities' }]
    }
    if (element.kind === 'platforms') {
      return model.platforms.map(({ platform, state }) => ({ kind: 'platform', platform, state }))
    }
    if (element.kind === 'capabilities') {
      return model.capabilities.ok
        ? model.capabilities.capabilities.map(capability => ({ kind: 'capability', capability }))
        : [{ kind: 'message', text: model.capabilities.reason }]
    }
    return []
  }

  getTreeItem(node: ProjectNode): vscode.TreeItem {
    switch (node.kind) {
      case 'platforms': {
        const item = new vscode.TreeItem('Platforms', vscode.TreeItemCollapsibleState.Expanded)
        item.contextValue = PROJECT_CONTEXT.platforms
        item.iconPath = new vscode.ThemeIcon('device-mobile')
        item.id = 'platforms'
        return item
      }
      case 'platform': {
        const text = PLATFORM_STATE_TEXT[node.state]
        const item = new vscode.TreeItem(PLATFORM_TITLE[node.platform])
        item.description = text.label
        item.tooltip = text.tooltip.replace('{name}', node.platform)
        item.iconPath = new vscode.ThemeIcon(
          node.state === 'not-added' ? 'circle-outline' : 'watch',
        )
        item.contextValue =
          node.state === 'not-added' ? PROJECT_CONTEXT.missingPlatform : PROJECT_CONTEXT.platform
        item.id = `platform:${node.platform}`
        return item
      }
      case 'capabilities': {
        const item = new vscode.TreeItem('Capabilities', vscode.TreeItemCollapsibleState.Expanded)
        const read = this.model?.capabilities
        if (read?.ok) {
          item.description = `${read.capabilities.filter(capability => capability.on).length} on`
        }
        item.iconPath = new vscode.ThemeIcon('extensions')
        item.id = 'capabilities'
        return item
      }
      case 'capability': {
        const { capability } = node
        const item = new vscode.TreeItem(capability.name)
        item.checkboxState = capability.on
          ? vscode.TreeItemCheckboxState.Checked
          : vscode.TreeItemCheckboxState.Unchecked
        item.description = capability.invalid
          ? 'not true or false'
          : capability.explicit
            ? undefined
            : 'default'
        item.tooltip = new vscode.MarkdownString(capability.description)
        item.accessibilityInformation = {
          label: `${capability.name}, ${capability.on ? 'on' : 'off'}${capability.explicit ? '' : ', default'}`,
        }
        item.contextValue = PROJECT_CONTEXT.capability
        item.id = `capability:${capability.name}`
        return item
      }
      case 'message': {
        const item = new vscode.TreeItem(node.text)
        item.iconPath = new vscode.ThemeIcon('warning')
        item.tooltip = node.text
        return item
      }
    }
  }
}
