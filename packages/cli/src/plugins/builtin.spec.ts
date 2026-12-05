import { execFileSync } from 'child_process'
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
  BUILTIN_PACKAGES,
  BUILTIN_PLUGINS,
  pluginCapability,
  pluginSlug,
  type BuiltinPlugin,
} from './builtin'
import { BUILTIN_DESCRIPTORS } from './builtin.generated'
import { descriptorNativeFiles, entryGroup } from './contributions'
import type { WearPluginDescriptor, When } from './descriptor'
import { LIST_ORDER, type ListName } from './order'
import { pluginFilePath, readPluginFile } from './resolved'
import { COMMENT } from './validate'
import { PLUGINS_DIR, workspacePlugins } from '../../test/workspace-plugins'

/**
 * The built-in descriptors are the `wear-plugin.json` files of the plugin
 * packages, which the CLI renders project files from, and the part of them it
 * embeds (builtin.generated.ts), which its capability tables are derived
 * from. These checks hold them to the code and packages they describe.
 */

const plugins: readonly BuiltinPlugin[] = BUILTIN_PLUGINS
/** The descriptor files, read and checked the way discovery reads them. */
const files = workspacePlugins()
const ALL_KEYS = BUILTIN_CAPABILITIES.map(capability => capability.key as string)

/** A value without its notes for the reader. */
const withoutComments = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(withoutComments)
    : typeof value === 'object' && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([key]) => key !== COMMENT)
            .map(([key, item]) => [key, withoutComments(item)]),
        )
      : value

/** The embedded part of each descriptor file, as builtin.generated.ts holds it. */
const embedded = (): Record<string, BuiltinPlugin> =>
  Object.fromEntries(
    files.map(plugin => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { $schema, watchos, wearos, ...rest } = plugin.descriptor
      return [
        pluginSlug(plugin),
        {
          package: plugin.package,
          descriptor: withoutComments(rest) as BuiltinPlugin['descriptor'],
        },
      ]
    }),
  )

/** Formats TypeScript with the repository's prettier configuration (an ES module, so in a child process). */
const formatTs = (file: string, text: string): string =>
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import * as prettier from 'prettier'
      let input = ''
      for await (const chunk of process.stdin) input += chunk
      const options = (await prettier.resolveConfig(${JSON.stringify(file)})) ?? {}
      process.stdout.write(await prettier.format(input, { ...options, filepath: ${JSON.stringify(file)} }))`,
    ],
    { cwd: path.join(__dirname, '..', '..', '..', '..'), input: text, encoding: 'utf8' },
  )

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
    for (const plugin of files) {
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
    expect(conditions(BUILTIN_DESCRIPTORS.notifications.descriptor).length).toBeGreaterThan(0)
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
    const comments = files.flatMap(({ descriptor }) =>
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
    for (const plugin of files) {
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
        files.flatMap(plugin =>
          (listEntries(plugin.descriptor).find(([name]) => name === list)?.[1] ?? []).map(item =>
            entryGroup(plugin.descriptor, (item as { when?: When }).when),
          ),
        ),
      )
      // The file lists also hold the host features' files, which have their own requests.
      const hosts = new Set(
        files.flatMap(plugin =>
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

describe('the descriptor files of the plugin packages', () => {
  it('are named by each package and published with its native folder', () => {
    for (const name of BUILTIN_PACKAGES) {
      const dir = path.join(PLUGINS_DIR, pluginSlug({ package: name }))
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
        files: string[]
        wearjs: { plugin: string }
      }
      expect([name, manifest.wearjs, manifest.files]).toEqual([
        name,
        { plugin: './wear-plugin.json' },
        ['dist', 'native', 'wear-plugin.json'],
      ])
    }
    expect(files.map(plugin => plugin.package)).toEqual([...BUILTIN_PACKAGES])
  })

  it('match the embedded reference data (UPDATE_REFERENCE=1 rewrites builtin.generated.ts)', () => {
    const data = embedded()
    if (process.env.UPDATE_REFERENCE === '1') {
      const file = path.join(__dirname, 'builtin.generated.ts')
      const text = `/**
 * Generated by \`pnpm reference\` from the wear-plugin.json of each built-in
 * plugin package, in the order of the built-in table: the part of each
 * descriptor the CLI carries itself (builtin.ts). plugins/builtin.spec.ts
 * compares it with the files.
 */
export const BUILTIN_DESCRIPTORS = ${JSON.stringify(data, null, 2)} as const
`
      fs.writeFileSync(file, formatTs(file, text))
    }
    expect(JSON.parse(JSON.stringify(BUILTIN_DESCRIPTORS))).toEqual(data)
    expect(Object.keys(BUILTIN_DESCRIPTORS)).toEqual(
      BUILTIN_PACKAGES.map(name => pluginSlug({ package: name })),
    )
  })
})

describe('the native files of the descriptors', () => {
  it('exist in the plugin package', () => {
    for (const plugin of files) {
      for (const file of descriptorNativeFiles(plugin)) {
        expect(file.startsWith(`${plugin.dir}${path.sep}native${path.sep}`)).toBe(true)
        expect([file, fs.existsSync(file)]).toEqual([file, true])
      }
    }
    expect(() => pluginFilePath(files[0], 'watchos/X.swift')).toThrow('native/')
    expect(() => pluginFilePath(files[0], 'native/../package.json')).toThrow('native/')
  })

  it('are all a package has in its native folder, apart from the files the CLI reads by name', () => {
    // The phone link's watch source embeds its codec, which the CLI also
    // copies into the iPhone and phone sides.
    const byName = new Set(
      fs
        .readdirSync(path.join(__dirname, '..', 'platforms'))
        .filter(module => module.endsWith('.ts') && !module.endsWith('.spec.ts'))
        .map(module => path.join(__dirname, '..', 'platforms', module))
        .concat(path.join(__dirname, 'resolved.ts'))
        .flatMap(module => [...fs.readFileSync(module, 'utf8').matchAll(/'(native\/[^']+)'/g)])
        .map(match => match[1]),
    )
    const all = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name)
        return entry.isDirectory() ? all(full) : [full]
      })
    for (const plugin of files) {
      const named = new Set(descriptorNativeFiles(plugin))
      for (const from of byName) {
        if (fs.existsSync(pluginFilePath(plugin, from))) named.add(pluginFilePath(plugin, from))
      }
      const unnamed = all(path.join(plugin.dir, 'native')).filter(file => !named.has(file))
      expect([plugin.package, unnamed]).toEqual([plugin.package, []])
    }
  })

  it('declare the class of each manifest component in the plugin sources', () => {
    for (const plugin of files) {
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

  it('take a default only for a plugin package the project has', () => {
    const minimal = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
    const none = resolveCapabilities(minimal, [])
    expect([none.haptics, none.storage]).toEqual([false, false])
    const storageOnly = resolveCapabilities(minimal, [{ package: '@wearjs/plugin-storage' }])
    expect([storageOnly.haptics, storageOnly.storage]).toEqual([false, true])
    // A flag the configuration sets is taken as it is.
    expect(resolveCapabilities({ ...minimal, capabilities: { haptics: true } }, []).haptics).toBe(
      true,
    )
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
