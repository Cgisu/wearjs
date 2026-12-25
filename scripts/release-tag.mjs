// Checks a release tag before the release workflow publishes, and derives
// the npm dist-tags from it.
//
//   node scripts/release-tag.mjs v0.2.0-alpha.1
//
// The tag is `v` followed by the version. Every publishable package (each
// workspace package under packages/ that is not private, the set that
// `pnpm -r --filter './packages/**' publish` publishes) must have that
// version. A version without a prerelease part publishes under `latest`. A
// prerelease publishes under `next`, the newest version before a release,
// and its label is added as a second dist-tag (`alpha`, `beta`, `rc`): the
// label is one of PRERELEASE_TAGS, optionally followed by a number (`-alpha`,
// `-alpha.1`). Anything else fails, so a dist-tag is never a number or a
// version. `latest-tag.mjs` decides after the publish whether `latest`
// moves to a prerelease, and `next` to a version without a prerelease part.
//
// Prints the dist-tag. Under GitHub Actions it also writes `dist-tag=<tag>`,
// `stage-tag=<label>` (empty for a release and for `-next`), `version=` and
// `packages=` (the publishable packages, separated by spaces) to the file
// that GITHUB_OUTPUT names, for later steps.
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

/** The prerelease labels a release tag may carry; each but `next` is also a dist-tag of its own. */
export const PRERELEASE_TAGS = ['alpha', 'beta', 'rc', 'next']

/** The dist-tag of every prerelease. */
export const PRERELEASE_DIST_TAG = 'next'

const NUMBER = '(?:0|[1-9]\\d*)'
const TAG = new RegExp(`^v(${NUMBER}\\.${NUMBER}\\.${NUMBER})(?:-([0-9A-Za-z.-]+))?$`)
const PRERELEASE = new RegExp(`^(${PRERELEASE_TAGS.join('|')})(?:\\.${NUMBER})?$`)

/**
 * The version and the dist-tags of a release tag: `distTag` is the one it
 * publishes under, `stageTag` the label added to the same version, or null.
 *
 * @param {string} tag the git tag, e.g. `v0.2.0-alpha.1`
 * @returns {{ version: string, distTag: string, stageTag: string | null }}
 * @throws {Error} when the tag is not `v<major>.<minor>.<patch>` with an
 *   optional prerelease part of an accepted label
 */
export function parseReleaseTag(tag) {
  const match = TAG.exec(tag)
  if (!match) {
    throw new Error(
      `release tag "${tag}" is not v<major>.<minor>.<patch> with an optional -<prerelease>`,
    )
  }
  const [, release, prerelease] = match
  const version = tag.slice(1)
  if (prerelease === undefined) return { version: release, distTag: 'latest', stageTag: null }
  const label = PRERELEASE.exec(prerelease)
  if (!label) {
    throw new Error(
      `release tag "${tag}": the prerelease part "${prerelease}" must be ` +
        `${PRERELEASE_TAGS.join(', ')}, optionally followed by .<number>`,
    )
  }
  const stageTag = label[1] === PRERELEASE_DIST_TAG ? null : label[1]
  return { version, distTag: PRERELEASE_DIST_TAG, stageTag }
}

/**
 * The packages whose version differs from the release version, one line each.
 *
 * @param {string} version the version the tag names
 * @param {{ name: string, version: string }[]} packages the publishable packages
 * @returns {string[]} an empty list when every package has the version
 */
export function versionProblems(version, packages) {
  if (packages.length === 0) return ['no publishable package found']
  return packages
    .filter(pkg => pkg.version !== version)
    .map(pkg => `${pkg.name} is at ${pkg.version}, the tag names ${version}`)
}

/**
 * The workspace packages under packages/ that are not private.
 *
 * @param {string} root the repository root
 * @returns {{ name: string, version: string }[]}
 */
export function publishablePackages(root) {
  const listing = spawnSync('pnpm', ['-r', 'list', '--json', '--depth', '-1'], {
    cwd: root,
    encoding: 'utf8',
  })
  if (listing.status !== 0) throw new Error(`pnpm list failed\n${listing.stderr}`)
  const packages = path.join(fs.realpathSync(root), 'packages') + path.sep
  return JSON.parse(listing.stdout)
    .filter(pkg => !pkg.private && fs.realpathSync(pkg.path).startsWith(packages))
    .map(pkg => ({ name: pkg.name, version: pkg.version }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

function main(args) {
  if (args.length !== 1) {
    console.error('usage: node scripts/release-tag.mjs <tag>')
    return 2
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  let release
  try {
    release = parseReleaseTag(args[0])
  } catch (error) {
    console.error(`release-tag: ${error.message}`)
    return 1
  }
  const packages = publishablePackages(root)
  const problems = versionProblems(release.version, packages)
  if (problems.length > 0) {
    for (const problem of problems) console.error(`release-tag: ${problem}`)
    return 1
  }
  const stage = release.stageTag === null ? '' : ` and ${release.stageTag}`
  console.error(
    `release-tag: ${packages.length} packages at ${release.version}, dist-tag ${release.distTag}${stage}`,
  )
  console.log(release.distTag)
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      [
        `dist-tag=${release.distTag}`,
        `stage-tag=${release.stageTag ?? ''}`,
        `version=${release.version}`,
        `packages=${packages.map(pkg => pkg.name).join(' ')}`,
        '',
      ].join('\n'),
    )
  }
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
