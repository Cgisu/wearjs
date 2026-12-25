import * as fs from 'fs'
import * as path from 'path'
import { build } from 'vite'
import {
  NOTICES_FILE,
  bundledPackages,
  checkNotices,
  noticedPackages,
  packageOf,
} from '../../../scripts/third-party'

const packageDir = path.resolve(__dirname, '..')
const noticesPath = path.join(packageDir, NOTICES_FILE)
const notices = fs.readFileSync(noticesPath, 'utf8')
const source = (...parts: string[]) => path.join(packageDir, '..', ...parts)

/** The modules of the package's own build, with the workspace packages read from their sources. */
const modulesOf = async (config: string): Promise<string[]> => {
  const result = await build({
    root: packageDir,
    configFile: path.join(packageDir, config),
    logLevel: 'error',
    resolve: {
      alias: [
        { find: /^@wearjs\/core\/devtools$/, replacement: source('core/src/devtools') },
        { find: /^@wearjs\/core$/, replacement: source('core/src') },
        { find: /^@wearjs\/ui\/schema$/, replacement: source('ui/src/schema') },
        { find: /^@wearjs\/ui$/, replacement: source('ui/src') },
      ],
    },
    build: { write: false },
  })
  const outputs = (Array.isArray(result) ? result : [result]) as {
    output: { type: string; modules?: object }[]
  }[]
  return outputs.flatMap(({ output }) => output.flatMap(file => Object.keys(file.modules ?? {})))
}

describe('the third-party notices', () => {
  it('list the packages bundled into devtools.js, and no other', async () => {
    const bundled = bundledPackages(await modulesOf('vite.iife.config.mts'))
    expect(bundled).toContain('@vue/runtime-dom')
    expect(noticedPackages(notices)).toEqual(bundled)
  }, 60_000)

  it('cover the module builds, which leave Vue to the importer', async () => {
    const bundled = bundledPackages(await modulesOf('vite.es.config.mts'))
    expect(bundled.filter(name => name === 'vue' || name.startsWith('@vue/'))).toEqual([])
    expect(bundled.filter(name => !noticedPackages(notices).includes(name))).toEqual([])
  }, 60_000)

  it('hold the license text of the installed packages', () => {
    for (const name of ['vue', '@vitejs/plugin-vue']) {
      const license = fs.readFileSync(
        path.join(packageDir, 'node_modules', name, 'LICENSE'),
        'utf8',
      )
      expect(notices).toContain(license.trim())
    }
  })

  it('are published with the package', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
    expect(manifest.files).toContain(NOTICES_FILE)
  })
})

describe('checkNotices', () => {
  const vue = '/r/node_modules/.pnpm/@vue+shared@3.5.0/node_modules/@vue/shared/dist/a.js'

  it('names the package of a module', () => {
    expect(packageOf(vue)).toBe('@vue/shared')
    expect(packageOf('../node_modules/left-pad/index.js')).toBe('left-pad')
    expect(packageOf('\0plugin-vue:export-helper')).toBe('@vitejs/plugin-vue')
    expect(packageOf('/r/packages/ui/src/index.ts')).toBeUndefined()
    expect(packageOf('/r/node_modules/@wearjs/ui/dist/index.js')).toBeUndefined()
  })

  it('stops a build that bundles a package without a notice', () => {
    expect(() => checkNotices('a.js', [vue, '/r/src/a.ts'], noticesPath)).not.toThrow()
    expect(() => checkNotices('a.js', [vue, 'node_modules/left-pad/i.js'], noticesPath)).toThrow(
      /a\.js contains left-pad without a notice/,
    )
  })
})
