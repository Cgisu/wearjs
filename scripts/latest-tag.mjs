// Keeps npm's `latest` on the newest prerelease while no release exists, and
// `next` from staying behind a release.
//
//   node scripts/latest-tag.mjs 0.2.0-alpha.2 @wearjs/core @wearjs/ui
//
// npm pointed `latest` at the first version of each package, a prerelease
// published under `next`. A later prerelease moves `next` only, so an
// install without a tag would keep getting the first one. The release
// workflow runs this script after it publishes: `latest` moves from a
// prerelease to a newer version, and stays where it is once it names a
// version without a prerelease part.
//
// A version without a prerelease part publishes under `latest` alone. The
// script then moves `next` to it as well, when `next` names an older version
// or none; a newer prerelease keeps `next`.
import { spawnSync } from 'node:child_process'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const parse = version => {
  const [release, ...rest] = version.split('-')
  const prerelease = rest.join('-')
  return {
    numbers: release.split('.').map(Number),
    labels: prerelease === '' ? [] : prerelease.split('.'),
  }
}

/** Two prerelease identifiers in the order of Semantic Versioning: numbers below words. */
const compareLabels = (a, b) => {
  const [numberA, numberB] = [a, b].map(label => /^\d+$/.test(label))
  if (numberA && numberB) return Number(a) - Number(b)
  if (numberA !== numberB) return numberA ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Negative when `a` comes before `b` in the order of Semantic Versioning,
 * positive when it comes after, 0 when they are equal.
 *
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareVersions(a, b) {
  const [left, right] = [parse(a), parse(b)]
  for (let index = 0; index < 3; index++) {
    const difference = left.numbers[index] - right.numbers[index]
    if (difference !== 0) return difference
  }
  if (left.labels.length === 0 || right.labels.length === 0) {
    return right.labels.length - left.labels.length
  }
  for (let index = 0; index < Math.min(left.labels.length, right.labels.length); index++) {
    const difference = compareLabels(left.labels[index], right.labels[index])
    if (difference !== 0) return difference
  }
  return left.labels.length - right.labels.length
}

/**
 * Whether `latest` moves to the version that was published.
 *
 * @param {string} current the version `latest` names
 * @param {string} version the published version
 * @returns {boolean}
 */
export function movesLatest(current, version) {
  return current.includes('-') && compareVersions(version, current) > 0
}

/**
 * Whether `next` moves to the version that was published. A prerelease is
 * published under `next` already.
 *
 * @param {string} current the version `next` names, empty when there is none
 * @param {string} version the published version
 * @returns {boolean}
 */
export function movesNext(current, version) {
  return !version.includes('-') && (current === '' || compareVersions(version, current) > 0)
}

const npm = args => spawnSync('npm', args, { encoding: 'utf8' })

function main([version, ...packages]) {
  if (version === undefined || packages.length === 0) {
    console.error('usage: node scripts/latest-tag.mjs <version> <package>...')
    return 2
  }
  const release = !version.includes('-')
  let failed = false
  for (const name of packages) {
    for (const [tag, moves] of [
      ['latest', movesLatest],
      ...(release ? [['next', movesNext]] : []),
    ]) {
      const view = npm(['view', name, `dist-tags.${tag}`])
      const current = view.stdout?.trim() ?? ''
      // Every package has a `latest`; one without a prerelease has no `next`.
      if (view.status !== 0 || (current === '' && tag === 'latest')) {
        console.error(`latest-tag: cannot read the ${tag} version of ${name}\n${view.stderr ?? ''}`)
        failed = true
        continue
      }
      if (!moves(current, version)) {
        console.log(`${name}: ${tag} stays at ${current}`)
        continue
      }
      const add = npm(['dist-tag', 'add', `${name}@${version}`, tag])
      if (add.status !== 0) {
        console.error(`latest-tag: cannot move ${tag} of ${name}\n${add.stderr ?? ''}`)
        failed = true
        continue
      }
      console.log(`${name}: ${tag} moves from ${current || 'no version'} to ${version}`)
    }
  }
  return failed ? 1 : 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
