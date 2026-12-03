import * as vscode from 'vscode'
import { deviceDescription, groupDevices, isReady } from './devices'
import type { DeviceGroup } from './devices'
import type { Target } from './cli'
import { PLATFORM_TITLE } from './platformstate'

export const DEVICES_VIEW_ID = 'wear.devices'
/** The `viewItem` the menus in package.json match to offer Select Target. */
export const DEVICE_CONTEXT = 'wearDevice'

/** What the view shows: a list, a failure message, or nothing yet. */
/** `none` shows no items, so the view's welcome text (no project, no CLI) appears instead. */
export type DevicesState =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'devices'; devices: Target[] }

export type TreeNode =
  | { kind: 'group'; group: DeviceGroup }
  | { kind: 'device'; device: Target }
  | { kind: 'message'; text: string; error: boolean }

export const isDeviceNode = (value: unknown): value is Extract<TreeNode, { kind: 'device' }> =>
  typeof value === 'object' && value !== null && (value as TreeNode).kind === 'device'

export class DeviceTreeProvider implements vscode.TreeDataProvider<TreeNode> {
  private readonly changed = new vscode.EventEmitter<TreeNode | undefined>()
  readonly onDidChangeTreeData = this.changed.event
  private state: DevicesState = { kind: 'loading' }
  private selectedId: string | undefined

  setState(state: DevicesState): void {
    this.state = state
    this.changed.fire(undefined)
  }

  /** Mark the selected target (by platform and id) so the view can show it. */
  setSelected(target: Target | undefined): void {
    this.selectedId = target ? `${target.platform}:${target.id}` : undefined
    this.changed.fire(undefined)
  }

  getChildren(element?: TreeNode): TreeNode[] {
    if (!element) {
      switch (this.state.kind) {
        case 'none':
          return []
        case 'loading':
          return [{ kind: 'message', text: 'Looking for devices...', error: false }]
        case 'error':
          return [{ kind: 'message', text: this.state.message, error: true }]
        case 'devices':
          return this.state.devices.length === 0
            ? [
                {
                  kind: 'message',
                  text: 'No watches, simulators or emulators found. Run wear.js: Doctor to check the toolchains.',
                  error: false,
                },
              ]
            : groupDevices(this.state.devices).map(group => ({ kind: 'group', group }))
      }
    }
    return element.kind === 'group'
      ? element.group.devices.map(device => ({ kind: 'device', device }))
      : []
  }

  getTreeItem(node: TreeNode): vscode.TreeItem {
    if (node.kind === 'message') {
      const item = new vscode.TreeItem(node.text, vscode.TreeItemCollapsibleState.None)
      item.iconPath = new vscode.ThemeIcon(node.error ? 'error' : 'info')
      item.tooltip = node.text
      return item
    }
    if (node.kind === 'group') {
      const item = new vscode.TreeItem(
        PLATFORM_TITLE[node.group.platform],
        vscode.TreeItemCollapsibleState.Expanded,
      )
      item.iconPath = new vscode.ThemeIcon('watch')
      item.description = String(node.group.devices.length)
      return item
    }
    const { device } = node
    const item = new vscode.TreeItem(device.name, vscode.TreeItemCollapsibleState.None)
    const selected = this.selectedId === `${device.platform}:${device.id}`
    item.description = `${deviceDescription(device)}${selected ? ' · target' : ''}`
    item.tooltip = `${device.name}\n${device.platform} ${device.kind}, ${device.state}\n${device.id}`
    item.iconPath = new vscode.ThemeIcon(
      selected ? 'check' : isReady(device) ? 'circle-filled' : 'warning',
    )
    item.contextValue = DEVICE_CONTEXT
    item.id = `${device.platform}:${device.id}`
    return item
  }
}
