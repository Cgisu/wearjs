/* global process, console */
// Runs the screenshot tests of the Wear OS renderer in a scratch project:
// the starter project with the wearos platform added and synced, and then,
// in that project only, the Roborazzi and Robolectric setup, the test
// RenderTreeScreenshotTest and the reference images of
// packages/cli/native/wearos/screenshots (src/platforms/wearos-screenshots.ts).
// Generated projects never get them.
//
// Without --record, `./gradlew testDebugUnitTest` compares each screen with
// its reference image and fails on a difference; the comparison images are
// then in <out>/platforms/wearos/app/build/outputs/roborazzi/.
// With --record, it records the images and copies them over the reference
// images of the repository (an image the test no longer draws is removed).
//
// Usage: node packages/cli/scripts/screenshots-wearos.mjs <out> [--record]
// <out> is a new folder, or a project made by `wear init` that has the
// wearos platform. Needs the built packages (pnpm build), Gradle and an
// Android SDK; the first run downloads Robolectric and its Android runtime.
import { execFileSync, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.resolve(cli, '..', '..')
const args = process.argv.slice(2)
const recordAt = args.indexOf('--record')
const record = recordAt >= 0
if (record) args.splice(recordAt, 1)
const out = args[0]
if (!out || args.length !== 1) {
  console.error('usage: screenshots-wearos.mjs <out> [--record]')
  process.exit(2)
}
const project = path.resolve(out)
const wear = (...args) =>
  execFileSync(process.execPath, [path.join(cli, 'bin', 'wear.js'), ...args], {
    cwd: project,
    stdio: 'inherit',
  })

if (!fs.existsSync(path.join(project, 'wear.config.json'))) {
  fs.mkdirSync(project, { recursive: true })
  wear('init', 'Screenshots', 'com.example.screenshots')
  const modules = path.join(project, 'node_modules', '@wearjs')
  fs.mkdirSync(modules, { recursive: true })
  for (const name of ['core', 'ui', 'wearx']) {
    fs.symlinkSync(path.join(repo, 'packages', name), path.join(modules, name))
  }
  wear('add', 'wearos')
}
// A sync writes the shell as the CLI generates it, which the setup changes.
wear('sync', 'wearos')
const platform = path.join(project, 'platforms', 'wearos')
if (!fs.existsSync(path.join(platform, 'app'))) {
  console.error(`${project} has no wearos platform: run "wear add wearos" there first`)
  process.exit(1)
}

const screenshots = require(path.join(cli, 'dist', 'platforms', 'wearos-screenshots.js'))
const { GRADLE_WRAPPER_ARGS } = require(path.join(cli, 'dist', 'platforms', 'wearos.js'))
const files = screenshots.screenshotSetup(file =>
  fs.readFileSync(path.join(platform, file), 'utf8'),
)
// A recording starts from no image, so an image the test no longer draws is not kept.
fs.rmSync(path.join(platform, screenshots.SCREENSHOT_DIR), { recursive: true, force: true })
for (const file of files) {
  if (record && file.path.startsWith(`${screenshots.SCREENSHOT_DIR}/`)) continue
  fs.mkdirSync(path.dirname(path.join(platform, file.path)), { recursive: true })
  fs.writeFileSync(path.join(platform, file.path), file.content)
}

const run = (command, commandArgs) =>
  spawnSync(command, commandArgs, { cwd: platform, stdio: 'inherit' }).status ?? 1
if (!fs.existsSync(path.join(platform, 'gradlew'))) {
  if (run('gradle', ['--no-daemon', ...GRADLE_WRAPPER_ARGS]) !== 0) {
    console.error('gradle wrapper failed: the pinned Gradle needs the system gradle once')
    process.exit(1)
  }
}
// The images are no input Gradle knows of, so the tests run again each time (--rerun).
const status = run('./gradlew', [
  ':app:testDebugUnitTest',
  '--rerun',
  '--tests',
  screenshots.SCREENSHOT_TEST_FILTER,
  ...(record ? screenshots.RECORD_PROPERTIES : []),
  '--console=plain',
  '--no-daemon',
])
if (status !== 0) process.exit(status)
if (record) {
  const recorded = path.join(platform, screenshots.SCREENSHOT_DIR)
  for (const name of fs.readdirSync(screenshots.REFERENCE_DIR)) {
    if (name.endsWith('.png')) fs.rmSync(path.join(screenshots.REFERENCE_DIR, name))
  }
  const names = fs.readdirSync(recorded).filter(name => name.endsWith('.png'))
  for (const name of names) {
    fs.copyFileSync(path.join(recorded, name), path.join(screenshots.REFERENCE_DIR, name))
  }
  console.log(`${names.length} images recorded into ${screenshots.REFERENCE_DIR}`)
} else {
  console.log('the screens match their reference images')
}
