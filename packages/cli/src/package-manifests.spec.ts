import * as fs from 'fs'
import * as path from 'path'

const repo = path.resolve(__dirname, '../../..')

interface Manifest {
  name: string
  private?: boolean
  files?: string[]
  scripts?: Record<string, string>
  exports?: Record<string, string | { types?: string; require?: { types?: string } }>
  typesVersions?: Record<string, Record<string, string[]>>
}

const publishable = (): Manifest[] =>
  ['packages', 'packages/plugins'].flatMap(group =>
    fs
      .readdirSync(path.join(repo, group))
      .map(entry => path.join(repo, group, entry, 'package.json'))
      .filter(file => fs.existsSync(file))
      .map(file => JSON.parse(fs.readFileSync(file, 'utf8')) as Manifest)
      .filter(manifest => !manifest.private),
  )

describe('the manifests of the published packages', () => {
  it('map every typed subpath for moduleResolution node10, which ignores "exports"', () => {
    const manifests = publishable()
    expect(manifests.length).toBeGreaterThan(15)
    const subpaths: string[] = []
    for (const manifest of manifests) {
      for (const [subpath, condition] of Object.entries(manifest.exports ?? {})) {
        if (subpath === '.' || typeof condition === 'string') continue
        const types = condition.types ?? condition.require?.types
        if (!types) continue
        subpaths.push(`${manifest.name}${subpath.slice(1)}`)
        expect([manifest.name, subpath, manifest.typesVersions?.['*']?.[subpath.slice(2)]]).toEqual(
          [manifest.name, subpath, [types.replace(/^\.\//, '')]],
        )
      }
    }
    expect(subpaths).toContain('@wearjs/core/devtools')
    expect(subpaths).toContain('@wearjs/ui/schema')
    expect(subpaths).toContain('@wearjs/devtools/model')
  })

  it('contain code of other projects only where a license goes with it', () => {
    // `tsc` compiles file by file. The one package whose build bundles checks
    // its modules against THIRD_PARTY_NOTICES.txt (packages/devtools).
    const bundling = publishable().filter(
      ({ scripts }) =>
        !(scripts?.build ?? '').split(' && ').every(step => /^tsc -p [\w.]+$/.test(step)),
    )
    expect(bundling.map(({ name }) => name)).toEqual(['@wearjs/devtools'])
    // The CLI carries the QuickJS sources and the library built from them.
    const cli = publishable().find(({ name }) => name === '@wearjs/cli')
    expect(cli?.files).toContain('assets')
    expect(fs.readFileSync(path.join(repo, 'packages/cli/assets/quickjs/LICENSE'), 'utf8')).toMatch(
      /^QuickJS[^]*Copyright \(c\)[^]*Fabrice Bellard/,
    )
  })
})
