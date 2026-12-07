import * as fs from 'fs'
import * as path from 'path'

const packageDir = path.resolve(__dirname, '..')
const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'))

const sourcesIn = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourcesIn(file)
    return /\.(ts|vue)$/.test(entry.name) && !entry.name.endsWith('.spec.ts') ? [file] : []
  })

describe('the package manifest', () => {
  it('lists vue as an optional peer dependency and builds against it', () => {
    expect(manifest.dependencies?.vue).toBeUndefined()
    expect(manifest.peerDependencies.vue).toMatch(/^\^3\./)
    expect(manifest.peerDependenciesMeta.vue).toEqual({ optional: true })
    expect(manifest.devDependencies.vue).toMatch(/^3\.\d+\.\d+$/)
  })

  it('gives each entry with an ES module build a declaration file in that format', () => {
    for (const subpath of ['.', './model', './host']) {
      const entry = manifest.exports[subpath]
      expect(entry.import.default).toMatch(/\.mjs$/)
      expect(entry.import.types).toBe(entry.require.types.replace(/\.d\.ts$/, '.d.mts'))
      expect(entry.require.default).toMatch(/\.cjs$/)
    }
    expect(manifest.scripts['build:types']).toContain('scripts/esm-types.mjs')
  })

  it('keeps vue out of the model and the host entries', () => {
    const files = [
      path.join(packageDir, 'src/host.ts'),
      ...sourcesIn(path.join(packageDir, 'src/model')),
    ]
    const importing = files.filter(file =>
      /from ['"]vue['"]|require\(['"]vue['"]\)/.test(fs.readFileSync(file, 'utf8')),
    )
    expect(importing).toEqual([])
  })
})
