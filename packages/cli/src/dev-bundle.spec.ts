import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as vm from 'vm'
import { addPlatform } from './commands/add'
import { initProject } from './commands/init'
import { syncProject } from './commands/sync'

// A self-contained app: it imports nothing, so the bundle depends only on the
// build-time flag.
const APP = "globalThis.flag = typeof __WEAR_DEV__ === 'undefined' ? 'undef' : __WEAR_DEV__\n"

const bundledFlag = (options?: { dev?: boolean }): unknown => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-dev-bundle-'))
  initProject({ projectDir: dir, appName: 'Dev Bundle', appId: 'com.example.devbundle' })
  fs.writeFileSync(path.join(dir, 'app/app.js'), APP)
  addPlatform(dir, 'wearos')
  syncProject(dir, 'wearos', options)
  const bundle = fs.readFileSync(
    path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js'),
    'utf8',
  )
  const context: { flag?: unknown } = {}
  vm.runInNewContext(bundle, Object.assign(context, { globalThis: context }))
  return context.flag
}

describe('wear sync --dev', () => {
  it('defines __WEAR_DEV__ as false by default', () => {
    expect(bundledFlag()).toBe(false)
  })

  it('defines __WEAR_DEV__ as true with dev', () => {
    expect(bundledFlag({ dev: true })).toBe(true)
  })
})

describe('release and development bundles', () => {
  const bundleFor = (options?: { dev?: boolean }): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-bundle-size-'))
    initProject({ projectDir: dir, appName: 'Bundle Size', appId: 'com.example.bundlesize' })
    fs.writeFileSync(
      path.join(dir, 'app/app.js'),
      [
        'function describeCount(count) {',
        '  // A comment and long names that a release build does not need to keep.',
        '  const prefixForTheMessage = "count"',
        '  return prefixForTheMessage + ": " + count',
        '}',
        'globalThis.result = describeCount([1, 2, 3].length)',
      ].join('\n'),
    )
    addPlatform(dir, 'wearos')
    syncProject(dir, 'wearos', options)
    return fs.readFileSync(
      path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js'),
      'utf8',
    )
  }

  it('minifies release bundles and leaves development bundles readable', () => {
    const release = bundleFor()
    const development = bundleFor({ dev: true })

    expect(release.length).toBeLessThan(development.length)
    expect(development).toContain('describeCount')
    expect(release).not.toContain('prefixForTheMessage')

    // Both still behave the same.
    for (const bundle of [release, development]) {
      const context: { result?: unknown } = {}
      vm.runInNewContext(bundle, Object.assign(context, { globalThis: context }))
      expect(context.result).toBe('count: 3')
    }
  })
})
