import * as vscode from 'vscode'
import {
  isCapabilityNode,
  isPlatformNode,
  PROJECT_CONTEXT,
  ProjectTreeProvider,
} from './projecttree'
import type { ProjectModel, ProjectNode } from './projecttree'

const model: ProjectModel = {
  platforms: [
    { platform: 'watchos', state: 'synced' },
    { platform: 'wearos', state: 'not-added' },
  ],
  capabilities: {
    ok: true,
    capabilities: [
      {
        name: 'haptics',
        description: 'Vibration.',
        default: true,
        on: true,
        explicit: false,
        invalid: false,
      },
      {
        name: 'health',
        description: 'Heart rate.',
        default: false,
        on: true,
        explicit: true,
        invalid: false,
      },
      {
        name: 'speech',
        description: 'Speech.',
        default: false,
        on: false,
        explicit: false,
        invalid: true,
      },
    ],
  },
}

const items = (provider: ProjectTreeProvider, parent?: ProjectNode) =>
  provider.getChildren(parent).map(node => ({ node, item: provider.getTreeItem(node) }))

describe('ProjectTreeProvider', () => {
  it('has no items without a model, so the welcome text shows', () => {
    expect(new ProjectTreeProvider().getChildren()).toEqual([])
  })

  it('lists the platforms with their state and the actions their menus match', () => {
    const provider = new ProjectTreeProvider()
    provider.setModel(model)
    const [platforms, capabilities] = items(provider)
    expect(platforms.item.label).toBe('Platforms')
    expect(platforms.item.contextValue).toBe(PROJECT_CONTEXT.platforms)
    expect(capabilities.item.label).toBe('Capabilities')
    expect(capabilities.item.description).toBe('2 on')
    const [watchos, wearos] = items(provider, platforms.node)
    expect([watchos.item.label, watchos.item.description]).toEqual(['Apple watchOS', 'synced'])
    expect(watchos.item.contextValue).toBe(PROJECT_CONTEXT.platform)
    expect([wearos.item.label, wearos.item.description]).toEqual(['Google Wear OS', 'not added'])
    expect(wearos.item.contextValue).toBe(PROJECT_CONTEXT.missingPlatform)
    expect(wearos.item.tooltip).toContain('platforms/wearos')
    expect(isPlatformNode(wearos.node)).toBe(true)
  })

  it('shows the capabilities as checkboxes', () => {
    const provider = new ProjectTreeProvider()
    provider.setModel(model)
    const [, capabilities] = provider.getChildren()
    const [haptics, health, speech] = items(provider, capabilities)
    expect(haptics.item.checkboxState).toBe(vscode.TreeItemCheckboxState.Checked)
    expect(haptics.item.description).toBe('default')
    expect(haptics.item.accessibilityInformation?.label).toBe('haptics, on, default')
    expect(health.item.description).toBeUndefined()
    expect((health.item.tooltip as vscode.MarkdownString).value).toBe('Heart rate.')
    expect(speech.item.checkboxState).toBe(vscode.TreeItemCheckboxState.Unchecked)
    expect(speech.item.description).toBe('not true or false')
    expect(isCapabilityNode(speech.node)).toBe(true)
    expect(provider.getChildren(speech.node)).toEqual([])
  })

  it('shows why the capabilities cannot be read', () => {
    const provider = new ProjectTreeProvider()
    provider.setModel({ ...model, capabilities: { ok: false, reason: 'Not JSON.' } })
    const [, capabilities] = provider.getChildren()
    expect(provider.getTreeItem(capabilities).description).toBeUndefined()
    expect(items(provider, capabilities).map(({ item }) => item.label)).toEqual(['Not JSON.'])
  })
})
