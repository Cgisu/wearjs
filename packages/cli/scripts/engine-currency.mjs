/* global process, console, fetch, AbortSignal */
// Checks the bundled engines against their upstream releases and the local
// records against each other (SECURITY.md, control 6).
//
// Usage: node packages/cli/scripts/engine-currency.mjs [--offline]
//   (none)      read the QuickJS page and Changelog (bellard.org), download
//               the archive of the vendored release to compare its sha256
//               with PROVENANCE.md, and read Rhino's Maven Central metadata
//   --offline   only the local records: VERSION, PROVENANCE.md, the
//               provenance.json of the prebuilt Wear OS library, the source
//               hash of the files it was built from, and the Rhino pin
//
// Exit code: 1 when the vendored QuickJS is behind the latest upstream
// release or a record disagrees, 2 when a source could not be read, 0
// otherwise. A newer Rhino is a warning: Rhino is an interim fallback.
// The requests carry no information about the project.
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sourceHash } from './build-wearos-engine.mjs'

const checks = createRequire(import.meta.url)('./engine-currency-checks.cjs')
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = file => fs.readFileSync(path.join(cli, file), 'utf8')

const REQUEST = {
  headers: { 'User-Agent': 'engine-currency-check' },
  redirect: 'follow',
}

const download = async url => {
  const response = await fetch(url, { ...REQUEST, signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response
}

const main = async () => {
  const offline = process.argv.slice(2).includes('--offline')
  const version = read('assets/quickjs/VERSION').trim()
  const provenanceMd = read('assets/quickjs/PROVENANCE.md')
  const rhinoPins = checks.parseRhinoPins(read('src/platforms/wearos.ts'))
  const records = checks.recordProblems({
    version,
    provenanceMd,
    provenance: JSON.parse(read('assets/wearos-engine/provenance.json')),
    sourceHash: sourceHash(),
    rhinoPins,
  })
  const report = { version, rhinoPin: rhinoPins[0], records, failures: [] }

  if (!offline) {
    try {
      const [page, changelog] = await Promise.all([
        download(checks.QUICKJS_PAGE).then(r => r.text()),
        download(checks.QUICKJS_CHANGELOG).then(r => r.text()),
      ])
      report.quickjs = checks.quickjsStatus(
        version,
        checks.quickjsReleases({ page, changelog, base: checks.QUICKJS_PAGE }),
      )
    } catch (error) {
      report.quickjs = { state: 'unknown', reason: error.message }
    }

    // The archive of the vendored release, from the address the records name
    // only when they agree on it.
    const expected = checks.parseProvenanceMd(provenanceMd)
    if (expected.sha256 && expected.archive === checks.archiveUrl(version)) {
      try {
        const bytes = Buffer.from(await (await download(expected.archive)).arrayBuffer())
        const actual = createHash('sha256').update(bytes).digest('hex')
        report.archive = { actual, expected: expected.sha256, matches: actual === expected.sha256 }
      } catch (error) {
        report.failures.push(`could not download ${expected.archive}: ${error.message}`)
      }
    }

    if (report.rhinoPin !== undefined) {
      try {
        const xml = await (await download(checks.RHINO_METADATA)).text()
        report.rhino = checks.rhinoStatus(report.rhinoPin, checks.parseMavenVersions(xml))
      } catch (error) {
        report.rhino = { state: 'unknown', reason: error.message }
      }
    }
  }

  console.log(checks.formatReport(report))
  process.exitCode = checks.exitCode(report)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 2
})
