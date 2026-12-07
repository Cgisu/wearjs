import * as fs from 'fs'
import * as path from 'path'

const repo = path.resolve(__dirname, '../../..')

interface Manifest {
  name: string
  private?: boolean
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
})
