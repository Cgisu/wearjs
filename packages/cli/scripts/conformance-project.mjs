/* global process, console */
// Prepares a Wear OS project that runs the conformance set in QuickJS, the
// engine of its shell: the starter project with the wearos platform added and
// synced, the runs of packages/cli/conformance written out, and the test class
// WearConformanceTest beside the shell's own tests.
//
// QuickJS runs in the shell's native library, so on a device or an emulator:
// the runs go into the assets of the instrumented tests, with the bootstrap of
// each platform and the memory run (37 runs). Then, in <out>/platforms/wearos
// with one device attached:
// ./gradlew connectedDebugAndroidTest
//   -Pandroid.testInstrumentationRunnerArguments.class=wearjs.shell.WearConformanceTest
//
// Usage: node packages/cli/scripts/conformance-project.mjs <out>
// <out> is a new folder, or a project made by `wear init` that has the
// wearos platform. Needs the built packages (pnpm build).
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.resolve(cli, '..', '..')
const args = process.argv.slice(2)
const out = args[0]
if (!out || args.length !== 1 || out.startsWith('-')) {
  console.error('usage: conformance-project.mjs <out>')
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
  wear('init', 'Conformance', 'com.example.conformance')
  const modules = path.join(project, 'node_modules', '@wearjs')
  fs.mkdirSync(modules, { recursive: true })
  for (const name of ['core', 'ui', 'wearx']) {
    fs.symlinkSync(path.join(repo, 'packages', name), path.join(modules, name))
  }
  wear('add', 'wearos')
}
wear('sync', 'wearos')
const app = path.join(project, 'platforms', 'wearos', 'app')
if (!fs.existsSync(app)) {
  console.error(`${project} has no wearos platform: run "wear add wearos" there first`)
  process.exit(1)
}

const inputs = require(path.join(cli, 'conformance', 'inputs.js'))
const tools = {
  buildDeviceBundleDetailed: require(path.join(cli, 'dist', 'commands', 'sync.js'))
    .buildDeviceBundleDetailed,
  makeBootstrapJs: require(path.join(cli, 'dist', 'platforms', 'shell-bootstrap.js'))
    .makeBootstrapJs,
  devTransportScript: require(path.join(cli, 'dist', 'platforms', 'dev-transport-script.js'))
    .devTransportScript,
  starterAppJs: require(path.join(cli, 'dist', 'commands', 'init.js')).starterAppJs,
  testRunConfig: require(path.join(cli, 'dist', 'testing', 'config.js')).testRunConfig,
  recordingForm: require(path.join(cli, 'dist', 'commands', 'dev-record.js')).recordingForm,
  recorderScript: require(path.join(cli, 'dist', 'commands', 'dev-record.js')).recorderScript,
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-conformance-'))
try {
  const source = path.join(app, 'src', 'androidTest')
  const runs = path.join(source, 'assets', 'conformance')
  fs.rmSync(runs, { recursive: true, force: true })
  // A Wear OS shell loads the script that is not lowered.
  const prepared = inputs.prepareRuns(tools, work, { wearosForm: 'stage1' })
  // The bootstrap of each platform, as the conformance spec on the Mac runs
  // them, and the memory run.
  inputs.writeRuns(runs, prepared, 'quickjs')
  inputs.writeMemoryRun(path.join(runs, 'memory', 'memory'), prepared)
  let count = 0
  for (const platform of fs.readdirSync(runs)) {
    count += fs.readdirSync(path.join(runs, platform)).length
  }
  fs.writeFileSync(path.join(runs, 'count.txt'), `${count}\n`)
  const tests = path.join(source, 'java', 'wearjs', 'shell')
  fs.mkdirSync(tests, { recursive: true })
  fs.copyFileSync(
    path.join(cli, 'testing', 'quickjs', 'WearConformanceTest.kt'),
    path.join(tests, 'WearConformanceTest.kt'),
  )
  console.log(`conformance runs written to ${runs}`)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
