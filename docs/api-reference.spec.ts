import * as fs from 'fs'
import * as path from 'path'
import { API_DIR, apiPackages, renderApiReference } from './api-reference'

const ROOT = path.resolve(__dirname, '..')
const packages = apiPackages()
const pages = renderApiReference(packages)

describe('JavaScript API reference', () => {
  it('has a page for core, ui, wearx, testing and every plugin', () => {
    const names = packages.map(pkg => pkg.name)
    expect(names.slice(0, 4)).toEqual([
      '@wearjs/core',
      '@wearjs/ui',
      '@wearjs/wearx',
      '@wearjs/testing',
    ])
    const plugins = fs
      .readdirSync(path.join(ROOT, 'packages', 'plugins'))
      .filter(dir => fs.existsSync(path.join(ROOT, 'packages', 'plugins', dir, 'package.json')))
    expect(names.slice(4)).toEqual(plugins.map(dir => `@wearjs/plugin-${dir}`).sort())
  })

  it.each(pages.map(page => [page.pkg.page, page] as const))(
    '%s matches the sources (UPDATE_REFERENCE=1 rewrites it)',
    (file, page) => {
      const abs = path.join(ROOT, file)
      if (process.env.UPDATE_REFERENCE === '1') {
        fs.mkdirSync(path.dirname(abs), { recursive: true })
        fs.writeFileSync(abs, page.markdown)
      }
      expect(fs.existsSync(abs)).toBe(true)
      expect(fs.readFileSync(abs, 'utf8')).toBe(page.markdown)
    },
  )

  it('keeps no page for a package that is gone', () => {
    const expected = pages.map(page => path.basename(page.pkg.page)).sort()
    expect(fs.readdirSync(path.join(ROOT, API_DIR)).sort()).toEqual(expected)
  })

  it('is linked from the guide index', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'docs', 'README.md'), 'utf8')
    for (const page of pages) {
      expect(readme).toContain(`](${path.posix.relative('docs', page.pkg.page)})`)
    }
  })

  it('renders signatures, comments and links between pages', () => {
    const core = pages.find(page => page.pkg.name === '@wearjs/core')!.markdown
    expect(core).toContain('### `registerPlugin`')
    expect(core).toContain('function registerPlugin<T extends object>(')
    expect(core).toContain('Register a cross-platform plugin.')
    const wearx = pages.find(page => page.pkg.name === '@wearjs/wearx')!.markdown
    expect(wearx).toContain('[`observeStores`](#observestores)')
    const haptics = pages.find(page => page.pkg.name === '@wearjs/plugin-haptics')!.markdown
    expect(haptics).toContain('const Haptics: HapticsPlugin')
    expect(haptics).toContain('class DevHaptics implements HapticsPlugin')
  })

  it('leaves out private members', () => {
    const storage = pages.find(page => page.pkg.name === '@wearjs/plugin-storage')!.markdown
    expect(storage).toContain('class BridgeStorage implements StoragePlugin')
    expect(storage).not.toMatch(/private|#private|\bcall</)
  })
})
