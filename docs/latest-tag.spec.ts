import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { compareVersions, movesLatest, movesNext } from '../scripts/latest-tag.mjs'

/**
 * `scripts/latest-tag.mjs`, which the release workflow runs after it
 * publishes: npm's `latest` follows the newest prerelease until a version
 * without a prerelease part exists, and `next` moves to such a version unless
 * a newer prerelease has it. The spec lives here because no test
 * project collects `scripts/`.
 */
const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'latest-tag.mjs')

describe('compareVersions', () => {
  it('orders versions as Semantic Versioning does', () => {
    const ordered = [
      '0.2.0-alpha',
      '0.2.0-alpha.1',
      '0.2.0-alpha.2',
      '0.2.0-alpha.10',
      '0.2.0-beta.1',
      '0.2.0-rc.1',
      '0.2.0',
      '0.2.1-alpha.1',
      '0.10.0',
      '1.0.0-1',
      '1.0.0-alpha',
      '1.0.0',
    ]
    ordered.forEach((a, i) =>
      ordered.forEach((b, j) => {
        expect([a, b, Math.sign(compareVersions(a, b))]).toEqual([a, b, Math.sign(i - j)])
      }),
    )
  })
})

describe('movesLatest', () => {
  it.each([
    ['0.2.0-alpha.1', '0.2.0-alpha.2', true],
    ['0.2.0-alpha.9', '0.2.0-alpha.10', true],
    ['0.2.0-rc.1', '0.2.0', true],
    // The first publish: npm has pointed latest at it already.
    ['0.2.0-alpha.1', '0.2.0-alpha.1', false],
    // An older line.
    ['0.3.0-alpha.1', '0.2.0-beta.4', false],
    // A release exists: a prerelease never replaces it.
    ['1.0.0', '1.1.0-alpha.1', false],
    ['1.0.0', '1.1.0', false],
  ])('from %s to %s: %s', (current, version, moves) => {
    expect(movesLatest(current, version)).toBe(moves)
  })
})

describe('movesNext', () => {
  it.each([
    ['0.2.0-alpha.2', '1.0.0', true],
    ['1.0.0-rc.1', '1.0.0', true],
    ['1.0.0', '1.0.1', true],
    // A package first published after 1.0.
    ['', '1.0.0', true],
    // The next minor has started.
    ['1.1.0-alpha.1', '1.0.1', false],
    ['1.0.0', '1.0.0', false],
    // The publish has put a prerelease under next.
    ['1.0.0', '1.1.0-alpha.1', false],
  ])('from "%s" to %s: %s', (current, version, moves) => {
    expect(movesNext(current, version)).toBe(moves)
  })
})

describe('the script', () => {
  /** Runs the script with an `npm` that answers `view` from the tags and records every other call. */
  const run = (
    latest: Record<string, string>,
    args: string[],
    next: Record<string, string> = {},
  ) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'latest-tag-'))
    const calls = path.join(dir, 'calls')
    fs.writeFileSync(calls, '')
    fs.writeFileSync(
      path.join(dir, 'npm'),
      `#!${process.execPath}
const [command, ...rest] = process.argv.slice(2)
const latest = ${JSON.stringify(latest)}
const next = ${JSON.stringify(next)}
if (command === 'view') {
  if (!(rest[0] in latest)) process.exit(1)
  const tags = { 'dist-tags.latest': latest, 'dist-tags.next': next }[rest[1]]
  console.log(tags[rest[0]] ?? '')
} else {
  require('fs').appendFileSync(${JSON.stringify(calls)}, [command, ...rest].join(' ') + '\\n')
}
`,
      { mode: 0o755 },
    )
    const result = spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
    })
    const recorded = fs.readFileSync(calls, 'utf8')
    fs.rmSync(dir, { recursive: true, force: true })
    return { ...result, calls: recorded }
  }

  it('moves latest of the packages that have no release, and of no other', () => {
    const result = run({ a: '0.2.0-alpha.1', '@s/b': '1.0.0' }, ['0.2.0-alpha.2', 'a', '@s/b'])
    expect(result.status).toBe(0)
    expect(result.calls).toBe('dist-tag add a@0.2.0-alpha.2 latest\n')
    expect(result.stdout).toBe(
      'a: latest moves from 0.2.0-alpha.1 to 0.2.0-alpha.2\n@s/b: latest stays at 1.0.0\n',
    )
  })

  it('moves next to a release, and leaves it at a newer prerelease', () => {
    const result = run({ a: '1.0.1', b: '1.0.1', c: '1.0.1' }, ['1.0.1', 'a', 'b', 'c'], {
      a: '1.0.0-rc.1',
      b: '1.1.0-alpha.1',
    })
    expect(result.status).toBe(0)
    expect(result.calls).toBe('dist-tag add a@1.0.1 next\ndist-tag add c@1.0.1 next\n')
    expect(result.stdout).toBe(
      [
        'a: latest stays at 1.0.1',
        'a: next moves from 1.0.0-rc.1 to 1.0.1',
        'b: latest stays at 1.0.1',
        'b: next stays at 1.1.0-alpha.1',
        'c: latest stays at 1.0.1',
        'c: next moves from no version to 1.0.1',
        '',
      ].join('\n'),
    )
  })

  it('fails when a package cannot be read, after it handled the others', () => {
    const result = run({ b: '0.2.0-alpha.1' }, ['0.2.0-alpha.2', 'missing', 'b'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('cannot read the latest version of missing')
    expect(result.calls).toBe('dist-tag add b@0.2.0-alpha.2 latest\n')
  })

  it('needs a version and a package', () => {
    expect(run({}, ['0.2.0-alpha.2']).status).toBe(2)
  })
})
