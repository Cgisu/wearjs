import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { discoverPlugins, readPluginPackage } from './discover'
import type { ResolvedPlugin } from './resolved'
import { thirdPartyConflicts, thirdPartyProblems } from './third-party'
import { DescriptorError } from './validate'
import { installWorkspacePlugins } from '../../test/workspace-plugins'

const FIXTURE = path.join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  '.github',
  'fixtures',
  'third-party-plugin',
)

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * A copy of the fixture package, changed by `edit` (its descriptor and its
 * files, by path inside the package), read as a third-party plugin.
 */
const variant = (
  edit: (descriptor: Json, write: (file: string, text: string) => void) => void = () => {},
  name = 'wear-plugin-echo',
): ResolvedPlugin => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-third-')), name)
  fs.cpSync(FIXTURE, dir, { recursive: true })
  const descriptor = JSON.parse(fs.readFileSync(path.join(dir, 'wear-plugin.json'), 'utf8')) as Json
  descriptor.capabilities[0].key = name
  const write = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
  edit(descriptor, write)
  fs.writeFileSync(path.join(dir, 'wear-plugin.json'), JSON.stringify(descriptor))
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Json
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ ...manifest, name }))
  return readPluginPackage(dir, { firstParty: false }) as ResolvedPlugin
}

const problems = (plugin: ResolvedPlugin): string[] => thirdPartyProblems(plugin, new Set())

describe('a plugin package outside the built-in table', () => {
  it('passes as the fixture is', () => {
    expect(problems(variant())).toEqual([])
  })

  it('has one capability, named after its package', () => {
    expect(
      problems(
        variant(descriptor => {
          descriptor.capabilities[0].key = 'echo'
        }),
      ),
    ).toEqual([
      'capabilities: a plugin outside the built-in table has one capability, whose key is its package name "wear-plugin-echo"',
    ])
  })

  it('cannot take the key of a built-in capability as its package name', () => {
    expect(problems(variant(() => {}, 'haptics'))).toEqual([
      'capabilities: "haptics" is the key of a built-in capability, which a package of that name cannot have',
    ])
  })

  it('uses no name the shell reserves and none of its markup', () => {
    const plugin = variant((descriptor, write) => {
      descriptor.watchos.plugin = 'WearEcho'
      descriptor.watchos.sources.push({ from: 'native/watchos/WearExtra.swift' })
      write('native/watchos/WearExtra.swift', 'struct Helper {}\n')
      write(
        'native/watchos/EchoPlugin.swift',
        'enum EchoPlugin {}\nfinal class WearRuntimeShadow {}\n//#wear if health\n//#wear end\n',
      )
    })
    expect(problems(plugin)).toEqual([
      'watchos.plugin: "WearEcho": names that start with "Wear" are the shell\'s',
      "native/watchos/EchoPlugin.swift: holds a line directive or token of the shell's sources",
      'native/watchos/EchoPlugin.swift: declares WearRuntimeShadow; names that start with "Wear" are the shell\'s',
      'native/watchos/WearExtra.swift: file names that start with "Wear" are the shell\'s',
    ])
  })

  it('keeps its Kotlin in a package of its own that holds its plugin and components', () => {
    const plugin = variant((descriptor, write) => {
      write('native/wearos/EchoPlugin.kt', 'package wearjs.shell\n\nobject EchoPlugin\n')
      descriptor.wearos.components = [
        { kind: 'service', name: 'com.other.EchoService', exported: true },
      ]
    })
    expect(problems(plugin)).toEqual([
      "wearos: the package wearjs.shell is the shell's",
      "wearos.plugin: com.example.wearecho.EchoPlugin is not in a package of the plugin's sources",
      "wearos.components[0].name: com.other.EchoService is not in a package of the plugin's sources",
      'wearos.components[0]: an exported component needs an intent filter',
    ])
  })

  it('names its resources with its prefix, leaves the network permission to the shell, and pins its libraries', () => {
    const plugin = variant((descriptor, write) => {
      write('native/wearos/res/raw/data.json', '{}')
      descriptor.wearos.resources = [
        { from: 'native/wearos/res/raw/data.json', to: 'raw/data.json' },
      ]
      descriptor.wearos.permissions = [{ name: 'android.permission.INTERNET' }]
      descriptor.wearos.dependencies = [
        { notation: 'com.example:lib:latest' },
        { notation: 'org.mozilla:rhino:1.7.14' },
        { notation: 'com.example:other' },
      ]
    })
    expect(problems(plugin)).toEqual([
      'wearos.resources[0].to: a resource name starts with the plugin\'s "resourcePrefix"',
      'wearos.permissions[0]: the shell declares android.permission.INTERNET',
      'wearos.dependencies[0]: "com.example:lib:latest" needs an exact version (a library of a bill of materials of the plugin may leave it out)',
      'wearos.dependencies[1]: the shell or a built-in plugin declares org.mozilla:rhino',
      'wearos.dependencies[2]: "com.example:other" needs an exact version (a library of a bill of materials of the plugin may leave it out)',
    ])
  })

  it('does not collide with another such plugin', () => {
    const one = variant()
    const two = variant(descriptor => {
      descriptor.wearos.dependencies = [{ notation: 'androidx.collection:collection:1.4.0' }]
    }, 'wear-plugin-echo-two')
    expect(thirdPartyConflicts([one, two])).toEqual([
      'wear-plugin-echo and wear-plugin-echo-two declare the Kotlin packages com.example.wearecho and com.example.wearecho, one inside the other',
      'wear-plugin-echo declares androidx.collection:collection:1.4.4 and wear-plugin-echo-two declares androidx.collection:collection:1.4.0',
    ])
  })
})

describe('discovery of plugin packages outside the built-in table', () => {
  const project = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-third-project-'))
    installWorkspacePlugins(dir, '@wearjs/plugin-haptics')
    return dir
  }
  const add = (dir: string, name: string, from: string): void => {
    const file = path.join(dir, 'package.json')
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as Json
    manifest.dependencies[name] = '1.0.0'
    fs.writeFileSync(file, JSON.stringify(manifest))
    fs.symlinkSync(from, path.join(dir, 'node_modules', name), 'dir')
  }

  it('lists them after the built-in ones, by package name', () => {
    const dir = project()
    add(dir, 'wear-plugin-echo', FIXTURE)
    expect(discoverPlugins(dir).map(plugin => [plugin.package, plugin.firstParty])).toEqual([
      ['@wearjs/plugin-haptics', true],
      ['wear-plugin-echo', false],
    ])
  })

  it('stops on one that breaks a rule, naming the package and each problem', () => {
    const dir = project()
    const broken = variant(descriptor => {
      descriptor.wearos.permissions = [{ name: 'android.permission.INTERNET' }]
    }, 'wear-plugin-broken')
    add(dir, 'wear-plugin-broken', broken.dir)
    expect(() => discoverPlugins(dir)).toThrow(DescriptorError)
    expect(() => discoverPlugins(dir)).toThrow(
      'wear-plugin-broken/wear-plugin.json is not a valid wear-plugin.json:\n  wearos.permissions[0]: the shell declares android.permission.INTERNET',
    )
  })

  it('refuses the fields reserved to the built-in plugins', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-third-reserved-'))
    fs.cpSync(FIXTURE, dir, { recursive: true })
    const descriptor = JSON.parse(
      fs.readFileSync(path.join(dir, 'wear-plugin.json'), 'utf8'),
    ) as Json
    descriptor.capabilities[0].default = true
    fs.writeFileSync(path.join(dir, 'wear-plugin.json'), JSON.stringify(descriptor))
    expect(() => readPluginPackage(dir, { firstParty: false })).toThrow(
      'capabilities[0].default: only a built-in plugin may set it',
    )
  })
})
