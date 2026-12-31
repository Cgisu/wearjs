// Publishes the packed packages of a release to npm.
//
//   node scripts/publish-packages.mjs packed 1.0.0-rc.1 next @wearjs/core @wearjs/ui
//
// The folder holds one tarball per package, made by `pnpm pack` in a job of
// the release workflow that can only read. The job that runs this script may
// publish, so it installs and builds nothing, and npm runs no script of a
// package (`--ignore-scripts`).
//
// Nothing is published unless the tarballs are exactly the named packages at
// the version. A package goes after the packages of the release it depends on.
// A version that is on npm already is left as it is, so a run that stopped
// half way can be started again.
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * What keeps the tarballs from being published, one line each.
 *
 * @param {{ name: string, version: string }[]} manifests the package.json of each tarball
 * @param {string} version the version of the release
 * @param {string[]} names the packages of the release
 * @returns {string[]}
 */
export function tarballProblems(manifests, version, names) {
  const packed = manifests.map(manifest => manifest.name)
  return [
    ...names.filter(name => !packed.includes(name)).map(name => `${name} has no tarball`),
    ...packed
      .filter(name => !names.includes(name))
      .map(name => `${name} is not a package of the release`),
    ...packed
      .filter((name, index) => packed.indexOf(name) !== index)
      .map(name => `${name} has more than one tarball`),
    ...manifests
      .filter(manifest => manifest.version !== version)
      .map(manifest => `${manifest.name} is version ${manifest.version}, not ${version}`),
  ]
}

/**
 * The packages in the order they are published: each after those of the
 * release it depends on, and by name where nothing else decides.
 *
 * @template {{ name: string, dependencies?: Record<string, string>, peerDependencies?: Record<string, string> }} T
 * @param {T[]} manifests
 * @returns {T[]}
 */
export function publishOrder(manifests) {
  const waiting = [...manifests].sort((a, b) => (a.name < b.name ? -1 : 1))
  const ordered = []
  while (waiting.length > 0) {
    const open = new Set(waiting.map(manifest => manifest.name))
    const ready = waiting.findIndex(manifest =>
      Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }).every(
        name => name === manifest.name || !open.has(name),
      ),
    )
    // Packages that need each other: the first by name.
    ordered.push(...waiting.splice(Math.max(ready, 0), 1))
  }
  return ordered
}

const run = (command, args) => spawnSync(command, args, { encoding: 'utf8' })

function readManifest(file) {
  const read = run('tar', ['-xzOf', file, 'package/package.json'])
  if (read.status !== 0) throw new Error(`${file} holds no package.json\n${read.stderr ?? ''}`)
  return { ...JSON.parse(read.stdout), file }
}

/** Whether the version is on npm; throws when npm cannot say. */
function isPublished(name, version) {
  const view = run('npm', ['view', `${name}@${version}`, 'version'])
  if (view.status === 0) return view.stdout.trim() !== ''
  if (/\bE404\b/.test(view.stderr ?? '')) return false
  throw new Error(`cannot read the versions of ${name}\n${view.stderr ?? ''}`)
}

function main([folder, version, tag, ...names]) {
  if (folder === undefined || version === undefined || tag === undefined || names.length === 0) {
    console.error(
      'usage: node scripts/publish-packages.mjs <folder> <version> <dist-tag> <package>...',
    )
    return 2
  }
  try {
    const manifests = fs
      .readdirSync(folder)
      .filter(file => file.endsWith('.tgz'))
      .map(file => readManifest(path.resolve(folder, file)))
    const problems = tarballProblems(manifests, version, names)
    if (problems.length > 0) throw new Error(`nothing was published:\n${problems.join('\n')}`)
    for (const { name, file } of publishOrder(manifests)) {
      if (isPublished(name, version)) {
        console.log(`${name}: ${version} is on npm already`)
        continue
      }
      const publish = run('npm', [
        'publish',
        file,
        '--access',
        'public',
        '--tag',
        tag,
        '--ignore-scripts',
      ])
      if (publish.status !== 0) {
        throw new Error(`${name}@${version} was not published\n${publish.stderr ?? ''}`)
      }
      console.log(`${name}: ${version} published under ${tag}`)
    }
    return 0
  } catch (error) {
    console.error(`publish-packages: ${error.message}`)
    return 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
