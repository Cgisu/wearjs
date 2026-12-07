// Packs every publishable package into a scratch folder and checks each
// tarball with publint (the manifest and the files it points at) and with
// are-the-types-wrong (does every entry point resolve, with matching types,
// under each module resolution). The tarballs are what npm would serve, so
// `workspace:` ranges, `files`, and `publishConfig` are already applied.
//
// Run `pnpm build` first: a package without its `dist` has nothing to check.
// A finding that cannot be fixed without a larger change to the build is
// listed in EXCEPTIONS with the reason; nothing else is ignored.
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { publint } from 'publint'
import { formatMessage } from 'publint/utils'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const attwBin = path.join(root, 'node_modules', '.bin', 'attw')

/**
 * Findings that stay, by package name.
 *
 * - `publint`: message codes of publint that are not reported.
 * - `attw`: rule names for `attw --ignore-rules`.
 * - `skipEntrypoints`: entry points `attw` does not check.
 * - `reason`: why the findings stay.
 */
const EXCEPTIONS = {
  '@wearjs/devtools': {
    skipEntrypoints: ['./devtools.js', './devtools.css'],
    reason: 'devtools.js is a script and devtools.css a stylesheet for a page; neither has types.',
  },
}

const run = (command, args, options = {}) =>
  spawnSync(command, args, { encoding: 'utf8', cwd: root, ...options })

const listing = run('pnpm', ['-r', 'list', '--json', '--depth', '-1'])
if (listing.status !== 0) {
  console.error(`check-packages: pnpm list failed\n${listing.stderr}`)
  process.exit(1)
}
const packages = JSON.parse(listing.stdout)
  .filter(pkg => !pkg.private && pkg.path !== root)
  .sort((a, b) => a.name.localeCompare(b.name))

if (packages.length === 0) {
  console.error('check-packages: no publishable package found')
  process.exit(1)
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-pack-'))
const findings = []

try {
  for (const pkg of packages) {
    const packed = run('pnpm', ['pack', '--json', '--pack-destination', scratch], { cwd: pkg.path })
    if (packed.status !== 0) {
      findings.push(`${pkg.name}: pnpm pack failed\n${packed.stderr}${packed.stdout}`)
      continue
    }
    const tarball = JSON.parse(packed.stdout).filename
    const exception = EXCEPTIONS[pkg.name]

    const bytes = fs.readFileSync(tarball)
    const lint = await publint({
      level: 'warning',
      pack: { tarball: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) },
    })
    const reported = lint.messages.filter(message => !exception?.publint?.includes(message.code))
    console.log(`publint  ${pkg.name}: ${reported.length === 0 ? 'ok' : 'failed'}`)
    for (const message of reported) {
      findings.push(
        `${pkg.name}: publint ${message.code} (${message.type})\n${formatMessage(message, lint.pkg)}`,
      )
    }

    const args = [tarball, '--format', 'ascii', '--no-emoji', '--no-color']
    if (exception?.attw) args.push('--ignore-rules', ...exception.attw)
    if (exception?.skipEntrypoints) args.push('--exclude-entrypoints', ...exception.skipEntrypoints)
    const attw = run(attwBin, args)
    console.log(`attw     ${pkg.name}: ${attw.status === 0 ? 'ok' : 'failed'}`)
    if (attw.status !== 0) findings.push(`${pkg.name}: attw\n${attw.stdout}${attw.stderr}`)
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true })
}

if (findings.length > 0) {
  console.error(`\n${findings.join('\n\n')}`)
  console.error(`\ncheck-packages: ${findings.length} finding(s) in ${packages.length} packages`)
  process.exit(1)
}
for (const [name, exception] of Object.entries(EXCEPTIONS)) {
  console.log(`exception ${name}: ${exception.reason}`)
}
console.log(`check-packages: ${packages.length} packages ok`)
