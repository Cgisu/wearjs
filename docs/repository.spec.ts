import * as fs from 'fs'
import * as path from 'path'

/**
 * The repository's address in the manifests and in the text. npm compares
 * `repository.url` with the repository a release was built in, case included
 * (docs.npmjs.com/generating-provenance-statements), so a publish with
 * provenance fails on another spelling of the account.
 */
const ROOT = path.resolve(__dirname, '..')
const REPOSITORY = 'Cgisu/wearjs'
const WEB = `https://github.com/${REPOSITORY}`

/** Folders and files with tracked text. A checkout can hold local files, and copies of the repository, elsewhere. */
const TRACKED = [
  '.github',
  'docs',
  'e2e',
  'examples',
  'packages',
  'scripts',
  'test-support',
  'CHANGELOG.md',
  'CODE_OF_CONDUCT.md',
  'CONTRIBUTING.md',
  'README.md',
  'ROADMAP.md',
  'SECURITY.md',
  'eslint.config.mjs',
  'knip.jsonc',
  'package.json',
  'pnpm-workspace.yaml',
  'vitest.config.mts',
]
const SKIPPED = new Set(['node_modules', 'dist', '.artifacts', '.store', '.build', 'cache'])
const TEXT = /\.(md|json|jsonc|ya?ml|[cm]?[jt]s|html|vue|svg|swift|kts?|gradle|podspec|sh|txt|xml)$/

const filesUnder = (relative: string): string[] => {
  const full = path.join(ROOT, relative)
  if (fs.statSync(full).isFile()) return [relative]
  return fs
    .readdirSync(full, { withFileTypes: true })
    .filter(entry => !SKIPPED.has(entry.name))
    .flatMap(entry => {
      const child = `${relative}/${entry.name}`
      if (entry.isDirectory()) return filesUnder(child)
      return entry.isFile() && TEXT.test(entry.name) ? [child] : []
    })
}

/** The spellings of the repository in `text` that are not the account's own. */
const misspelled = (text: string): string[] =>
  [...text.matchAll(/\b([\w-]+\/wearjs)\b/gi)]
    .map(match => match[1])
    .filter(name => name !== REPOSITORY && name.toLowerCase() === REPOSITORY.toLowerCase())

const manifests = ['.', 'packages', 'packages/plugins'].flatMap(group =>
  (group === '.' ? ['.'] : fs.readdirSync(path.join(ROOT, group)).map(name => `${group}/${name}`))
    .filter(folder => fs.existsSync(path.join(ROOT, folder, 'package.json')))
    .map(folder => ({
      folder,
      manifest: JSON.parse(fs.readFileSync(path.join(ROOT, folder, 'package.json'), 'utf8')),
    })),
)

describe('the address of the repository', () => {
  it('covers the root and every package', () => {
    expect(manifests.length).toBeGreaterThan(20)
  })

  it.each(manifests)('is the one spelling in the manifest of $folder', ({ folder, manifest }) => {
    expect(manifest.repository).toEqual({
      type: 'git',
      url: `git+${WEB}.git`,
      ...(folder === '.' ? {} : { directory: folder }),
    })
    expect(manifest.homepage).toBe('https://wearjs.dev')
    expect(manifest.bugs).toEqual({ url: `${WEB}/issues` })
  })

  it('tells another spelling apart', () => {
    const other = REPOSITORY.toLowerCase()
    expect(misspelled(`see https://github.com/${other}/issues`)).toEqual([other])
    expect(misspelled(`${WEB}.git @wearjs/core other/wearjs`)).toEqual([])
  })

  it('has one spelling in the tracked text', () => {
    const files = TRACKED.flatMap(filesUnder)
    expect(files).toContain('CONTRIBUTING.md')
    expect(files).toContain('packages/core/README.md')
    const found = files.flatMap(file =>
      misspelled(fs.readFileSync(path.join(ROOT, file), 'utf8')).map(name => `${file}: ${name}`),
    )
    expect(found).toEqual([])
  })
})
