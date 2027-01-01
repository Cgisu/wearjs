import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  NOTES_LIMIT,
  changelogSection,
  releaseNotes,
  unwrapped,
} from '../scripts/release-notes.mjs'

/**
 * `scripts/release-notes.mjs`, which the release workflow runs before it
 * publishes: the page of a release on GitHub shows the version's section of
 * CHANGELOG.md. The spec lives here because no test project collects
 * `scripts/`; CONTRIBUTING.md describes the release.
 */
const ROOT = path.resolve(__dirname, '..')
const SCRIPT = path.join(ROOT, 'scripts', 'release-notes.mjs')
const REPOSITORY = 'https://github.com/example/app'

const CHANGELOG = [
  '# Changelog',
  '',
  '## [Unreleased]',
  '',
  '## [1.0.0] - 2027-01-10',
  '',
  '### Added',
  '',
  '- A page ([guide](docs/guide/a.md#part), [site](https://example.com/x), [above](#top)).',
  '',
  '## [1.0.0-rc.1] - 2027-01-02',
  '',
  '### Fixed',
  '',
  '- A crash.',
  '',
].join('\n')

describe('changelogSection', () => {
  it('is the text between the heading of the version and the next one', () => {
    expect(changelogSection(CHANGELOG, '1.0.0')).toMatch(/^### Added\n\n- A page .*\.$/)
    expect(changelogSection(CHANGELOG, '1.0.0-rc.1')).toBe('### Fixed\n\n- A crash.')
  })

  it('fails for a version without a section and for an empty section', () => {
    expect(() => changelogSection(CHANGELOG, '2.0.0')).toThrow(
      'CHANGELOG.md has no section "## [2.0.0]"',
    )
    expect(() => changelogSection(CHANGELOG, 'Unreleased')).toThrow('is empty')
  })
})

describe('unwrapped', () => {
  it('puts each paragraph and each list item on one line', () => {
    const wrapped = [
      'The first',
      'release.',
      '',
      '### Added',
      '- An item',
      '  of two lines.',
      '- Another item:',
      '  1. a step',
      '     with more',
      '  2. a step',
      '',
      '  A paragraph of',
      '  the item.',
    ]
    expect(unwrapped(wrapped.join('\n')).split('\n')).toEqual([
      'The first release.',
      '',
      '### Added',
      '- An item of two lines.',
      '- Another item:',
      '  1. a step with more',
      '  2. a step',
      '',
      '  A paragraph of the item.',
    ])
  })

  it('leaves code and tables as they are', () => {
    const kept = ['Run', '```sh', 'one', 'two', '```', '| a | b |', '| - | - |', '| 1 | 2 |']
    expect(unwrapped(kept.join('\n'))).toBe(kept.join('\n'))
  })
})

describe('releaseNotes', () => {
  it('links the files of the repository at the tag and leaves other links as they are', () => {
    expect(releaseNotes(CHANGELOG, 'v1.0.0', REPOSITORY)).toBe(
      '### Added\n\n' +
        `- A page ([guide](${REPOSITORY}/blob/v1.0.0/docs/guide/a.md#part), ` +
        '[site](https://example.com/x), [above](#top)).\n',
    )
  })

  it('cuts a long section after a whole line and links the changelog', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `- Change ${i}.`)
    const long = ['## [1.0.0] - 2027-01-10', '', ...lines, ''].join('\n')
    const notes = releaseNotes(long, 'v1.0.0', REPOSITORY, 1000)
    expect(notes.length).toBeLessThanOrEqual(1000)
    expect(notes).toMatch(
      /- Change \d+\.\n\nThe other changes are in the \[changelog\]\(\S+\)\.\n$/,
    )
    expect(NOTES_LIMIT).toBe(125_000)
  })

  it('refuses a tag that is not a release tag', () => {
    expect(() => releaseNotes(CHANGELOG, '1.0.0', REPOSITORY)).toThrow('release tag "1.0.0"')
  })
})

describe('the script', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })

  it('writes the notes of a version this changelog has', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-notes-'))
    try {
      const file = path.join(dir, 'release', 'notes.md')
      const result = run('v0.2.0-alpha.1', file)
      expect(result.stderr).toBe('')
      expect(result.status).toBe(0)
      expect(fs.readFileSync(file, 'utf8')).toMatch(/^### /)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('fails with the reason, and with the usage when an argument is missing', () => {
    const missing = run('v99.0.0', path.join(os.tmpdir(), 'unused.md'))
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain('CHANGELOG.md has no section "## [99.0.0]"')
    expect(run('v1.0.0').status).toBe(2)
  })
})
