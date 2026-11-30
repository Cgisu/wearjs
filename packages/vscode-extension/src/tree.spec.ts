import * as vscode from 'vscode'
import { DEVICE_CONTEXT, DeviceTreeProvider, isDeviceNode } from './tree'
import type { TreeNode } from './tree'
import type { Target } from './cli'

const device = (over: Partial<Target> = {}): Target => ({
  platform: 'watchos',
  name: 'Series 10',
  kind: 'simulator',
  state: 'ready',
  id: 'A',
  ...over,
})
const label = (provider: DeviceTreeProvider, node: TreeNode): string =>
  String(provider.getTreeItem(node).label)

describe('DeviceTreeProvider', () => {
  it('lists devices grouped by platform with kind and readiness', () => {
    const provider = new DeviceTreeProvider()
    provider.setState({
      kind: 'devices',
      devices: [
        device(),
        device({
          id: 'W',
          platform: 'wearos',
          name: 'Pixel Watch',
          kind: 'physical',
          state: 'offline',
        }),
      ],
    })
    const groups = provider.getChildren()
    expect(groups.map(group => label(provider, group))).toEqual(['Apple watchOS', 'Google Wear OS'])
    expect(provider.getTreeItem(groups[0]).collapsibleState).toBe(
      vscode.TreeItemCollapsibleState.Expanded,
    )
    const [ios] = provider.getChildren(groups[0])
    const item = provider.getTreeItem(ios)
    expect(item.label).toBe('Series 10')
    expect(item.description).toBe('simulator · ready')
    expect(item.contextValue).toBe(DEVICE_CONTEXT)
    const [android] = provider.getChildren(groups[1])
    expect(provider.getTreeItem(android).description).toBe('physical · offline')
    expect((provider.getTreeItem(android).iconPath as vscode.ThemeIcon).id).toBe('warning')
    expect(provider.getChildren(ios)).toEqual([])
  })

  it('marks the selected target', () => {
    const provider = new DeviceTreeProvider()
    provider.setState({ kind: 'devices', devices: [device()] })
    provider.setSelected(device())
    const [group] = provider.getChildren()
    const [node] = provider.getChildren(group)
    expect(provider.getTreeItem(node).description).toBe('simulator · ready · target')
  })

  it('shows one message for an error, an empty list and loading', () => {
    const provider = new DeviceTreeProvider()
    expect(provider.getChildren().map(node => label(provider, node))).toEqual([
      'Looking for devices...',
    ])
    provider.setState({ kind: 'error', message: 'Could not start the wear CLI (ENOENT).' })
    const [error] = provider.getChildren()
    expect(provider.getChildren()).toHaveLength(1)
    expect(label(provider, error)).toBe('Could not start the wear CLI (ENOENT).')
    expect((provider.getTreeItem(error).iconPath as vscode.ThemeIcon).id).toBe('error')
    expect(provider.getTreeItem(error).contextValue).toBeUndefined()
    provider.setState({ kind: 'devices', devices: [] })
    expect(provider.getChildren()).toHaveLength(1)
    expect(label(provider, provider.getChildren()[0])).toContain(
      'No watches, simulators or emulators',
    )
  })

  it('recognises a device node among command arguments', () => {
    expect(isDeviceNode({ kind: 'device', device: device() })).toBe(true)
    expect(isDeviceNode(undefined)).toBe(false)
    expect(isDeviceNode({ kind: 'group' })).toBe(false)
  })
})
