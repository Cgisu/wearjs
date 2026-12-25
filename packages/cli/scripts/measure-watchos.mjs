/* global process, console, setTimeout, clearTimeout, setInterval, clearInterval */
// Measures a watchOS app on a paired Apple Watch: the start of the process,
// memory, processor time and, from the release archive, the size of the
// watch app. The app is built as the Measure configuration
// (`wear build watchos --measure --device`), which carries the recorder; the
// numbers are the metrics of docs/guide/performance.md.
//
// Usage: node packages/cli/scripts/measure-watchos.mjs <project> --device <name or id> [options]
//   --runs <n>        cold starts (default 10)
//   --sequence <s>    after the starts, launch once more and wait up to <s> seconds
//                     for the summaries, which the app prints when it leaves the
//                     front: tap the controls of the app (the taps of the round
//                     trips) on the watch, then press the Digital Crown. The app
//                     repeats its summaries every 20 round trips, so a console
//                     that ends early keeps the round trips recorded until then
//   --archive <dir>   the .xcarchive or export folder to read the size from
//                     (default: platforms/watchos/build/release, when it exists)
//   --skip-build      install the build that exists
//   --out <file>      the JSON file (default <repo>/.measurements/watchos-<time>.json)
// Needs the built packages (pnpm build), Xcode, the project's watchos.teamId and a
// watch that is paired and has Developer Mode on. The app prints to standard
// output, which `devicectl device process launch --console` streams.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const parse = require('./measure-parse.cjs')
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.resolve(cli, '..', '..')

const args = process.argv.slice(2)
const valueFlags = ['device', 'runs', 'sequence', 'archive', 'out']
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback
}
const positional = args.filter(
  (arg, index) =>
    !arg.startsWith('--') && !(index > 0 && valueFlags.includes(args[index - 1].slice(2))),
)
const device = flag('device')
if (positional.length !== 1 || device === undefined) {
  console.error(
    'usage: measure-watchos.mjs <project> --device <name or id> [--runs 10] [--sequence <seconds>] [--archive <dir>] [--skip-build] [--out <file>]',
  )
  process.exit(2)
}
const project = path.resolve(positional[0])
const runs = Number(flag('runs', '10'))
const sequenceSeconds = Number(flag('sequence', '0'))
const platformDir = path.join(project, 'platforms', 'watchos')

const run = (command, commandArgs, options = {}) =>
  execFileSync(command, commandArgs, { encoding: 'utf8', maxBuffer: 64 << 20, ...options })

// 1. Build the Measure configuration for the watch and find the app.
if (!args.includes('--skip-build')) {
  run(
    process.execPath,
    [path.join(cli, 'bin', 'wear.js'), 'build', 'watchos', '--measure', '--device'],
    { cwd: project, stdio: 'inherit' },
  )
}
const products = path.join(platformDir, 'build-device', 'Build', 'Products', 'Measure-watchos')
const apps = fs.existsSync(products)
  ? fs.readdirSync(products).filter(name => name.endsWith('.app'))
  : []
if (apps.length !== 1) {
  console.error(`expected one .app in ${products}, found ${apps.length}`)
  process.exit(1)
}
const app = path.join(products, apps[0])
const bundleId = run('plutil', [
  '-extract',
  'CFBundleIdentifier',
  'raw',
  path.join(app, 'Info.plist'),
]).trim()

// 2. Install.
run('xcrun', ['devicectl', 'device', 'install', 'app', '--device', device, app], {
  stdio: 'inherit',
})

/**
 * Launches the app with its standard output attached and collects what it
 * prints until `done(text)` holds, the console ends or `timeoutMs` passes; the
 * launch is then detached (the next launch ends the app with
 * --terminate-existing). `onText(text)` is called with the output so far each
 * time more arrives. Resolves with the text and how it ended: `end` (`done`
 * held), `console closed` or `timeout`.
 */
const launch = (done, timeoutMs, onText) =>
  new Promise(resolve => {
    const child = spawn(
      'xcrun',
      [
        'devicectl',
        'device',
        'process',
        'launch',
        '--console',
        '--terminate-existing',
        '--device',
        device,
        bundleId,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let text = ''
    let ended
    const finish = why => {
      ended ??= why
      clearTimeout(timer)
      clearInterval(poll)
      child.kill('SIGTERM')
      resolve({ text, ended })
    }
    const read = chunk => {
      text += chunk
      onText?.(text)
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.on('close', () => finish('console closed'))
    const timer = setTimeout(() => finish('timeout'), timeoutMs)
    const poll = setInterval(() => {
      if (!done(text)) return
      // A short wait collects the lines that follow the one that matched.
      clearInterval(poll)
      ended = 'end'
      setTimeout(() => finish('end'), 1500)
    }, 250)
  })

const raw = {}
const starts = []
for (let index = 0; index < runs; index++) {
  const last = index === runs - 1
  // The last start stays up for the sample five seconds after its first render.
  const { text } = await launch(
    output => (last ? /at=first/.test(output) : /start\.cold_ms=/.test(output)),
    40_000,
  )
  raw[`start-${index}.txt`] = text
  const perf = parse.parsePerfLines(text)
  const value = metric =>
    perf.find(entry => entry.metric === metric && entry.value !== undefined && !entry.fields?.at)
      ?.value
  starts.push({
    'start.cold': value('start.cold'),
    'start.engine': value('start.engine'),
    'start.bundle': value('start.bundle'),
    'start.firstRender': value('start.firstRender'),
    first: Object.fromEntries(
      perf.filter(entry => entry.fields?.at === 'first').map(entry => [entry.metric, entry.value]),
    ),
  })
}
const startSummary = {}
for (const key of ['start.cold', 'start.engine', 'start.bundle', 'start.firstRender']) {
  startSummary[key] = parse.summarize(
    starts.map(entry => entry[key]).filter(value => value !== undefined),
  )
}

// 3. Round trips and the second sample: the taps are made on the watch. The
// recorder repeats its summaries every 20 round trips (at=progress), so the
// numbers survive a console that ends before the app prints its end summary.
let sequence
if (sequenceSeconds > 0) {
  console.log('Tap the controls of the app on the watch, then press the Digital Crown to leave it.')
  console.log(
    'Keep the screen on while tapping: the app prints its summaries when it leaves the front.',
  )
  const began = Date.now()
  let shown = 0
  const { text, ended } = await launch(
    output => /at=end/.test(output),
    sequenceSeconds * 1000,
    output => {
      const trips = parse.progressRoundTrips(output)
      if (trips > shown) {
        shown = trips
        console.log(`round trips so far: ${trips}`)
      }
    },
  )
  raw['sequence.txt'] = text
  const found = parse.parseSequence(text)
  // The end summary is what the lines say, whichever way the console closed.
  const phase = found.source === 'end' ? 'end' : ended
  const growthKb = parse.watchGrowthKb(text)
  sequence = {
    'render.apply': found['render.apply'],
    'action.roundTrip': found['action.roundTrip'],
    end: found.end,
    progress: found.progress,
    'mem.growth': growthKb === undefined ? undefined : { kilobytes: growthKb },
    ended: phase,
    numbersFrom: found.source,
    roundTrips: found.roundTrips,
  }
  const count = `${found.roundTrips} round ${found.roundTrips === 1 ? 'trip' : 'trips'} recorded`
  if (phase === 'end') {
    console.log(`Sequence ended with the end summary of the app: ${count}.`)
    if (found.roundTrips === 0) {
      const seconds = Math.round((Date.now() - began) / 1000)
      console.log(
        `The app went to the background after ${seconds} s, before any round trip. Start again and keep the screen on while tapping.`,
      )
    }
  } else if (phase === 'console closed') {
    console.log(
      `Sequence ended because the console closed before the end summary: ${count}, from the last progress lines.`,
    )
  } else {
    console.log(
      `Sequence ended at the timeout of ${sequenceSeconds} s without an end summary: ${count}, from the last progress lines.`,
    )
  }
}

// 4. Size: the report of the export, or the watch app of the archive.
let size
const archiveRoot = path.resolve(flag('archive', path.join(platformDir, 'build', 'release')))
if (fs.existsSync(archiveRoot)) {
  const report = spawnSync('find', [archiveRoot, '-name', 'App Thinning Size Report.txt'], {
    encoding: 'utf8',
  })
    .stdout.trim()
    .split('\n')[0]
  if (report) {
    size = {
      'size.app.watchos': { report: parse.parseThinningReport(fs.readFileSync(report, 'utf8')) },
    }
  } else {
    const watchApp = spawnSync('find', [archiveRoot, '-path', '*/Watch/*.app', '-maxdepth', '8'], {
      encoding: 'utf8',
    })
      .stdout.trim()
      .split('\n')[0]
    if (watchApp) {
      const kilobytes = Number(run('du', ['-sk', watchApp]).split(/\s+/)[0])
      size = { 'size.app.watchos': { archiveAppKilobytes: kilobytes } }
    }
  }
}

const listing = run('xcrun', ['devicectl', 'list', 'devices'])
const commit = (() => {
  try {
    return run('git', ['rev-parse', 'HEAD'], { cwd: repo }).trim()
  } catch {
    return undefined
  }
})()
const result = {
  commit,
  platform: 'watchos',
  device: {
    name: device,
    listing: listing
      .split('\n')
      .find(line => line.includes(device))
      ?.replace(/\s+/g, ' ')
      .trim(),
  },
  variant: 'Measure',
  app: bundleId,
  metrics: { start: startSummary, first: starts.at(-1)?.first, sequence, size },
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const out = path.resolve(flag('out', path.join(repo, '.measurements', `watchos-${stamp}.json`)))
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
const rawDir = out.replace(/\.json$/, '.raw')
fs.mkdirSync(rawDir, { recursive: true })
for (const [name, text] of Object.entries(raw)) fs.writeFileSync(path.join(rawDir, name), text)
console.log(`wrote ${out}`)
