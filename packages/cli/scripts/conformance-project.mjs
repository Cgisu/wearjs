/* global process, console */
// Prepares a Wear OS project that runs the conformance set in the engine of
// its shell: the starter project with the wearos platform added and synced
// (wearos.engine set to the engine chosen), the runs of
// packages/cli/conformance written out, and the test class
// WearConformanceTest beside the shell's own tests.
//
// QuickJS (the default) runs in the shell's native library, so on a device or
// an emulator: the runs go into the assets of the instrumented tests, with the
// bootstrap of each platform (the Wear OS runs with the script that is not
// lowered) and the memory run (37 runs). Then, in <out>/platforms/wearos with
// one device attached:
// ./gradlew connectedDebugAndroidTest
//   -Pandroid.testInstrumentationRunnerArguments.class=wearjs.shell.WearConformanceTest
//
// Rhino runs on the JVM: the runs go into the JVM test resources, with the
// Wear OS bootstrap only. Then, in <out>/platforms/wearos:
// ./gradlew testDebugUnitTest
//
// Usage: node packages/cli/scripts/conformance-project.mjs <out> [--engine quickjs|rhino]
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
const engineAt = args.indexOf('--engine')
const engine = engineAt >= 0 ? args.splice(engineAt, 2)[1] : 'quickjs'
const out = args[0]
if (!out || args.length !== 1 || !['rhino', 'quickjs'].includes(engine)) {
  console.error('usage: conformance-project.mjs <out> [--engine quickjs|rhino]')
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
// The engine of the shell; a sync writes the shell for it.
const configFile = path.join(project, 'wear.config.json')
const config = JSON.parse(fs.readFileSync(configFile, 'utf8'))
config.wearos = { ...config.wearos, engine }
fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`)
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
  // Each kind of test keeps its runs and its class in its own source set;
  // those of the other engine go.
  const sets = { rhino: 'test', quickjs: 'androidTest' }
  for (const set of Object.values(sets)) {
    const source = path.join(app, 'src', set)
    fs.rmSync(path.join(source, 'resources', 'conformance'), { recursive: true, force: true })
    fs.rmSync(path.join(source, 'assets', 'conformance'), { recursive: true, force: true })
    fs.rmSync(path.join(source, 'java', 'wearjs', 'shell', 'WearConformanceTest.kt'), {
      force: true,
    })
  }
  // A QuickJS Wear OS shell loads the script that is not lowered.
  const prepared = inputs.prepareRuns(
    tools,
    work,
    engine === 'quickjs' ? { wearosForm: 'stage1' } : {},
  )
  let runs
  if (engine === 'rhino') {
    runs = path.join(app, 'src', 'test', 'resources', 'conformance')
    // Rhino runs with the Wear OS bootstrap only, as the Wear OS shell does.
    inputs.writeRuns(runs, prepared, 'rhino', ['wearos'])
  } else {
    runs = path.join(app, 'src', 'androidTest', 'assets', 'conformance')
    // QuickJS runs with the bootstrap of each platform (the Wear OS runs with
    // the script that is not lowered), as the conformance
    // spec on the Mac does, and the memory run.
    inputs.writeRuns(runs, prepared, 'quickjs')
    inputs.writeMemoryRun(path.join(runs, 'memory', 'memory'), prepared)
    let count = 0
    for (const platform of fs.readdirSync(runs)) {
      count += fs.readdirSync(path.join(runs, platform)).length
    }
    fs.writeFileSync(path.join(runs, 'count.txt'), `${count}\n`)
  }
  const tests = path.join(app, 'src', sets[engine], 'java', 'wearjs', 'shell')
  fs.mkdirSync(tests, { recursive: true })
  fs.copyFileSync(
    path.join(cli, 'testing', engine, 'WearConformanceTest.kt'),
    path.join(tests, 'WearConformanceTest.kt'),
  )
  console.log(`conformance runs for ${engine} written to ${runs}`)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
