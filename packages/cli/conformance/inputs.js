/* global require, module, process, __dirname */
'use strict'
// What every conformance run evaluates, built once and written out for the
// harness of each engine. The CLI's own functions build the bundles and the
// bootstrap: the specs pass the sources' functions, the script that
// prepares a Wear OS project passes those of the built CLI.

const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const HERE = __dirname
const ROOT = path.resolve(HERE, '..', '..', '..')

/**
 * The runs of the conformance set: an app and its scenario,
 * `scenarios/<name>.js`, or a TypeScript scenario (`scenario`) that goes
 * through the stages of a device bundle. `source` is a folder of the
 * repository, or `starter`.
 */
const APPS = [
  { name: 'starter', source: 'starter' },
  { name: 'workouts', source: 'examples/workouts' },
  { name: 'tempo', source: 'examples/tempo' },
  { name: 'contract', source: 'packages/cli/conformance/apps/contract' },
  { name: 'kit', source: 'packages/cli/conformance/apps/contract', scenario: 'kit.ts' },
]

const BUNDLES = ['release', 'dev']

const read = file => fs.readFileSync(path.join(HERE, file), 'utf8')

/** The workspace folder of a package name: `@wearjs/plugin-storage` is `packages/plugins/storage`. */
const packageFolder = name => {
  const short = name.replace(/^@wearjs\//, '')
  return short.startsWith('plugin-') ? path.join('plugins', short.slice('plugin-'.length)) : short
}

/**
 * Copies a package's sources into the project's node_modules, so the
 * bundler needs no build. A plugin package also keeps its version, its
 * descriptor and its native folder, which the CLI reads to know the
 * project's plugins.
 */
const stagePackage = (project, name) => {
  const from = path.join(ROOT, 'packages', packageFolder(name))
  const target = path.join(project, 'node_modules', name)
  fs.cpSync(path.join(from, 'src'), target, {
    recursive: true,
    filter: source => !/\.(spec|type-test)\.ts$/.test(source),
  })
  const source = JSON.parse(fs.readFileSync(path.join(from, 'package.json'), 'utf8'))
  if (source.wearjs !== undefined) {
    fs.cpSync(path.join(from, 'native'), path.join(target, 'native'), { recursive: true })
    fs.copyFileSync(path.join(from, 'wear-plugin.json'), path.join(target, 'wear-plugin.json'))
  }
  fs.writeFileSync(
    path.join(target, 'package.json'),
    JSON.stringify({
      name,
      version: source.wearjs === undefined ? '0.0.0' : source.version,
      main: 'index.ts',
      ...(source.wearjs === undefined ? {} : { wearjs: source.wearjs }),
    }),
  )
}

/**
 * A project folder for `app` under `work`, with its sources, its
 * wear.config.json and its packages; returns the entry file.
 */
const stageApp = (work, app, starterAppJs) => {
  const project = path.join(work, app.name)
  fs.mkdirSync(path.join(project, 'app'), { recursive: true })
  let dependencies = ['@wearjs/core', '@wearjs/wearx', '@wearjs/ui']
  if (app.source === 'starter') {
    fs.writeFileSync(path.join(project, 'app', 'app.js'), starterAppJs)
    fs.writeFileSync(
      path.join(project, 'wear.config.json'),
      JSON.stringify({ appId: 'com.example.starter', appName: 'Starter', appDir: 'app' }),
    )
  } else {
    const from = path.join(ROOT, app.source)
    fs.cpSync(from, project, {
      recursive: true,
      filter: source => !/(README\.md|\.spec\.ts|node_modules)$/.test(source),
    })
    const manifest = path.join(from, 'package.json')
    if (fs.existsSync(manifest)) {
      const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'))
      dependencies = Object.keys(pkg.dependencies || {}).filter(name => name.startsWith('@wearjs/'))
    }
  }
  for (const name of dependencies) stagePackage(project, name)
  const entry = ['app.ts', 'app.js']
    .map(name => path.join(project, 'app', name))
    .find(file => fs.existsSync(file))
  return { project, entry }
}

/**
 * Builds the inputs. `tools` holds the CLI's `buildDeviceBundleDetailed`,
 * `makeBootstrapJs`, `devTransportScript`, `starterAppJs`, `testRunConfig`,
 * `recordingForm` and `recorderScript`; `work` is an empty temporary folder.
 * The runs of the watchOS bootstrap evaluate the script the watchOS shell
 * loads (not lowered); the runs of the Wear OS bootstrap evaluate the lowered
 * script of a Rhino shell, and with `options.wearosForm` set to `stage1` the
 * script a QuickJS Wear OS shell loads.
 */
function prepareRuns(tools, work, options = {}) {
  const stage1 = options.wearosForm === 'stage1'
  const runs = []
  for (const app of APPS) {
    const { project, entry } = stageApp(work, app, tools.starterAppJs)
    const scenario =
      app.scenario === undefined
        ? read(path.join('scenarios', `${app.name}.js`))
        : tools.buildDeviceBundleDetailed(project, {
            entry: path.join(HERE, 'scenarios', app.scenario),
          }).code
    // The project's plugins, on or off, as the shells know them.
    const config = `__conformanceConfig(${JSON.stringify(tools.testRunConfig(project))})\n`
    for (const bundle of BUNDLES) {
      const dev = bundle === 'dev'
      const built = tools.buildDeviceBundleDetailed(project, { dev, entry })
      // The script that is not lowered: the watchOS shell loads it, and the Wear OS shell with QuickJS.
      const unlowered = tools.buildDeviceBundleDetailed(project, { dev, entry, form: 'stage1' })
      runs.push({
        id: `${app.name}.${bundle}`,
        dev,
        scenario,
        config,
        bundle: built.code,
        watchos: { bundle: unlowered.code },
        ...(stage1 ? { wearos: { bundle: unlowered.code } } : {}),
      })
      // The recording form of the development bundle (wear dev --record):
      // the driver plays the shell, and the transcript ends with the
      // recording, which a replay in Node runs again (replay.js).
      if (dev) {
        const form = tools.recordingForm(built, project)
        const unloweredForm = tools.recordingForm(unlowered, project)
        const unloweredRun = {
          bundle: unloweredForm.code,
          replay: unloweredForm.files['app.js'],
        }
        runs.push({
          id: `${app.name}.record`,
          dev,
          scenario,
          config,
          bundle: form.code,
          replay: form.files['app.js'],
          watchos: unloweredRun,
          ...(stage1 ? { wearos: unloweredRun } : {}),
        })
      }
    }
  }
  // The semantics fixture, through the stages of a device bundle.
  const semantics = tools.buildDeviceBundleDetailed(work, {
    entry: path.join(HERE, 'semantics.ts'),
  }).code
  return {
    trace: read(path.join('..', 'testing', 'trace.js')),
    driver: read(path.join('..', 'testing', 'driver.js')),
    recorder: tools.recorderScript(),
    dates: read('dates.js'),
    probes: read('probes.js'),
    limits: { scenario: read('limits/scenario.js'), app: read('limits/app.js') },
    semantics,
    transport: tools.devTransportScript,
    bootstrap: {
      watchos: tools.makeBootstrapJs('watchos'),
      wearos: tools.makeBootstrapJs('wearos'),
    },
    wearosForm: stage1 ? 'stage1' : 'es5',
    runs,
  }
}

/**
 * The files of each run for `platform`, in the order a harness evaluates
 * them: the files before `--` set the engine up (an error there fails the
 * run), the files after it are the app (an error there is part of the
 * transcript).
 */
function runFiles(prepared, platform) {
  const out = []
  for (const run of prepared.runs) {
    const setup = [['bootstrap.js', prepared.bootstrap[platform]]]
    if (run.dev) setup.push(['transport.js', prepared.transport])
    setup.push(
      ['trace.js', prepared.trace],
      ['driver.js', prepared.driver],
      ['config.js', run.config],
      ['scenario.js', run.scenario],
    )
    const own = run[platform] !== undefined ? run[platform] : run
    out.push({ id: run.id, setup, app: [['bundle.js', own.bundle]] })
  }
  // The Date a recording installs, against what the engine's Date does.
  out.push({
    id: 'dates',
    setup: [
      ['bootstrap.js', prepared.bootstrap[platform]],
      ['transport.js', prepared.transport],
      ['trace.js', prepared.trace],
      ['driver.js', prepared.driver],
      ['scenario.js', "__scenario({ name: 'dates', steps: [] })\n"],
    ],
    app: [
      ['recorder.js', prepared.recorder],
      ['dates.js', prepared.dates],
    ],
  })
  out.push({
    id: 'facts',
    setup: [
      ['bootstrap.js', prepared.bootstrap[platform]],
      ['trace.js', prepared.trace],
      ['driver.js', prepared.driver],
      ['probes.js', prepared.probes],
    ],
    app: [['semantics.js', prepared.semantics]],
  })
  // The engines' limits, with the time limit of an entry lowered to
  // LIMIT_MS by the harness. Node has none, so only the engines run it.
  out.push({
    id: 'limits',
    setup: [
      ['bootstrap.js', prepared.bootstrap[platform]],
      ['trace.js', prepared.trace],
      ['driver.js', prepared.driver],
      ['scenario.js', prepared.limits.scenario],
    ],
    app: [
      ['app.js', prepared.limits.app],
      ['spin.js', 'for (;;) {}\n'],
    ],
    limitMs: LIMIT_MS,
  })
  return out
}

/** The time limit of an entry in the limits run, in milliseconds, instead of 10 seconds. */
const LIMIT_MS = 200

const PLATFORMS = ['watchos', 'wearos']

/**
 * The stored transcript of a run: the facts of each engine; for the limits
 * run and for an app the transcript every engine must produce, one file
 * for the bootstraps of all platforms unless a file for `platform` exists
 * (the app then behaves differently on each).
 */
const expectedFile = (id, engine, platform, form = 'es5') => {
  if (id === 'facts') return path.join(HERE, 'expected', `facts.${engine}.json`)
  // The script that is not lowered (`stage1`) has a transcript of its own where it differs.
  if (form === 'stage1') {
    const unlowered = path.join(HERE, 'expected', `${id}.${platform}.stage1.json`)
    if (fs.existsSync(unlowered)) return unlowered
  }
  const own = path.join(HERE, 'expected', `${id}.${platform}.json`)
  return fs.existsSync(own) ? own : path.join(HERE, 'expected', `${id}.json`)
}

/**
 * Writes each run of each of `platforms` into `dir/<platform>/<run>/`: its
 * files, `order.txt` (the setup files, `--`, the app files) and
 * `expected.json`, the transcript `engine` must produce, when one is stored.
 */
function writeRuns(dir, prepared, engine, platforms = PLATFORMS) {
  for (const platform of platforms) {
    for (const run of runFiles(prepared, platform)) {
      const folder = path.join(dir, platform, run.id)
      fs.mkdirSync(folder, { recursive: true })
      for (const [name, code] of [...run.setup, ...run.app]) {
        fs.writeFileSync(path.join(folder, name), code)
      }
      const order = [...run.setup.map(([name]) => name), '--', ...run.app.map(([name]) => name)]
      fs.writeFileSync(path.join(folder, 'order.txt'), `${order.join('\n')}\n`)
      // The harness lowers the time limit of an entry to this many milliseconds.
      if (run.limitMs) fs.writeFileSync(path.join(folder, 'limit-ms.txt'), `${run.limitMs}\n`)
      const expected = expectedFile(
        run.id,
        engine,
        platform,
        platform === 'wearos' ? prepared.wearosForm : 'es5',
      )
      if (fs.existsSync(expected)) fs.copyFileSync(expected, path.join(folder, 'expected.json'))
    }
  }
}

/** The allocation loop of the memory run: one entry that never ends by itself. */
const ALLOCATE =
  "(function () { var keep = []; for (;;) keep.push(new Array(100000).join('x') + keep.length) })()\n"

/** The transcript of the memory run: the entry fails out of memory, and the next one works. */
const MEMORY_TRANSCRIPT = [{ error: true }, { outOfMemory: true }, { usable: 1000 }]

/**
 * The plugin answers of the heap runs (quickjs/heap.js), by app: what the
 * first screen and the screen behind its first list item call.
 */
const HEAP_ANSWERS = {
  starter: {},
  workouts: { 'Storage.get': { value: null }, 'Storage.set': {}, 'Haptics.play': {} },
  tempo: {
    'Storage.get': { value: null },
    'Storage.set': {},
    'SecureStorage.get': { value: null },
    'Speech.getAvailability': { speech: true, sound: true },
    'SignIn.getAvailability': { platform: true, password: false, web: true },
    'Sessions.getState': { active: false },
    'Health.checkPermissions': { heartRate: 'prompt', steps: 'prompt' },
    'Haptics.play': {},
  },
}

/**
 * The run of one app's release bundle that reads the engine's heap over many
 * renders: the bootstrap, the answers and quickjs/heap.js in the driver's
 * place, then the script that a shell with QuickJS loads, which is not
 * lowered. `extra` is the text of a script evaluated after it.
 */
function writeHeapRun(folder, prepared, app, platform, extra = '') {
  const run = prepared.runs.find(entry => entry.id === `${app}.release`)
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'bootstrap.js'), prepared.bootstrap[platform])
  fs.writeFileSync(
    path.join(folder, 'answers.js'),
    `globalThis.__heapAnswers = ${JSON.stringify(HEAP_ANSWERS[app])}\n`,
  )
  fs.copyFileSync(path.join(HERE, 'quickjs', 'heap.js'), path.join(folder, 'heap.js'))
  fs.writeFileSync(path.join(folder, 'bundle.js'), run.watchos.bundle)
  fs.writeFileSync(path.join(folder, 'extra.js'), extra)
  fs.writeFileSync(
    path.join(folder, 'order.txt'),
    'bootstrap.js\nanswers.js\nheap.js\n--\nbundle.js\nextra.js\n',
  )
}

/**
 * Writes the memory run, QuickJS only (Rhino has no heap of its own to fill),
 * into `folder`: the watchOS bootstrap, the scenario of `quickjs/memory.js`
 * and the allocation loop, with `order.txt` and `expected.json`. The engine
 * runs it with its 64 MB memory limit.
 */
function writeMemoryRun(folder, prepared) {
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'bootstrap.js'), prepared.bootstrap.watchos)
  fs.writeFileSync(path.join(folder, 'trace.js'), prepared.trace)
  fs.writeFileSync(path.join(folder, 'driver.js'), prepared.driver)
  fs.copyFileSync(path.join(HERE, 'quickjs', 'memory.js'), path.join(folder, 'memory.js'))
  fs.writeFileSync(path.join(folder, 'allocate.js'), ALLOCATE)
  fs.writeFileSync(
    path.join(folder, 'order.txt'),
    'bootstrap.js\ntrace.js\ndriver.js\nmemory.js\n--\nallocate.js\n',
  )
  fs.writeFileSync(path.join(folder, 'expected.json'), `${JSON.stringify(MEMORY_TRANSCRIPT)}\n`)
}

/**
 * Stores a transcript as the repository's formatter lays it out, so a
 * rewrite passes its check. The formatter runs in a process of its own.
 */
function writeExpected(file, text) {
  const formatter = require.resolve('prettier/bin/prettier.cjs')
  const run = spawnSync(process.execPath, [formatter, '--stdin-filepath', file], {
    input: text,
    encoding: 'utf8',
  })
  if (run.status !== 0) throw new Error(`prettier failed: ${run.stderr}`)
  fs.writeFileSync(file, run.stdout)
}

module.exports = {
  APPS,
  BUNDLES,
  PLATFORMS,
  ROOT,
  prepareRuns,
  runFiles,
  writeRuns,
  writeMemoryRun,
  writeHeapRun,
  MEMORY_TRANSCRIPT,
  expectedFile,
  writeExpected,
  stagePackage,
  stageApp,
  LIMIT_MS,
}
