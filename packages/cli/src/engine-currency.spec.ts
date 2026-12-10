import { execFileSync, spawnSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'

/**
 * The parsing and the comparisons behind
 * `packages/cli/scripts/engine-currency.mjs`, on saved excerpts of the
 * upstream pages (`test/fixtures/engine-currency/`), and the script's
 * `--offline` run on the repository's own records.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const checks = require('../scripts/engine-currency-checks.cjs') as {
  QUICKJS_PAGE: string
  archiveUrl(date: string, base?: string): string
  parseChangelog(text: string): { date: string; text: string }[]
  parseQuickjsPage(html: string, base?: string): { archives: Archive[]; news: string[] }
  quickjsReleases(input: { page: string; changelog: string; base?: string }): Release[]
  securityLines(text: string | undefined): string[]
  quickjsStatus(vendored: string, releases: Release[]): QuickjsStatus
  parseMavenVersions(xml: string): string[]
  compareVersions(a: string, b: string): number
  rhinoStatus(pinned: string, versions: string[]): RhinoStatus
  parseProvenanceMd(text: string): { release?: string; archive?: string; sha256?: string }
  parseRhinoPins(source: string): string[]
  recordProblems(input: Records): string[]
  exitCode(report: Report): number
  formatReport(report: Report & { version: string; rhinoPin?: string }): string
}

interface Archive {
  date: string
  url: string
}
interface Release {
  date: string
  name: string
  archive: string
  linked: boolean
  changes?: string
}
interface QuickjsStatus {
  state: 'current' | 'behind' | 'unknown'
  latest?: Release
  newer?: Release[]
  reason?: string
}
interface RhinoStatus {
  state: 'current' | 'newer-patch' | 'unknown'
  pinned?: string
  line?: string
  listed?: boolean
  latestInLine?: string
  newerInLine?: string[]
  newerLines?: { line: string; latest: string }[]
  reason?: string
}
interface Records {
  version: string
  provenanceMd: string
  provenance: {
    quickjs: string
    quickjsArchive?: { url: string; sha256: string }
    sourceHash: string
    flags: Record<string, { compile: string[] }>
  }
  sourceHash: string
  rhinoPins: string[]
}
interface Report {
  records: string[]
  quickjs?: QuickjsStatus
  archive?: { actual: string; expected: string; matches: boolean }
  rhino?: RhinoStatus
  failures?: string[]
}

const CLI = path.join(__dirname, '..')
const SCRIPT = path.join(CLI, 'scripts', 'engine-currency.mjs')
const fixture = (name: string): string =>
  fs.readFileSync(path.join(CLI, 'test', 'fixtures', 'engine-currency', name), 'utf8')
const page = fixture('quickjs-page.txt')
const changelog = fixture('quickjs-changelog.txt')
const metadata = fixture('rhino-maven-metadata.txt')

/** The pages as they would read after a release on 2026-11-20. */
const withRelease = (date: string, lines: string[]): { page: string; changelog: string } => ({
  page: page
    .replace(
      '<ul>\n  <li>2026-06-04:',
      `<ul>\n  <li>${date}:\n    <ul><li>New release</li></ul>\n  </li>\n  <li>2026-06-04:`,
    )
    .replace(
      '<a href="quickjs-2026-06-04.tar.xz">quickjs-2026-06-04.tar.xz</a>',
      `<a href="quickjs-${date}.tar.xz">quickjs-${date}.tar.xz</a>`,
    ),
  changelog: `${date}:\n\n${lines.map(line => `- ${line}`).join('\n')}\n\n${changelog}`,
})

describe('the QuickJS release pages', () => {
  it('link the source archive of the latest release, not the extras or the binary builds', () => {
    const { archives, news } = checks.parseQuickjsPage(page)
    expect(archives).toEqual([
      { date: '2026-06-04', url: 'https://bellard.org/quickjs/quickjs-2026-06-04.tar.xz' },
    ])
    expect(news).toEqual(['2026-06-04', '2025-09-13', '2025-04-26'])
  })

  it('give a Changelog section per release, newest first', () => {
    const sections = checks.parseChangelog(changelog)
    expect(sections.map(section => section.date)).toEqual([
      '2026-06-04',
      '2025-09-13',
      '2025-04-26',
    ])
    expect(sections[0].text).toMatch(/^- added custom malloc for small blocks/)
    expect(sections[0].text).toContain('- added resizable array buffers')
    expect(sections[0].text).not.toContain('2025-09-13')
  })

  it('list the releases newest first, with the linked archive or the name upstream gives one', () => {
    const releases = checks.quickjsReleases({ page, changelog })
    expect(releases.map(release => [release.name, release.linked])).toEqual([
      ['quickjs-2026-06-04', true],
      ['quickjs-2025-09-13', false],
      ['quickjs-2025-04-26', false],
    ])
    expect(releases[1].archive).toBe('https://bellard.org/quickjs/quickjs-2025-09-13.tar.xz')
    expect(releases[1].changes).toContain('- added Float16Array')
  })

  it('find the vendored release current when it is the newest', () => {
    const status = checks.quickjsStatus('2026-06-04', checks.quickjsReleases({ page, changelog }))
    expect(status.state).toBe('current')
    expect(status.latest?.name).toBe('quickjs-2026-06-04')
  })

  it('find it behind a newer release, with the release, its archive and its changes', () => {
    const pages = withRelease('2026-11-20', [
      'fixed a heap buffer overflow in the regexp compiler',
      'added Array.fromAsync',
      'misc bug fixes',
    ])
    const releases = checks.quickjsReleases(pages)
    const status = checks.quickjsStatus('2026-06-04', releases)
    expect(status.state).toBe('behind')
    expect(status.newer?.map(release => [release.name, release.archive])).toEqual([
      ['quickjs-2026-11-20', 'https://bellard.org/quickjs/quickjs-2026-11-20.tar.xz'],
    ])
    expect(checks.securityLines(status.newer?.[0].changes)).toEqual([
      '- fixed a heap buffer overflow in the regexp compiler',
    ])

    const report = { version: '2026-06-04', rhinoPin: '1.7.15.1', records: [], quickjs: status }
    expect(checks.exitCode(report)).toBe(1)
    const text = checks.formatReport(report)
    expect(text).toContain('error: the vendored release is behind upstream by 1')
    expect(text).toContain(
      'quickjs-2026-11-20 (2026-11-20): https://bellard.org/quickjs/quickjs-2026-11-20.tar.xz',
    )
    expect(text).toContain('    - added Array.fromAsync')
    expect(text).toContain(
      'changelog lines that may concern security: - fixed a heap buffer overflow in the regexp compiler',
    )
    expect(text).toMatch(/Result: failed/)
  })

  it('count a release the Changelog lists before the page does', () => {
    const releases = checks.quickjsReleases({
      page,
      changelog: `2026-12-01:\n\n- misc bug fixes\n\n${changelog}`,
    })
    const status = checks.quickjsStatus('2026-06-04', releases)
    expect(status.state).toBe('behind')
    expect(status.newer?.[0]).toMatchObject({
      name: 'quickjs-2026-12-01',
      archive: 'https://bellard.org/quickjs/quickjs-2026-12-01.tar.xz',
      linked: false,
    })
  })

  it('never report the engine current when nothing was read or upstream lacks the vendored release', () => {
    const empty = checks.quickjsStatus(
      '2026-06-04',
      checks.quickjsReleases({ page: '', changelog: '' }),
    )
    expect(empty.state).toBe('unknown')
    const ahead = checks.quickjsStatus('2027-01-01', checks.quickjsReleases({ page, changelog }))
    expect(ahead.state).toBe('unknown')
    expect(ahead.reason).toContain('no release quickjs-2027-01-01')

    const report = { version: '2026-06-04', records: [], quickjs: empty }
    expect(checks.exitCode(report)).toBe(2)
    const text = checks.formatReport(report)
    expect(text).toContain('error: could not check upstream')
    expect(text).not.toContain('latest upstream release')
    expect(text).toMatch(/Result: incomplete/)
  })
})

describe('the Rhino versions on Maven Central', () => {
  const versions = checks.parseMavenVersions(metadata)

  it('are read from the metadata, in its order, release candidates included', () => {
    expect(versions).toContain('1.7.15.1')
    expect(versions).toContain('1.7.14-RC1')
    expect(versions).toContain('1.7R4')
    expect(versions.indexOf('1.7.15.1')).toBeLessThan(versions.indexOf('1.7.15'))
  })

  it('compare by number, not as text', () => {
    expect(checks.compareVersions('1.7.15.1', '1.7.15')).toBeGreaterThan(0)
    expect(checks.compareVersions('1.7.9', '1.7.10')).toBeLessThan(0)
    expect(checks.compareVersions('1.8.0', '1.7.15.1')).toBeGreaterThan(0)
    expect(checks.compareVersions('1.7.15', '1.7.15.0')).toBe(0)
  })

  it('show the pinned 1.7.15.1 as the latest of its line, with the newer lines beside it', () => {
    const status = checks.rhinoStatus('1.7.15.1', versions)
    expect(status).toMatchObject({
      state: 'current',
      line: '1.7',
      listed: true,
      latestInLine: '1.7.15.1',
      newerInLine: [],
      newerLines: [
        { line: '1.8', latest: '1.8.1' },
        { line: '1.9', latest: '1.9.2' },
      ],
    })
  })

  it('warn of a newer release of the pinned line without failing the check', () => {
    const status = checks.rhinoStatus('1.7.14', versions)
    expect(status.state).toBe('newer-patch')
    expect(status.newerInLine).toEqual(['1.7.14.1', '1.7.15', '1.7.15.1'])
    const report = { version: '2026-06-04', rhinoPin: '1.7.14', records: [], rhino: status }
    expect(checks.exitCode(report)).toBe(0)
    expect(checks.formatReport(report)).toContain(
      'warning: newer release of the 1.7 line: 1.7.14.1, 1.7.15, 1.7.15.1',
    )
  })

  it('are unknown when the metadata names no release', () => {
    expect(checks.rhinoStatus('1.7.15.1', []).state).toBe('unknown')
    expect(checks.rhinoStatus('1.7.15.1', ['1.8.0-RC1']).state).toBe('unknown')
  })
})

describe('the local records of the vendored engine', () => {
  const read = (file: string): string => fs.readFileSync(path.join(CLI, file), 'utf8')
  const plan = (): { sourceHash: string } =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [path.join(CLI, 'scripts', 'build-wearos-engine.mjs'), '--print-plan'],
        {
          encoding: 'utf8',
        },
      ),
    )
  const repository = (): Records => ({
    version: read('assets/quickjs/VERSION').trim(),
    provenanceMd: read('assets/quickjs/PROVENANCE.md'),
    provenance: JSON.parse(read('assets/wearos-engine/provenance.json')),
    sourceHash: plan().sourceHash,
    rhinoPins: checks.parseRhinoPins(read('src/platforms/wearos.ts')),
  })

  it('agree in the repository as it is', () => {
    const records = repository()
    expect(records.rhinoPins).toEqual(['1.7.15.1'])
    expect(checks.parseProvenanceMd(records.provenanceMd)).toEqual({
      release: `quickjs-${records.version}`,
      archive: checks.archiveUrl(records.version),
      sha256: records.provenance.quickjsArchive?.sha256,
    })
    expect(checks.recordProblems(records)).toEqual([])
  })

  it('disagree when VERSION moves without PROVENANCE.md and the Wear OS library', () => {
    const problems = checks.recordProblems({ ...repository(), version: '2026-11-20' })
    expect(problems).toEqual([
      'PROVENANCE.md names the release quickjs-2026-06-04, VERSION quickjs-2026-11-20',
      'PROVENANCE.md names the archive https://bellard.org/quickjs/quickjs-2026-06-04.tar.xz, ' +
        'not https://bellard.org/quickjs/quickjs-2026-11-20.tar.xz',
      'provenance.json was built from QuickJS 2026-06-04, VERSION is 2026-11-20',
      'provenance.json compiles arm64-v8a with -DCONFIG_VERSION="2026-06-04"',
      'provenance.json compiles armeabi-v7a with -DCONFIG_VERSION="2026-06-04"',
      'provenance.json compiles x86_64 with -DCONFIG_VERSION="2026-06-04"',
    ])
  })

  it('disagree when an archive checksum, a source file or the Rhino pin differs', () => {
    const records = repository()
    const otherSha = 'f'.repeat(64)
    const problems = checks.recordProblems({
      ...records,
      provenanceMd: records.provenanceMd.replace(/[0-9a-f]{64}/, otherSha),
      sourceHash: '0'.repeat(64),
      rhinoPins: ['1.7.15.1', '1.7.15'],
    })
    expect(problems).toHaveLength(3)
    expect(problems[0]).toMatch(
      /^provenance\.json records the archive .* PROVENANCE\.md has .* with f{64}$/,
    )
    expect(problems[1]).toMatch(/changed since the Wear OS library was built/)
    expect(problems[2]).toBe(
      'the Wear OS generator pins Rhino 1.7.15.1, 1.7.15; one version expected',
    )
    expect(checks.recordProblems({ ...records, rhinoPins: [] })).toEqual([
      'the Wear OS generator pins Rhino nowhere; one version expected',
    ])
    expect(checks.exitCode({ records: problems })).toBe(1)
  })

  it('fail the check when the upstream archive differs from PROVENANCE.md', () => {
    const archive = { actual: '1'.repeat(64), expected: '2'.repeat(64), matches: false }
    expect(checks.exitCode({ records: [], archive })).toBe(1)
    expect(checks.formatReport({ version: '2026-06-04', records: [], archive })).toContain(
      `error: the upstream archive's sha256 is ${'1'.repeat(64)}, PROVENANCE.md has ${'2'.repeat(64)}`,
    )
  })

  it('pass the offline check of the script, which reads nothing from the network', () => {
    // fetch throws in this run: the offline mode must not call it.
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'data:text/javascript,globalThis.fetch=()=>{throw new Error("network used")}',
        SCRIPT,
        '--offline',
      ],
      { encoding: 'utf8' },
    )
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('upstream: not checked (--offline)')
    expect(result.stdout).toContain('pinned: 1.7.15.1')
    expect(result.stdout).toContain('Result: the records agree; upstream not checked.')
  })
})
