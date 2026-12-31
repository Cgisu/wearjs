import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { bundledAdvisories, bundledPackages } from '../scripts/audit-bundled.mjs'
import { publishOrder, tarballProblems } from '../scripts/publish-packages.mjs'

/**
 * `scripts/publish-packages.mjs`, with which the release workflow publishes
 * the packed packages, and `scripts/audit-bundled.mjs`, which the CI workflow
 * runs for the packages bundled into the inspector. The specs live here
 * because no test project collects `scripts/`.
 */
const root = path.resolve(__dirname, '..')
const SCRIPT = path.join(root, 'scripts', 'publish-packages.mjs')

describe('tarballProblems', () => {
  const core = { name: '@wearjs/core', version: '1.0.0' }
  const ui = { name: '@wearjs/ui', version: '1.0.0' }

  it('finds nothing when the tarballs are the packages of the release', () => {
    expect(tarballProblems([ui, core], '1.0.0', ['@wearjs/core', '@wearjs/ui'])).toEqual([])
  })

  it('names what is missing, foreign, doubled or of another version', () => {
    expect(
      tarballProblems([ui, ui, { name: 'other', version: '1.0.0' }], '1.0.1', [
        '@wearjs/core',
        '@wearjs/ui',
      ]),
    ).toEqual([
      '@wearjs/core has no tarball',
      'other is not a package of the release',
      '@wearjs/ui has more than one tarball',
      '@wearjs/ui is version 1.0.0, not 1.0.1',
      '@wearjs/ui is version 1.0.0, not 1.0.1',
      'other is version 1.0.0, not 1.0.1',
    ])
  })
})

describe('publishOrder', () => {
  const order = (manifests: Parameters<typeof publishOrder>[0]): string[] =>
    publishOrder(manifests).map(manifest => manifest.name)

  it('puts a package after those it depends on, and ignores the others', () => {
    expect(
      order([
        { name: 'cli', dependencies: { ui: '1.0.0', esbuild: '1' } },
        { name: 'plugin', peerDependencies: { core: '1.0.0' } },
        { name: 'ui', dependencies: { core: '1.0.0' } },
        { name: 'core' },
      ]),
    ).toEqual(['core', 'plugin', 'ui', 'cli'])
  })

  it('keeps packages that need each other, by name', () => {
    expect(
      order([
        { name: 'b', dependencies: { a: '1' } },
        { name: 'a', dependencies: { b: '1' } },
      ]),
    ).toEqual(['a', 'b'])
  })
})

describe.skipIf(process.platform === 'win32')('publish-packages', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-publish-'))
    // A stand-in for npm: it writes down its arguments. `core` is published already.
    const npm = path.join(dir, 'bin', 'npm')
    fs.mkdirSync(path.dirname(npm))
    fs.writeFileSync(
      npm,
      `#!/bin/sh
echo "$@" >> "${dir}/calls"
case "$*" in
  "view core@"*) echo 1.0.0 ;;
  "view broken@"*) echo "npm error code E500" >&2; exit 1 ;;
  view*) echo "npm error code E404" >&2; exit 1 ;;
esac
`,
      { mode: 0o755 },
    )
    fs.mkdirSync(path.join(dir, 'packed'))
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const pack = (manifest: { name: string; version: string; dependencies?: object }): void => {
    const folder = path.join(dir, manifest.name, 'package')
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify(manifest))
    const file = path.join(dir, 'packed', `${manifest.name}.tgz`)
    spawnSync('tar', ['-czf', file, '-C', path.dirname(folder), 'package'])
  }
  const publish = (...args: string[]): { status: number | null; output: string } => {
    const run = spawnSync(process.execPath, [SCRIPT, path.join(dir, 'packed'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}` },
    })
    return { status: run.status, output: run.stdout + run.stderr }
  }
  const published = (): string[] =>
    fs.existsSync(path.join(dir, 'calls'))
      ? fs
          .readFileSync(path.join(dir, 'calls'), 'utf8')
          .split('\n')
          .filter(line => line.startsWith('publish '))
      : []

  it('publishes what is not on npm, without scripts, under the tag', () => {
    pack({ name: 'ui', version: '1.0.0', dependencies: { core: '1.0.0' } })
    pack({ name: 'core', version: '1.0.0' })
    const run = publish('1.0.0', 'next', 'core', 'ui')
    expect(run).toEqual({
      status: 0,
      output: 'core: 1.0.0 is on npm already\nui: 1.0.0 published under next\n',
    })
    expect(published()).toEqual([
      `publish ${path.join(dir, 'packed', 'ui.tgz')} --access public --tag next --ignore-scripts`,
    ])
  })

  it('publishes nothing when a tarball is missing or npm cannot be read', () => {
    pack({ name: 'broken', version: '1.0.0' })
    const missing = publish('1.0.0', 'latest', 'broken', 'ui')
    expect(missing.status).toBe(1)
    expect(missing.output).toContain('nothing was published:\nui has no tarball')
    const unread = publish('1.0.0', 'latest', 'broken')
    expect(unread.status).toBe(1)
    expect(unread.output).toContain('cannot read the versions of broken')
    expect(published()).toEqual([])
  })
})

describe('audit-bundled', () => {
  it('reads the packages of the inspector from its notices', () => {
    const notices = fs.readFileSync(
      path.join(root, 'packages', 'devtools', 'THIRD_PARTY_NOTICES.txt'),
      'utf8',
    )
    expect(bundledPackages(notices)).toEqual(
      expect.arrayContaining(['vue', '@vue/runtime-core', '@vue/shared', '@vitejs/plugin-vue']),
    )
  })

  it('reports the advisories of those packages only', () => {
    const advisory = (module_name: string): Parameters<typeof advisories>[0] => ({
      module_name,
      severity: 'high',
      title: 'A fault',
      url: 'https://example.com/1',
    })
    const advisories = (
      ...list: { module_name: string; severity: string; title: string; url: string }[]
    ): string[] =>
      bundledAdvisories({ advisories: Object.fromEntries(list.map((item, i) => [i, item])) }, [
        'vue',
        '@vue/shared',
      ])
    expect(advisories(advisory('vite'))).toEqual([])
    expect(advisories(advisory('vite'), advisory('@vue/shared'))).toEqual([
      '@vue/shared (high): A fault https://example.com/1',
    ])
    expect(() => bundledAdvisories({}, ['vue'])).toThrow('the audit gave no list of advisories')
  })
})
