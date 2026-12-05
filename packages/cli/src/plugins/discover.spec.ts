import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getPlatformDefinition } from '../platforms'
import { requirePluginPackages } from '../platforms/capabilities'
import { cliVersion } from '../version'
import {
  discoverPlugins,
  MAX_DESCRIPTOR_BYTES,
  projectDependencies,
  readPluginPackage,
  sameRelease,
} from './discover'
import {
  installWorkspacePlugins,
  workspacePlugins,
  workspacePluginsOf,
} from '../../test/workspace-plugins'

const project = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'wear-discover-'))

const writeJson = (file: string, value: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
}

/** A package folder with a descriptor that names one Swift and one Kotlin file. */
const fakePackage = (
  dir: string,
  manifest: Record<string, unknown> = {},
  descriptor: Record<string, unknown> = {},
): string => {
  writeJson(path.join(dir, 'package.json'), {
    name: '@wearjs/plugin-haptics',
    version: cliVersion(),
    wearjs: { plugin: './wear-plugin.json' },
    ...manifest,
  })
  writeJson(path.join(dir, 'wear-plugin.json'), {
    descriptor: 1,
    name: 'Haptics',
    capabilities: [{ key: 'haptics', description: 'Vibration.', default: true }],
    js: { api: 'Haptics' },
    watchos: { plugin: 'WearHapticsPlugin', sources: [{ from: 'native/watchos/A.swift' }] },
    wearos: { plugin: 'wearjs.shell.A', sources: [{ from: 'native/wearos/A.kt' }] },
    ...descriptor,
  })
  for (const file of ['native/watchos/A.swift', 'native/wearos/A.kt']) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), '// a\n')
  }
  return dir
}

describe('the plugins of a project', () => {
  it('are the built-in packages among its dependencies, in the order of the built-in table', () => {
    const dir = project()
    installWorkspacePlugins(dir, '@wearjs/plugin-storage', '@wearjs/plugin-haptics')
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    pkg.dependencies['left-pad'] = '1.0.0'
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg))
    const found = discoverPlugins(dir)
    expect(
      found.map(plugin => [plugin.package, plugin.descriptor.name, plugin.firstParty]),
    ).toEqual([
      ['@wearjs/plugin-haptics', 'Haptics', true],
      ['@wearjs/plugin-storage', 'Storage', true],
    ])
    expect(found[0].dir).toBe(
      fs.realpathSync(path.join(dir, 'node_modules/@wearjs/plugin-haptics')),
    )
  })

  it('leave out devDependencies, and a project without a package.json has none', () => {
    const dir = project()
    installWorkspacePlugins(dir, '@wearjs/plugin-haptics')
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ devDependencies: pkg.dependencies }),
    )
    expect(projectDependencies(dir)).toEqual([])
    expect(discoverPlugins(dir)).toEqual([])
    expect(discoverPlugins(project())).toEqual([])
  })

  it('stop when a listed plugin package is not installed', () => {
    const dir = project()
    writeJson(path.join(dir, 'package.json'), {
      dependencies: { '@wearjs/plugin-health': cliVersion() },
    })
    expect(() => discoverPlugins(dir)).toThrow('not installed in a node_modules folder')
    fs.mkdirSync(path.join(dir, 'node_modules'))
    expect(() => discoverPlugins(dir)).toThrow(
      "@wearjs/plugin-health is in package.json but not installed. Run the package manager's install.",
    )
  })

  it('stop when a plugin package is of another release than the CLI', () => {
    const dir = project()
    writeJson(path.join(dir, 'package.json'), {
      dependencies: { '@wearjs/plugin-haptics': '0.0.1' },
    })
    fakePackage(path.join(dir, 'node_modules/@wearjs/plugin-haptics'), { version: '0.0.1' })
    expect(() => discoverPlugins(dir)).toThrow(
      `@wearjs/plugin-haptics@0.0.1 is installed, and this CLI is ${cliVersion()}`,
    )
    expect(() => discoverPlugins(dir)).toThrow(`npm install @wearjs/plugin-haptics@${cliVersion()}`)
  })

  it('must include the package of every capability the configuration turns on', () => {
    const config = { appId: 'com.example.a', appName: 'A', appDir: 'app' }
    const health = { ...config, capabilities: { health: true } }
    expect(() =>
      requirePluginPackages(health, workspacePluginsOf('@wearjs/plugin-haptics'), '1.2.3'),
    ).toThrow(
      "capabilities.health needs @wearjs/plugin-health in the project's dependencies: npm install @wearjs/plugin-health@1.2.3",
    )
    expect(() => requirePluginPackages(health, workspacePlugins(), '1.2.3')).not.toThrow()
    // A default asks for nothing: it holds only when the package is there.
    expect(() => requirePluginPackages(config, [], '1.2.3')).not.toThrow()
    const pushed = { ...config, capabilities: { push: true } }
    expect(() => requirePluginPackages(pushed, [], '1.2.3')).toThrow(
      'capabilities.push needs @wearjs/plugin-notifications',
    )
    for (const platform of ['watchos', 'wearos'] as const) {
      expect(() =>
        getPlatformDefinition(platform).generate({
          projectDir: '/p',
          platformDir: `/p/platforms/${platform}`,
          config: { ...config, capabilities: { motion: true } },
          plugins: [],
        }),
      ).toThrow(`capabilities.motion needs @wearjs/plugin-motion in the project's dependencies`)
    }
  })

  it('compare versions by the release rule', () => {
    expect(sameRelease('0.2.0-alpha.1', '0.2.0-alpha.1')).toBe(true)
    expect(sameRelease('0.2.0', '0.2.1')).toBe(false)
    expect(sameRelease('1.2.0', '1.2.5')).toBe(true)
    expect(sameRelease('1.3.0', '1.2.5')).toBe(false)
  })
})

describe('a plugin package', () => {
  it('is read with its descriptor checked, and is no plugin without one', () => {
    const dir = fakePackage(path.join(project(), 'pkg'))
    const plugin = readPluginPackage(dir, { firstParty: true })
    expect(plugin?.descriptor.name).toBe('Haptics')
    expect(plugin?.version).toBe(cliVersion())
    const plain = path.join(project(), 'plain')
    writeJson(path.join(plain, 'package.json'), { name: 'plain', version: '1.0.0' })
    expect(readPluginPackage(plain, { firstParty: false })).toBeUndefined()
  })

  it('must keep its descriptor and every file it names inside the package', () => {
    const root = project()
    writeJson(path.join(root, 'outside.json'), {})
    expect(() =>
      readPluginPackage(
        fakePackage(path.join(root, 'a'), { wearjs: { plugin: '../outside.json' } }),
        {
          firstParty: true,
        },
      ),
    ).toThrow('its descriptor ../outside.json lies outside the package')
    const linked = fakePackage(path.join(root, 'b'))
    fs.writeFileSync(path.join(root, 'secret.swift'), '// outside\n')
    fs.rmSync(path.join(linked, 'native/watchos/A.swift'))
    fs.symlinkSync(path.join(root, 'secret.swift'), path.join(linked, 'native/watchos/A.swift'))
    expect(() => readPluginPackage(linked, { firstParty: true })).toThrow(
      'watchos.sources names native/watchos/A.swift, which lies outside the package',
    )
    const missing = fakePackage(path.join(root, 'c'))
    fs.rmSync(path.join(missing, 'native/wearos/A.kt'))
    expect(() => readPluginPackage(missing, { firstParty: true })).toThrow(
      'wearos.sources names native/wearos/A.kt, which is not in the package',
    )
  })

  it('refuses a descriptor that is too large, not JSON or not valid', () => {
    const root = project()
    const large = fakePackage(path.join(root, 'a'))
    fs.writeFileSync(path.join(large, 'wear-plugin.json'), ' '.repeat(MAX_DESCRIPTOR_BYTES + 1))
    expect(() => readPluginPackage(large, { firstParty: true })).toThrow('larger than 256 kB')
    const broken = fakePackage(path.join(root, 'b'))
    fs.writeFileSync(path.join(broken, 'wear-plugin.json'), '{')
    expect(() => readPluginPackage(broken, { firstParty: true })).toThrow(
      './wear-plugin.json is not JSON',
    )
    const invalid = fakePackage(path.join(root, 'c'), {}, { extra: 1 })
    expect(() => readPluginPackage(invalid, { firstParty: true })).toThrow(
      '@wearjs/plugin-haptics/wear-plugin.json is not a valid wear-plugin.json:\n  extra: unknown key',
    )
  })
})
