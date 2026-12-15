// Checks that each published package carries npm's provenance statement.
//
//   node scripts/provenance.mjs public 0.2.0-alpha.2 @wearjs/core @wearjs/ui
//
// npm records provenance only for a package published from a public source
// repository (docs.npmjs.com/trusted-publishers). The release workflow turns
// it on from the repository's visibility and runs this script after the
// publish: from a public repository every package must carry the statement,
// from a private one none can, and the script says so and passes. A
// visibility it cannot read fails, so a release from a public repository
// cannot go out without the statement unnoticed.
import { spawnSync } from 'node:child_process'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The prefix of the predicate type of npm's provenance statements (SLSA provenance). */
export const SLSA_PROVENANCE = 'https://slsa.dev/provenance/'

/**
 * Whether the predicate type `npm view` printed for a version names a
 * provenance statement.
 *
 * @param {string} predicateType
 * @returns {boolean}
 */
export function isProvenance(predicateType) {
  return predicateType.trim().startsWith(SLSA_PROVENANCE)
}

const npm = args => spawnSync('npm', args, { encoding: 'utf8' })

/** The registry can answer for a version a few seconds after its publish. */
const ATTEMPTS = 6
const pause = Number(process.env.WEAR_PROVENANCE_PAUSE_MS ?? 10_000)
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

function predicateOf(spec) {
  for (let attempt = 1; ; attempt++) {
    const view = npm(['view', spec, 'dist.attestations.provenance.predicateType'])
    const answer = view.status === 0 ? (view.stdout ?? '').trim() : ''
    if (answer !== '' || attempt === ATTEMPTS) return answer
    sleep(pause)
  }
}

function main([visibility, version, ...packages]) {
  if (visibility === undefined || version === undefined || packages.length === 0) {
    console.error('usage: node scripts/provenance.mjs <visibility> <version> <package>...')
    return 2
  }
  if (visibility === '') {
    console.error('provenance: the visibility of the repository is unknown')
    return 1
  }
  if (visibility !== 'public') {
    console.log(`provenance: none, the repository is ${visibility}`)
    return 0
  }
  let failed = false
  for (const name of packages) {
    const predicate = predicateOf(`${name}@${version}`)
    if (isProvenance(predicate)) {
      console.log(`${name}@${version}: provenance ${predicate}`)
    } else {
      console.error(`provenance: ${name}@${version} carries no provenance statement`)
      failed = true
    }
  }
  return failed ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
