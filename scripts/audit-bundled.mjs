// Fails on a known vulnerability of a package whose code ships inside the
// inspector script.
//
//   node scripts/audit-bundled.mjs
//
// `pnpm audit --prod` reads the dependencies a package names. The script
// holds code of packages that are development dependencies here (Vue),
// which that command leaves out. The names come from the notices file that
// ships with the script; a test of @wearjs/devtools compares that file with
// what the build bundles.
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const NOTICES = 'packages/devtools/THIRD_PARTY_NOTICES.txt'

/** Advisories for a bundled part can name the package it is a part of. */
const PARTS_OF = { '@vue/runtime-dom': 'vue' }

/**
 * The packages a notices file lists, and the packages they are parts of.
 *
 * @param {string} notices
 * @returns {string[]}
 */
export function bundledPackages(notices) {
  const names = [...notices.matchAll(/^Packages?: (.+)$/gm)].flatMap(match =>
    match[1].split(/,\s*/),
  )
  return [...new Set(names.flatMap(name => [name, ...(PARTS_OF[name] ? [PARTS_OF[name]] : [])]))]
}

/**
 * One line for each advisory that names one of the packages.
 *
 * @param {{ advisories?: Record<string, { module_name: string, severity: string, title: string, url: string }> }} report
 *   what `pnpm audit --json` prints
 * @param {string[]} packages
 * @returns {string[]}
 */
export function bundledAdvisories(report, packages) {
  if (report.advisories === undefined) throw new Error('the audit gave no list of advisories')
  return Object.values(report.advisories)
    .filter(advisory => packages.includes(advisory.module_name))
    .map(({ module_name, severity, title, url }) => `${module_name} (${severity}): ${title} ${url}`)
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  try {
    const packages = bundledPackages(fs.readFileSync(path.join(root, NOTICES), 'utf8'))
    if (packages.length === 0) throw new Error(`${NOTICES} lists no package`)
    // The exit code covers every development dependency, so only the report counts.
    const audit = spawnSync('pnpm', ['audit', '--json'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    let report
    try {
      report = JSON.parse(audit.stdout)
    } catch {
      throw new Error(`pnpm audit gave no report\n${audit.stderr ?? ''}${audit.stdout ?? ''}`)
    }
    const found = bundledAdvisories(report, packages)
    if (found.length === 0) {
      console.log(`no known vulnerability in ${packages.join(', ')}`)
      return 0
    }
    console.error(found.join('\n'))
    return 1
  } catch (error) {
    console.error(`audit-bundled: ${error.message}`)
    return 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
