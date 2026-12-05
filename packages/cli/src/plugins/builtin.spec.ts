import * as fs from 'fs'
import * as path from 'path'
import { CONFIG_SPEC, specAt } from '../config-spec'
import { PROMPT_KEYS, PROMPT_SUBJECTS } from '../commands/doctor-config'
import {
  DEFAULT_CAPABILITIES,
  disabledPlugins,
  resolveCapabilities,
} from '../platforms/capabilities'
import {
  BUILTIN_CAPABILITIES,
  BUILTIN_PLUGINS,
  pluginCapability,
  pluginSlug,
  type BuiltinPlugin,
} from './builtin'
import { NOTIFICATIONS } from './builtin/notifications'
import { descriptorNativeFiles, entryGroup } from './contributions'
import type { WearPluginDescriptor, When } from './descriptor'
import { LIST_ORDER, type ListName } from './order'
import { pluginFilePath, readPluginFile } from './resolved'
import { workspacePlugins } from '../../test/workspace-plugins'

/**
 * The built-in descriptors are data the CLI renders project files and its
 * capability tables from. These checks hold them to the rules a descriptor
 * file will be validated against, and to the code and packages they describe.
 */

const PLUGINS_DIR = path.join(__dirname, '..', '..', '..', 'plugins')

const plugins: readonly BuiltinPlugin[] = BUILTIN_PLUGINS
const ALL_KEYS = BUILTIN_CAPABILITIES.map(capability => capability.key as string)

/** Every condition anywhere in a descriptor: the values of its `when` and `requiredWhen` keys. */
const conditions = (descriptor: WearPluginDescriptor): When[] => {
  const found: When[] = []
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit)
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        if (key === 'when' || key === 'requiredWhen') found.push(item as When)
        else visit(item)
      }
    }
  }
  visit(descriptor)
  return found
}

/** Every leaf of a condition. */
const leaves = (when: When): When[] =>
  'not' in when
    ? leaves(when.not)
    : 'all' in when
      ? when.all.flatMap(leaves)
      : 'any' in when
        ? when.any.flatMap(leaves)
        : [when]

/** The lists of a descriptor, with the entries each takes. */
const listEntries = (descriptor: WearPluginDescriptor): [ListName, readonly object[]][] => [
  ['wearosPermissions', descriptor.wearos?.permissions ?? []],
  ['wearosFeatures', descriptor.wearos?.features ?? []],
  ['wearosQueries', descriptor.wearos?.queries ?? []],
  ['wearosComponents', descriptor.wearos?.components ?? []],
  ['gradleDependencies', descriptor.wearos?.dependencies ?? []],
  ['infoPlist', descriptor.watchos?.infoPlist ?? []],
  ['backgroundModes', descriptor.watchos?.backgroundModes ?? []],
  ['entitlements', descriptor.watchos?.entitlements ?? []],
  ['privacy', descriptor.watchos?.privacy ?? []],
  ['watchosFiles', [...(descriptor.watchos?.sources ?? []), ...(descriptor.watchos?.tests ?? [])]],
  [
    'wearosFiles',
    [
      ...(descriptor.wearos?.sources ?? []),
      ...(descriptor.wearos?.tests ?? []),
      ...(descriptor.wearos?.resources ?? []),
    ],
  ],
]

describe('the built-in plugin table', () => {
  it('names each plugin, bridge name and capability key once', () => {
    const names = plugins.map(plugin => plugin.descriptor.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names).not.toContain('Ui')
    for (const name of names) expect(name).toMatch(/^[A-Z][A-Za-z0-9]{1,39}$/)
    expect(new Set(ALL_KEYS).size).toBe(ALL_KEYS.length)
    for (const plugin of plugins) expect(plugin.descriptor.descriptor).toBe(1)
  })

  it('lists exactly the plugin packages of the repository, with their folders and exports', () => {
    const folders = fs.readdirSync(PLUGINS_DIR).filter(dir => {
      const manifest = path.join(PLUGINS_DIR, dir, 'package.json')
      return fs.existsSync(manifest)
    })
    expect(plugins.map(pluginSlug).sort()).toEqual(folders.sort())
    for (const plugin of plugins) {
      const dir = path.join(PLUGINS_DIR, pluginSlug(plugin))
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
        name: string
      }
      expect(manifest.name).toBe(plugin.package)
      const index = fs.readFileSync(path.join(dir, 'src', 'index.ts'), 'utf8')
      const { api, dev } = plugin.descriptor.js
      for (const name of [api, ...(dev === undefined ? [] : [dev])]) {
        expect([
          plugin.package,
          name,
          new RegExp(`export (const|class) ${name}\\b`).test(index),
        ]).toEqual([plugin.package, name, true])
      }
    }
  })

  it('declares only defaults for haptics and storage', () => {
    expect(
      BUILTIN_CAPABILITIES.filter(capability => capability.default).map(({ key }) => key),
    ).toEqual(['haptics', 'storage'])
  })

  it('lets a capability enable only another capability of its own plugin', () => {
    for (const capability of BUILTIN_CAPABILITIES) {
      const own = capability.plugin.descriptor.capabilities.map(c => c.key as string)
      for (const key of capability.enables) {
        expect([capability.key, own.includes(key) && key !== capability.key]).toEqual([
          capability.key,
          true,
        ])
      }
    }
  })

  it('has conditions that name only what the descriptor declares', () => {
    for (const plugin of plugins) {
      const { descriptor } = plugin
      const own = descriptor.capabilities.map(c => c.key as string)
      const keys = (descriptor.config ?? []).map(key => key.path as string)
      for (const leaf of conditions(descriptor).flatMap(leaves)) {
        const known =
          'capability' in leaf
            ? own.includes(leaf.capability)
            : 'config' in leaf
              ? keys.includes(leaf.config)
              : 'platformCapability' in leaf
                ? ALL_KEYS.includes(leaf.platformCapability)
                : 'targetSdkAtLeast' in leaf
        expect([descriptor.name, leaf, known]).toEqual([descriptor.name, leaf, true])
      }
    }
    expect(conditions(NOTIFICATIONS).length).toBeGreaterThan(0)
  })

  it('has configuration keys under the platform sections, with a requirement where a message is given', () => {
    for (const plugin of plugins) {
      for (const key of plugin.descriptor.config ?? []) {
        expect(key.path).toMatch(/^(watchos|wearos)\.[a-z][A-Za-z0-9]*$/)
        if (key.requiredMessage !== undefined) expect(key.requiredWhen).toBeDefined()
      }
    }
  })

  it('has comments that an XML comment and a Gradle line comment can hold', () => {
    const comments = plugins.flatMap(({ descriptor }) =>
      [
        ...(descriptor.wearos?.permissions ?? []),
        ...(descriptor.wearos?.queries ?? []),
        ...(descriptor.wearos?.components ?? []),
        ...(descriptor.wearos?.dependencies ?? []),
      ].flatMap(entry => (entry.comment === undefined ? [] : [entry.comment])),
    )
    for (const comment of comments) {
      expect(comment).not.toMatch(/--|\*\//)
      // No control character other than the line break.
      expect([...comment].filter(c => c !== '\n' && c.charCodeAt(0) < 0x20)).toEqual([])
    }
  })
})

describe('the order tables of the project-file lists', () => {
  it('name built-in capability keys only, each once', () => {
    for (const [list, order] of Object.entries(LIST_ORDER)) {
      expect([list, order.filter(key => !ALL_KEYS.includes(key))]).toEqual([list, []])
      expect([list, new Set(order).size]).toEqual([list, order.length])
    }
  })

  it('have a place for every capability a built-in plugin lists entries under', () => {
    for (const plugin of plugins) {
      for (const [list, items] of listEntries(plugin.descriptor)) {
        for (const item of items) {
          const group = entryGroup(plugin.descriptor, (item as { when?: When }).when)
          expect([list, group, (LIST_ORDER[list] as readonly string[]).includes(group)]).toEqual([
            list,
            group,
            true,
          ])
        }
      }
    }
  })

  it('name no capability that has no entries in the list', () => {
    for (const [list, order] of Object.entries(LIST_ORDER) as [ListName, readonly string[]][]) {
      const groups = new Set(
        plugins.flatMap(plugin =>
          (listEntries(plugin.descriptor).find(([name]) => name === list)?.[1] ?? []).map(item =>
            entryGroup(plugin.descriptor, (item as { when?: When }).when),
          ),
        ),
      )
      // The file lists also hold the host features' files, which have their own requests.
      const hosts = new Set(
        plugins.flatMap(plugin =>
          [
            ...(list === 'watchosFiles' ? (plugin.descriptor.watchos?.hostFeatures ?? []) : []),
            ...(list === 'wearosFiles' ? (plugin.descriptor.wearos?.hostFeatures ?? []) : []),
          ].map(request =>
            entryGroup(plugin.descriptor, typeof request === 'string' ? undefined : request.when),
          ),
        ),
      )
      expect([list, order.filter(key => !groups.has(key) && !hosts.has(key))]).toEqual([list, []])
    }
  })
})

describe('the native files of the descriptors', () => {
  it('exist in the plugin folder', () => {
    for (const plugin of workspacePlugins()) {
      for (const file of descriptorNativeFiles(plugin)) {
        expect(file.startsWith(`${plugin.dir}${path.sep}`)).toBe(true)
        expect([file, fs.existsSync(file)]).toEqual([file, true])
      }
    }
    expect(() => pluginFilePath(workspacePlugins()[0], 'watchos/X.swift')).toThrow('native/')
  })

  it('declare the class of each manifest component in the plugin sources', () => {
    for (const plugin of workspacePlugins()) {
      const sources = (plugin.descriptor.wearos?.sources ?? [])
        .map(file => readPluginFile(plugin, file.from))
        .join('\n')
      for (const component of plugin.descriptor.wearos?.components ?? []) {
        expect(component.name.startsWith('wearjs.shell.')).toBe(true)
        const simple = component.name.split('.').pop() as string
        expect([component.name, new RegExp(`^class ${simple}\\b`, 'm').test(sources)]).toEqual([
          component.name,
          true,
        ])
      }
    }
  })
})

describe('the tables derived from the descriptors', () => {
  it('give the configuration spec one flag per capability, with its text and default', () => {
    expect(CONFIG_SPEC.capabilities.fields).toEqual(
      Object.fromEntries(
        BUILTIN_CAPABILITIES.map(capability => [
          capability.key,
          {
            type: 'boolean',
            default: capability.default,
            description: capability.description,
            example: true,
          },
        ]),
      ),
    )
  })

  it("place each plugin's configuration keys in the spec as the descriptor declares them", () => {
    for (const plugin of plugins) {
      for (const key of plugin.descriptor.config ?? []) {
        const field = Object.fromEntries(
          Object.entries(key).filter(
            ([name]) => !['path', 'requiredWhen', 'requiredMessage'].includes(name),
          ),
        )
        expect([key.path, specAt(key.path)]).toEqual([key.path, field])
      }
    }
  })

  it('resolve defaults, configured flags and enabled capabilities', () => {
    expect(Object.keys(DEFAULT_CAPABILITIES)).toEqual(ALL_KEYS)
    const minimal = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
    expect(resolveCapabilities(minimal, workspacePlugins())).toEqual(DEFAULT_CAPABILITIES)
    const pushed = resolveCapabilities(
      { ...minimal, capabilities: { push: true } },
      workspacePlugins(),
    )
    expect([pushed.push, pushed.notifications]).toEqual([true, true])
  })

  it('map every plugin that is off to its own capability', () => {
    const off = Object.fromEntries(ALL_KEYS.map(key => [key, false])) as typeof DEFAULT_CAPABILITIES
    expect(new Map(disabledPlugins(off, workspacePlugins()))).toEqual(
      new Map(plugins.map(plugin => [plugin.descriptor.name, pluginCapability(plugin)])),
    )
  })

  it("give the doctor's prompt-text check the keys the descriptors require, each with its subject", () => {
    expect(PROMPT_KEYS).toEqual([
      { capability: 'motion', key: 'motionUsageDescription' },
      { capability: 'location', key: 'locationUsageDescription' },
    ])
    expect(Object.keys(PROMPT_SUBJECTS).sort()).toEqual(PROMPT_KEYS.map(({ key }) => key).sort())
  })
})
