'use strict'
// The parsing and the comparisons behind engine-currency.mjs: the upstream
// QuickJS releases (download page and Changelog) and the local records of the
// vendored engine (VERSION, PROVENANCE.md, the provenance.json of the prebuilt
// Wear OS library). Pure functions on text, so a spec can run them on saved
// excerpts of the pages.

const { URL } = require('node:url')

/** Where QuickJS is released; the archives sit beside the page. */
const QUICKJS_PAGE = 'https://bellard.org/quickjs/'
const QUICKJS_CHANGELOG = 'https://bellard.org/quickjs/Changelog'

const isDate = text =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`))

/** The archive name upstream gives a release: quickjs-<date>.tar.xz. */
const archiveUrl = (date, base = QUICKJS_PAGE) => new URL(`quickjs-${date}.tar.xz`, base).href

/**
 * The sections of the QuickJS Changelog, in the order of the file (newest
 * first): `{ date, text }` for each `YYYY-MM-DD:` heading.
 */
function parseChangelog(text) {
  const sections = []
  let current
  for (const line of text.split(/\r?\n/)) {
    const heading = /^(\d{4}-\d{2}-\d{2}):\s*$/.exec(line)
    if (heading && isDate(heading[1])) {
      current = { date: heading[1], lines: [] }
      sections.push(current)
    } else if (current) {
      current.lines.push(line)
    }
  }
  return sections.map(section => ({ date: section.date, text: section.lines.join('\n').trim() }))
}

/**
 * What the QuickJS page names: the source archives it links
 * (`quickjs-<date>.tar.xz`, not the extras or the binary builds), resolved
 * against the page, and the dates of its news entries.
 */
function parseQuickjsPage(html, base = QUICKJS_PAGE) {
  const archives = []
  for (const match of html.matchAll(/href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const href = match[1] ?? match[2] ?? match[3]
    const name = /(?:^|\/)quickjs-(\d{4}-\d{2}-\d{2})\.tar\.xz$/.exec(href)
    if (name && isDate(name[1])) archives.push({ date: name[1], url: new URL(href, base).href })
  }
  const news = []
  for (const match of html.matchAll(/<li>\s*(\d{4}-\d{2}-\d{2})\s*:/gi)) {
    if (isDate(match[1])) news.push(match[1])
  }
  return { archives, news }
}

/**
 * The upstream releases, newest first: every date the page links an archive
 * for, lists as news, or the Changelog has a section for. `archive` is the
 * linked URL, or the name upstream gives its archives when the page links
 * none for that date (it links only the latest).
 */
function quickjsReleases({ page, changelog, base = QUICKJS_PAGE }) {
  const { archives, news } = parseQuickjsPage(page, base)
  const sections = parseChangelog(changelog)
  const dates = new Set([...archives.map(a => a.date), ...news, ...sections.map(s => s.date)])
  return [...dates]
    .sort()
    .reverse()
    .map(date => {
      const linked = archives.find(a => a.date === date)
      return {
        date,
        name: `quickjs-${date}`,
        archive: linked ? linked.url : archiveUrl(date, base),
        linked: Boolean(linked),
        changes: sections.find(s => s.date === date)?.text,
      }
    })
}

/** Changelog lines that name a fix of a kind that can matter for security. */
function securityLines(text) {
  return (text ?? '')
    .split('\n')
    .map(line => line.trim())
    .filter(line =>
      /secur|cve|vulnerab|overflow|use[- ]after[- ]free|out[- ]of[- ]bounds|double free|crash|sanitiz|memory (leak|corruption)/i.test(
        line,
      ),
    )
}

/**
 * The vendored release against the upstream list: `current` when it is the
 * newest, `behind` with the newer releases, `unknown` when nothing was parsed
 * or upstream lists nothing as new as the vendored release.
 */
function quickjsStatus(vendored, releases) {
  if (releases.length === 0) {
    return { state: 'unknown', reason: 'no release could be read from the upstream pages' }
  }
  const latest = releases[0]
  const newer = releases.filter(release => release.date > vendored)
  if (newer.length > 0) return { state: 'behind', latest, newer }
  if (!releases.some(release => release.date === vendored)) {
    return {
      state: 'unknown',
      latest,
      reason: `upstream lists no release quickjs-${vendored}; its newest is ${latest.name}`,
    }
  }
  return { state: 'current', latest, newer: [] }
}

/** The release, archive and archive checksum PROVENANCE.md records. */
function parseProvenanceMd(text) {
  const field = pattern => pattern.exec(text)?.[1]
  return {
    release: field(/^- Release:\s*(\S+)\s*$/m),
    archive: field(/^- Archive:\s*(\S+)\s*$/m),
    sha256: field(/^- Archive sha256:\s*`?([0-9a-f]{64})`?/m),
  }
}

/**
 * The disagreements between the local records of the vendored engine:
 * VERSION, PROVENANCE.md, the provenance.json of the prebuilt Wear OS library
 * (`provenance`) and the source hash computed from the files now. An empty
 * list means they agree.
 */
function recordProblems({ version, provenanceMd, provenance, sourceHash }) {
  const problems = []
  if (!isDate(version)) problems.push(`VERSION is "${version}", not a release date`)
  const md = parseProvenanceMd(provenanceMd)
  const name = `quickjs-${version}`
  if (md.release !== name) {
    problems.push(`PROVENANCE.md names the release ${md.release ?? '(none)'}, VERSION ${name}`)
  }
  if (md.archive !== archiveUrl(version)) {
    problems.push(
      `PROVENANCE.md names the archive ${md.archive ?? '(none)'}, not ${archiveUrl(version)}`,
    )
  }
  if (md.sha256 === undefined) problems.push('PROVENANCE.md records no archive sha256')
  if (provenance.quickjs !== version) {
    problems.push(
      `provenance.json was built from QuickJS ${provenance.quickjs}, VERSION is ${version}`,
    )
  }
  for (const [abi, flags] of Object.entries(provenance.flags ?? {})) {
    const defined = flags.compile.filter(flag => flag.startsWith('-DCONFIG_VERSION='))
    if (defined.length !== 1 || defined[0] !== `-DCONFIG_VERSION="${version}"`) {
      problems.push(
        `provenance.json compiles ${abi} with ${defined.join(' ') || 'no CONFIG_VERSION'}`,
      )
    }
  }
  const recorded = provenance.quickjsArchive
  if (recorded?.url !== md.archive || recorded?.sha256 !== md.sha256) {
    problems.push(
      `provenance.json records the archive ${recorded?.url ?? '(none)'} with sha256 ` +
        `${recorded?.sha256 ?? '(none)'}; PROVENANCE.md has ${md.archive} with ${md.sha256}`,
    )
  }
  if (provenance.sourceHash !== sourceHash) {
    problems.push(
      'the QuickJS sources, the shim or the JNI layer changed since the Wear OS library was built ' +
        `(source hash ${sourceHash}, provenance.json ${provenance.sourceHash})`,
    )
  }
  return problems
}

/**
 * The exit code: 1 when the vendored engine is behind upstream or a record
 * disagrees, 2 when something could not be checked, 0 otherwise.
 */
function exitCode({ records, quickjs, archive, failures = [] }) {
  if (records.length > 0 || quickjs?.state === 'behind' || archive?.matches === false) return 1
  if (failures.length > 0 || quickjs?.state === 'unknown') return 2
  return 0
}

/** The plain report of one run. `quickjs` and `archive` are absent offline. */
function formatReport({ version, records, quickjs, archive, failures = [] }) {
  const out = []
  out.push('QuickJS, the bundled engine')
  out.push(`  vendored: quickjs-${version} (packages/cli/assets/quickjs/VERSION)`)
  if (quickjs === undefined) {
    out.push('  upstream: not checked (--offline)')
  } else if (quickjs.state === 'unknown') {
    out.push(`  error: could not check upstream: ${quickjs.reason}`)
  } else {
    out.push(`  upstream latest: ${quickjs.latest.name}, ${quickjs.latest.archive}`)
    if (quickjs.state === 'current') {
      out.push('  ok: the vendored release is the latest upstream release')
    } else {
      out.push(`  error: the vendored release is behind upstream by ${quickjs.newer.length}`)
      for (const release of quickjs.newer) {
        out.push(`  ${release.name} (${release.date}): ${release.archive}`)
        if (release.changes) {
          for (const line of release.changes.split('\n')) out.push(`    ${line}`)
          const flagged = securityLines(release.changes)
          out.push(
            flagged.length > 0
              ? `    changelog lines that may concern security: ${flagged.join('; ')}`
              : '    the changelog names no security fix',
          )
        } else {
          out.push('    no changelog section for this release')
        }
      }
    }
  }
  out.push('')
  out.push('Records')
  if (records.length === 0) {
    out.push(
      `  ok: VERSION, PROVENANCE.md and the Wear OS library's provenance.json agree on ` +
        `quickjs-${version}, its archive and checksum, and the source hash`,
    )
  } else {
    for (const problem of records) out.push(`  error: ${problem}`)
  }
  if (archive !== undefined) {
    out.push(
      archive.matches
        ? `  ok: the upstream archive's sha256 equals PROVENANCE.md's (${archive.actual})`
        : `  error: the upstream archive's sha256 is ${archive.actual}, PROVENANCE.md has ${archive.expected}`,
    )
  }
  for (const failure of failures) out.push(`error: ${failure}`)
  out.push('')
  const code = exitCode({ records, quickjs, archive, failures })
  out.push(
    code === 0
      ? quickjs === undefined
        ? 'Result: the records agree; upstream not checked.'
        : 'Result: current, the records agree.'
      : code === 1
        ? 'Result: failed: the engine is behind upstream or the records disagree.'
        : 'Result: incomplete: a source could not be checked.',
  )
  return out.join('\n')
}

module.exports = {
  QUICKJS_PAGE,
  QUICKJS_CHANGELOG,
  archiveUrl,
  parseChangelog,
  parseQuickjsPage,
  quickjsReleases,
  securityLines,
  quickjsStatus,
  parseProvenanceMd,
  recordProblems,
  exitCode,
  formatReport,
}
