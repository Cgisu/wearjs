import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { parseReleaseTag, publishablePackages, versionProblems } from '../scripts/release-tag.mjs'

/**
 * `scripts/release-tag.mjs`, which the release workflow runs before it
 * publishes: the tag must name the version of every publishable package, and
 * the dist-tag comes from the tag. The spec lives here because no test
 * project collects `scripts/`; CONTRIBUTING.md describes the release.
 */
const ROOT = path.resolve(__dirname, '..')
const SCRIPT = path.join(ROOT, 'scripts', 'release-tag.mjs')

describe('parseReleaseTag', () => {
  it.each([
    ['v1.2.3', '1.2.3', 'latest', null],
    ['v0.0.0', '0.0.0', 'latest', null],
    ['v10.20.30', '10.20.30', 'latest', null],
    ['v0.2.0-alpha.1', '0.2.0-alpha.1', 'next', 'alpha'],
    ['v0.2.0-alpha', '0.2.0-alpha', 'next', 'alpha'],
    ['v1.0.0-beta.2', '1.0.0-beta.2', 'next', 'beta'],
    ['v1.0.0-rc.0', '1.0.0-rc.0', 'next', 'rc'],
    ['v1.0.0-next.12', '1.0.0-next.12', 'next', null],
  ])('%s is version %s under %s, with the stage tag %s', (tag, version, distTag, stageTag) => {
    expect(parseReleaseTag(tag)).toEqual({ version, distTag, stageTag })
  })

  it.each([
    // A numeric or unknown prerelease, which would give a numeric or arbitrary dist-tag.
    'v1.0.0-0',
    'v1.0.0-1.alpha',
    'v1.0.0-latest',
    'v1.0.0-Alpha',
    'v1.0.0-preview.1',
    'v1.0.0-alpha.1.2',
    'v1.0.0-alpha.01',
    'v1.0.0-alpha-1',
    'v1.0.0-',
    // Build metadata, a missing `v`, an incomplete or padded version.
    'v1.0.0-alpha.1+build',
    'v1.0.0+build',
    '1.0.0',
    'V1.0.0',
    'v1.2',
    'v1.2.3.4',
    'v01.2.3',
    'v1.2.3 ',
    '',
  ])('refuses %j', tag => {
    expect(() => parseReleaseTag(tag)).toThrow(/release tag/)
  })
})

describe('versionProblems', () => {
  const pkg = (name: string, version: string) => ({ name, version })

  it('accepts packages that all have the version', () => {
    expect(versionProblems('0.2.0', [pkg('a', '0.2.0'), pkg('b', '0.2.0')])).toEqual([])
  })

  it('names each package at another version', () => {
    expect(
      versionProblems('0.2.0', [pkg('a', '0.2.0'), pkg('b', '0.1.0'), pkg('c', '0.2.0-alpha.1')]),
    ).toEqual(['b is at 0.1.0, the tag names 0.2.0', 'c is at 0.2.0-alpha.1, the tag names 0.2.0'])
  })

  it('fails with no package', () => {
    expect(versionProblems('0.2.0', [])).toEqual(['no publishable package found'])
  })
})

describe('the repository', () => {
  const packages = publishablePackages(ROOT)

  it('lists the non-private packages under packages/', () => {
    const names = packages.map(p => p.name)
    expect(names).toContain('@wearjs/core')
    expect(names).toContain('@wearjs/cli')
    expect(names).toContain('create-wear')
    // Private: not published.
    expect(names).not.toContain('wearjs-vscode')
    expect(names).not.toContain('@wearjs/chrome-extension')
    expect(names).not.toContain('wearjs')
  })

  it('passes for a tag of its version and fails for another, as a script', () => {
    const version = packages[0].version
    const output = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'release-tag-')), 'output')
    const env = { ...process.env, GITHUB_OUTPUT: output }
    const ok = spawnSync(process.execPath, [SCRIPT, `v${version}`], { encoding: 'utf8', env })
    expect(ok.status).toBe(0)
    const { distTag, stageTag } = parseReleaseTag(`v${version}`)
    expect(ok.stdout).toBe(`${distTag}\n`)
    const written = [
      `dist-tag=${distTag}`,
      `stage-tag=${stageTag ?? ''}`,
      `version=${version}`,
      `packages=${packages.map(p => p.name).join(' ')}`,
      '',
    ].join('\n')
    expect(fs.readFileSync(output, 'utf8')).toBe(written)

    const other = spawnSync(process.execPath, [SCRIPT, 'v99.0.0'], { encoding: 'utf8', env })
    expect(other.status).toBe(1)
    expect(other.stdout).toBe('')
    expect(other.stderr).toContain('the tag names 99.0.0')
    expect(fs.readFileSync(output, 'utf8')).toBe(written)
  })
})
