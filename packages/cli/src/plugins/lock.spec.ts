import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { requireCurrentLock } from '../commands/build'
import { checkBundle } from '../commands/check'
import { reviewConfig, type ReviewInput } from '../commands/doctor-config'
import { initProject } from '../commands/init'
import { addPlatform } from '../commands/add'
import { syncProject } from '../commands/sync'
import { readPluginPackage } from './discover'
import {
  LOCK_FILE,
  lockChanges,
  lockIsStale,
  lockText,
  pluginLock,
  readLock,
  updateLock,
} from './lock'
import type { ResolvedPlugin } from './resolved'
import { installWorkspacePlugins, workspacePlugins } from '../../test/workspace-plugins'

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
const echo = readPluginPackage(FIXTURE, { firstParty: false }) as ResolvedPlugin

/** A project made by `wear init` with haptics and the fixture plugin installed. */
const project = (enabled: boolean): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-lock-'))
  initProject({ projectDir: dir, appName: 'Lock', appId: 'com.example.lock' })
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  installWorkspacePlugins(dir, '@wearjs/plugin-haptics')
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  manifest.dependencies['wear-plugin-echo'] = '1.0.0'
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest))
  fs.symlinkSync(FIXTURE, path.join(dir, 'node_modules', 'wear-plugin-echo'), 'dir')
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'wear.config.json'), 'utf8'))
  config.plugins = { 'wear-plugin-echo': { enabled } }
  fs.writeFileSync(path.join(dir, 'wear.config.json'), JSON.stringify(config))
  return dir
}

describe('the lock of the plugins from other packages', () => {
  it('records the enabled ones only, with everything their descriptors add', () => {
    expect(pluginLock(workspacePlugins(), { haptics: true })).toBeUndefined()
    expect(pluginLock([echo], { 'wear-plugin-echo': false })).toBeUndefined()
    const lock = pluginLock([...workspacePlugins(), echo], { 'wear-plugin-echo': true })
    expect(lock?.plugins.map(plugin => plugin.package)).toEqual(['wear-plugin-echo'])
    const [entry] = lock?.plugins ?? []
    expect(entry).toMatchObject({
      package: 'wear-plugin-echo',
      version: '1.0.0',
      capability: 'wear-plugin-echo',
      watchos: { plugin: 'EchoPlugin', infoPlist: [], entitlements: [] },
      wearos: {
        plugin: 'com.example.wearecho.EchoPlugin',
        permissions: ['android.permission.WAKE_LOCK'],
        dependencies: ['androidx.collection:collection:1.4.4'],
        repositories: [],
      },
    })
    expect(entry.watchos.files.map(file => file.path)).toEqual(['native/watchos/EchoPlugin.swift'])
    expect(entry.wearos.files[0].sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('lists what a change adds and removes', () => {
    const lock = pluginLock([echo], { 'wear-plugin-echo': true })
    const changes = lockChanges(undefined, lock)
    expect(changes).toContain('+ android.permission.WAKE_LOCK (wear-plugin-echo 1.0.0)')
    expect(changes).toContain(
      '+ wearos dependency androidx.collection:collection:1.4.4 (wear-plugin-echo 1.0.0)',
    )
    expect(changes.every(line => line.startsWith('+ '))).toBe(true)
    expect(lockChanges(lock, lock)).toEqual([])
    expect(lockChanges(lock, undefined).every(line => line.startsWith('- '))).toBe(true)
  })

  it('shows a change of a descriptor field that no list names', () => {
    const enabled = { 'wear-plugin-echo': true }
    const withService = (fields: object): typeof echo =>
      ({
        ...echo,
        descriptor: {
          ...echo.descriptor,
          wearos: {
            ...echo.descriptor.wearos,
            components: [
              {
                kind: 'service',
                name: 'com.example.wearecho.EchoService',
                exported: false,
                ...fields,
              },
            ],
          },
        },
      }) as typeof echo
    const changes = lockChanges(
      pluginLock([withService({})], enabled),
      pluginLock([withService({ foregroundServiceType: 'location' })], enabled),
    )
    expect(changes).toHaveLength(2)
    expect(changes[0]).toMatch(/^- descriptor [0-9a-f]{12} \(wear-plugin-echo 1\.0\.0\)$/)
    expect(changes[1]).toMatch(/^\+ descriptor [0-9a-f]{12} \(wear-plugin-echo 1\.0\.0\)$/)
  })

  it('is written by "wear sync", reported by "wear sync --check", and removed when nothing is enabled', () => {
    const dir = project(true)
    expect(lockIsStale(dir)).toBe(true)
    expect(checkBundle(dir).errors.map(problem => problem.message)).toContainEqual(
      expect.stringContaining(`${LOCK_FILE} does not record what the enabled plugins`),
    )
    addPlatform(dir, 'wearos')
    const [result] = syncProject(dir)
    expect(result.lockChanges).toContain('+ android.permission.WAKE_LOCK (wear-plugin-echo 1.0.0)')
    expect(fs.readFileSync(path.join(dir, LOCK_FILE), 'utf8')).toBe(
      lockText(readLock(dir) as NonNullable<ReturnType<typeof readLock>>),
    )
    expect(lockIsStale(dir)).toBe(false)
    expect(checkBundle(dir).errors).toEqual([])
    expect(syncProject(dir)[0].lockChanges).toEqual([])

    const config = JSON.parse(fs.readFileSync(path.join(dir, 'wear.config.json'), 'utf8'))
    config.plugins['wear-plugin-echo'].enabled = false
    fs.writeFileSync(path.join(dir, 'wear.config.json'), JSON.stringify(config))
    expect(lockIsStale(dir)).toBe(true)
    expect(updateLock(dir)).toContain('- android.permission.WAKE_LOCK (wear-plugin-echo 1.0.0)')
    expect(fs.existsSync(path.join(dir, LOCK_FILE))).toBe(false)
  })

  it('is not written for a project with built-in plugins only', () => {
    const dir = project(false)
    expect(updateLock(dir)).toEqual([])
    expect(fs.existsSync(path.join(dir, LOCK_FILE))).toBe(false)
    expect(lockIsStale(dir)).toBe(false)
  })

  it('stops a release build when it would change or git does not track it', () => {
    const dir = project(true)
    expect(() => requireCurrentLock(dir)).toThrow(
      `${LOCK_FILE} does not record what the enabled plugins from other packages add`,
    )
    updateLock(dir)
    // Not a git repository: nothing to compare with.
    expect(() => requireCurrentLock(dir)).not.toThrow()
    const git = (...args: string[]): void => {
      execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
    }
    git('init', '-q')
    expect(() => requireCurrentLock(dir)).toThrow(`git does not track ${LOCK_FILE}`)
    git('add', LOCK_FILE)
    expect(() => requireCurrentLock(dir)).not.toThrow()
  })
})

describe('the doctor findings of plugins from other packages', () => {
  const base: ReviewInput = {
    config: {
      appId: 'com.example.lock',
      appName: 'Lock',
      appDir: 'app',
      version: '1.0.0',
      build: 1,
      icon: 'icon.png',
      network: { allow: ['api.example.com'] },
    },
    dependencies: ['wear-plugin-echo'],
    platforms: { watchos: false, wearos: false },
    trackedFiles: [],
    unknownKeys: [],
    installed: { '@wearjs/core': '0.2.0' },
    cliVersion: '0.2.0',
  }
  const ids = (input: Partial<ReviewInput>): string[] =>
    reviewConfig({ ...base, ...input }).map(finding => finding.id)

  it('warns about a built-in plugin package listed only in devDependencies', () => {
    expect(
      ids({
        dependencies: ['@wearjs/plugin-haptics'],
        devDependencies: ['@wearjs/plugin-haptics'],
      }),
    ).toEqual(['plugin-in-dev-dependencies-haptics'])
  })

  it('notes a package that is installed and not turned on', () => {
    expect(ids({ plugins: [echo] })).toEqual(['plugin-not-enabled-wear-plugin-echo'])
    expect(
      ids({
        plugins: [echo],
        config: { ...base.config, plugins: { 'wear-plugin-echo': { enabled: true } } },
      }),
    ).toEqual([])
  })

  it("reports a plugin's own rules with the package in their id", () => {
    const ruled: ResolvedPlugin = {
      ...echo,
      descriptor: {
        ...echo.descriptor,
        doctor: [
          {
            id: 'echo-quiet',
            level: 'warning',
            when: { capability: 'wear-plugin-echo' },
            message: 'Echo answers every call.',
            fix: 'Call it less.',
          },
        ],
      },
    }
    const findings = reviewConfig({
      ...base,
      plugins: [ruled],
      config: { ...base.config, plugins: { 'wear-plugin-echo': { enabled: true } } },
    })
    expect(findings).toEqual([
      {
        id: 'wear-plugin-echo:echo-quiet',
        level: 'warning',
        message: 'Echo answers every call.',
        fix: 'Call it less.',
      },
    ])
  })

  it('reports a lock file that is out of date or not tracked, and plugins that cannot be read', () => {
    expect(ids({ pluginLock: { exists: true, stale: true } })).toEqual([
      'plugins-lock-stale',
      'plugins-lock-untracked',
    ])
    expect(ids({ pluginLock: { exists: true, stale: false }, trackedFiles: [LOCK_FILE] })).toEqual(
      [],
    )
    expect(ids({ pluginsProblem: 'x/wear-plugin.json is not a valid wear-plugin.json' })).toEqual([
      'plugins-invalid',
    ])
  })
})
