/* global process, console, setTimeout */
// Measures a Wear OS app on an emulator or a watch over adb: the start of the
// process, the round trips of a scripted sequence of taps, memory, processor
// time and, with bundletool, the download size. The app is built as the
// measure variant (`wear build wearos --measure`), which carries the
// recorder; the numbers are the metrics of docs/guide/performance.md.
//
// Usage: node packages/cli/scripts/measure-wearos.mjs <project> [options]
//   --serial <id>      the device (default: the only one attached)
//   --runs <n>         cold starts (default 10)
//   --taps <n>         taps of the sequence (default 620)
//   --cycle <a,b,...>  labels tapped in turn (default "Outdoor Run,Done", the starter)
//   --idle <seconds>   the idle window (default 300; 0 skips it)
//   --samples-at <a,b,...>  read `dumpsys meminfo` after these taps (for a long sequence)
//   --apk <file>       install this measure APK instead of building
//   --aab <file>       the measure app bundle for the download size (default: built with Gradle)
//   --profile          compile the app with its baseline profile before the starts
//   --no-size          skip the download size
//   --out <file>       the JSON file (default <repo>/.measurements/wearos-<time>.json)
// Needs the built packages (pnpm build) and adb. A project is made by `wear init`
// with the wearos platform added.
import { execFileSync, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const parse = require('./measure-parse.cjs')
const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.resolve(cli, '..', '..')

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback
}
const has = name => args.includes(`--${name}`)
const valueFlags = ['serial', 'runs', 'taps', 'cycle', 'idle', 'samples-at', 'apk', 'aab', 'out']
const positional = args.filter(
  (arg, index) =>
    !arg.startsWith('--') && !(index > 0 && valueFlags.includes(args[index - 1].slice(2))),
)
if (positional.length !== 1) {
  console.error(
    'usage: measure-wearos.mjs <project> [--serial <id>] [--runs 10] [--taps 620] [--cycle a,b] [--idle 300] [--samples-at 200,600,1000] [--apk <file>] [--aab <file>] [--profile] [--no-size] [--out <file>]',
  )
  process.exit(2)
}
const project = path.resolve(positional[0])
const runs = Number(flag('runs', '10'))
const taps = Number(flag('taps', '620'))
const cycle = flag('cycle', 'Outdoor Run,Done').split(',')
const idleSeconds = Number(flag('idle', '300'))
const samplePoints = has('samples-at') ? parse.parseSamplePoints(flag('samples-at', '')) : []

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const sdk =
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  path.join(os.homedir(), 'Library/Android/sdk')
const adbPath =
  process.env.ADB ||
  (fs.existsSync(path.join(sdk, 'platform-tools', 'adb'))
    ? path.join(sdk, 'platform-tools', 'adb')
    : 'adb')

const adbRaw = (extra, options = {}) =>
  spawnSync(adbPath, extra, {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
    timeout: options.timeout ?? 120_000,
  })

const attached = adbRaw(['devices'])
  .stdout.split('\n')
  .slice(1)
  .map(line => line.trim().split(/\s+/))
  .filter(([, state]) => state === 'device')
  .map(([serial]) => serial)
const serial = flag('serial', attached.length === 1 ? attached[0] : undefined)
if (!serial || !attached.includes(serial)) {
  console.error(`name the device with --serial; attached: ${attached.join(', ') || 'none'}`)
  process.exit(1)
}
const adb = (...rest) => adbRaw(['-s', serial, ...rest]).stdout
const shell = (command, timeout) => adbRaw(['-s', serial, 'shell', command], { timeout }).stdout

const config = JSON.parse(fs.readFileSync(path.join(project, 'wear.config.json'), 'utf8'))
const applicationId = config.appId
const activity = `${applicationId}/wearjs.shell.MainActivity`
const platformDir = path.join(project, 'platforms', 'wearos')

const raw = {}
const keep = (name, text) => {
  raw[name] = text
  return text
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const out = path.resolve(flag('out', path.join(repo, '.measurements', `wearos-${stamp}.json`)))
const writeRaw = () => {
  const rawDir = out.replace(/\.json$/, '.raw')
  fs.mkdirSync(rawDir, { recursive: true })
  for (const [name, text] of Object.entries(raw)) fs.writeFileSync(path.join(rawDir, name), text)
}
/** Stops the run; what the device printed so far is kept beside the JSON file. */
const bail = message => {
  writeRaw()
  console.error(`${message}\n(captures: ${out.replace(/\.json$/, '.raw')})`)
  process.exit(1)
}

// 1. Build and install the measure variant.
let apk = flag('apk')
if (!apk) {
  execFileSync(
    process.execPath,
    [path.join(cli, 'bin', 'wear.js'), 'build', 'wearos', '--measure'],
    { cwd: project, stdio: 'inherit' },
  )
  apk = path.join(platformDir, 'app', 'build', 'outputs', 'apk', 'measure', 'app-measure.apk')
}
const install = adbRaw(['-s', serial, 'install', '-r', apk])
if (install.status !== 0 || !/Success/.test(install.stdout)) {
  console.error(`install failed: ${install.stdout}${install.stderr}`)
  process.exit(1)
}

const identity = {
  model: shell('getprop ro.product.model').trim(),
  release: shell('getprop ro.build.version.release').trim(),
  sdk: shell('getprop ro.build.version.sdk').trim(),
  abi: shell('getprop ro.product.cpu.abi').trim(),
  characteristics: shell('getprop ro.build.characteristics').trim(),
  emulator: serial.startsWith('emulator-'),
}

// An APK that adb installs is not compiled until the system does it in the
// background. With --profile the app's baseline profile is installed and
// compiled first, the state it has after that.
if (has('profile')) {
  const answer = parse.parseProfileBroadcast(
    keep(
      'profile-install.txt',
      shell(
        `am broadcast --include-stopped-packages -a androidx.profileinstaller.action.INSTALL_PROFILE ${applicationId}/androidx.profileinstaller.ProfileInstallReceiver`,
      ),
    ),
  )
  if (!answer.ok) bail(`the baseline profile was not installed: ${answer.reason}`)
  shell(`am force-stop ${applicationId}`)
  keep('profile-compile.txt', shell(`cmd package compile -f -m speed-profile ${applicationId}`))
}
const compiled = parse.parseDexopt(
  keep('dexopt.txt', shell('dumpsys package dexopt')),
  applicationId,
)
if (has('profile') && compiled?.filter !== 'speed-profile') {
  bail(`the app was not compiled with its profile: ${compiled?.filter ?? 'no state was read'}`)
}

// The screen has to stay on. The setting for that counts only on a charger, so the screen timeout is raised for
// the run as well, and put back when the script ends, also after a failure or Ctrl+C.
const screenTimeout = shell('settings get system screen_off_timeout').trim()
if (/^\d+$/.test(screenTimeout)) {
  shell('settings put system screen_off_timeout 1800000')
  process.on('exit', () => {
    shell(`settings put system screen_off_timeout ${screenTimeout}`)
    shell('svc power stayon false')
  })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1))
}
// After the timeout: a watch that is woken before keeps the shorter one until the next touch.
shell('svc power stayon true')
shell('input keyevent KEYCODE_WAKEUP')

const waitForLine = async (pattern, timeoutMs) => {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    const log = adb('logcat', '-d', '-s', 'wear.perf:I', 'ActivityTaskManager:I')
    // The lines that follow the first one are printed within a moment of it.
    if (pattern.test(log)) {
      await sleep(800)
      return adb('logcat', '-d', '-s', 'wear.perf:I', 'ActivityTaskManager:I')
    }
    await sleep(500)
  }
  return adb('logcat', '-d', '-s', 'wear.perf:I', 'ActivityTaskManager:I')
}

// 2. Cold starts.
const starts = []
for (let run = 0; run < runs; run++) {
  shell(`am force-stop ${applicationId}`)
  await sleep(1500)
  adb('logcat', '-c')
  const launched = shell(`am start -W -n ${activity}`)
  const log = await waitForLine(/start\.cold_ms=/, 20_000)
  keep(`start-${run}-logcat.txt`, log)
  keep(`start-${run}-am.txt`, launched)
  const perf = parse.parsePerfLines(log)
  const value = metric =>
    perf.find(entry => entry.metric === metric && entry.value !== undefined)?.value
  starts.push({
    amStartTotalMs: parse.parseAmStart(launched).totalMs,
    fullyDrawnMs: parse.parseFullyDrawn(log),
    'start.cold': value('start.cold'),
    'start.engine': value('start.engine'),
    'start.bundle': value('start.bundle'),
    'start.firstRender': value('start.firstRender'),
  })
}
const startSummary = {}
for (const key of Object.keys(starts[0] ?? {})) {
  startSummary[key] = parse.summarize(
    starts.map(entry => entry[key]).filter(value => value !== undefined),
  )
}

// 3. Round trips: the last start stays up; the first sample is taken five
// seconds after its first render.
await sleep(6500)
const pid = shell(`pidof ${applicationId}`).trim()
const meminfoFirst = parse.parseMeminfo(
  keep('meminfo-first.txt', shell(`dumpsys meminfo ${applicationId}`)),
)
const cpuBefore = parse.parseProcStat(shell(`cat /proc/${pid}/stat`))

function nodesOf() {
  shell('rm -f /sdcard/measure-ui.xml')
  keep('uiautomator.txt', shell('uiautomator dump /sdcard/measure-ui.xml 2>&1'))
  const xml = keep('uiautomator.xml', shell('cat /sdcard/measure-ui.xml'))
  return [...xml.matchAll(/<node\b([^>]*?)\/?>/g)].map(match => {
    const attr = name => new RegExp(`${name}="([^"]*)"`).exec(match[1])?.[1] ?? ''
    const bounds = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attr('bounds'))
    return {
      text: attr('text'),
      desc: attr('content-desc'),
      bounds: bounds ? bounds.slice(1).map(Number) : [0, 0, 0, 0],
    }
  })
}
const [width, height] = (/(\d+)x(\d+)/.exec(shell('wm size')) ?? [0, 384, 384]).slice(1).map(Number)
/** The centre of the control `label` names, scrolling the screen up until it shows. */
const findOnScreen = async label => {
  for (let attempt = 0; attempt < 6; attempt++) {
    const target = parse.findTapTarget(nodesOf(), label)
    if (target) return target
    shell(
      `input swipe ${Math.round(width / 2)} ${Math.round(height * 0.75)} ${Math.round(width / 2)} ${Math.round(height * 0.3)} 250`,
    )
    await sleep(600)
  }
  return undefined
}
const points = []
for (const label of cycle) {
  const target = await findOnScreen(label)
  if (!target) {
    bail(
      raw['uiautomator.xml']
        ? `no "${label}" on screen: pass --cycle with labels of the first screens of the app`
        : `the screen could not be read: ${raw['uiautomator.txt'].trim()}`,
    )
  }
  points.push(target)
  // A watch dropped touches sent directly after `uiautomator dump`.
  await sleep(2000)
  shell(`input tap ${target.x} ${target.y}`)
  await sleep(800)
}
// The remaining taps run on the device in one shell, a pause after each.
// The shell call waits 1 s per tap plus 120 s. With --samples-at the taps run
// in parts, and `dumpsys meminfo` is read after each part.
const pairs = Math.max(1, Math.ceil((taps - cycle.length) / cycle.length))
const sequence = points.map(point => `input tap ${point.x} ${point.y}; sleep 0.25`).join('; ')
const runPairs = count =>
  shell(
    `i=0; while [ $i -lt ${count} ]; do ${sequence}; i=$((i+1)); done`,
    120_000 + count * cycle.length * 1000,
  )
const memorySamples = [{ taps: 0, ...parse.parseMeminfoRows(raw['meminfo-first.txt']) }]
if (samplePoints.length === 0) {
  runPairs(pairs)
} else {
  const total = cycle.length * (1 + pairs)
  let done = cycle.length
  for (const point of samplePoints.filter(value => value <= total)) {
    const count = Math.ceil((point - done) / cycle.length)
    if (count > 0) {
      runPairs(count)
      done += count * cycle.length
    }
    if (memorySamples.at(-1).taps === done) continue
    await sleep(1000)
    const text = keep(`meminfo-after-${done}.txt`, shell(`dumpsys meminfo ${applicationId}`))
    memorySamples.push({ taps: done, ...parse.parseMeminfoRows(text) })
  }
  if (done < total) runPairs((total - done) / cycle.length)
}
await sleep(1000)
const cpuAfter = parse.parseProcStat(shell(`cat /proc/${pid}/stat`))
const meminfoEnd = parse.parseMeminfo(
  keep('meminfo-end.txt', shell(`dumpsys meminfo ${applicationId}`)),
)
// Leaving the app prints the summaries and takes the second sample.
shell('input keyevent KEYCODE_HOME')
const summaryLog = await waitForLine(/at=end/, 15_000)
keep('summary-logcat.txt', summaryLog)
const perf = parse.parsePerfLines(summaryLog)
const summaryOf = metric =>
  perf.find(entry => entry.metric === metric && entry.fields?.p50 !== undefined)?.fields
const at = (metric, point) =>
  perf.find(entry => entry.metric === metric && entry.fields?.at === point)?.value

const growthKb = parse.memGrowthKb(summaryLog)
if (taps >= 600 && growthKb === undefined) {
  const message = 'the log holds no sample after render 200 and render 600: mem.growth is missing'
  // With --samples-at the run goes on; the readings are in mem.samples.
  if (samplePoints.length === 0) bail(message)
  console.error(message)
}

// 4. Idle: a fresh start, then nothing for the window, display on.
let idle
if (idleSeconds > 0) {
  shell(`am force-stop ${applicationId}`)
  await sleep(1000)
  shell(`am start -W -n ${activity}`)
  await sleep(6500)
  const idlePid = shell(`pidof ${applicationId}`).trim()
  const idleBefore = parse.parseProcStat(shell(`cat /proc/${idlePid}/stat`))
  await sleep(idleSeconds * 1000)
  const idleAfter = parse.parseProcStat(shell(`cat /proc/${idlePid}/stat`))
  idle = { windowSeconds: idleSeconds, cpuMs: idleAfter - idleBefore }
}
shell('input keyevent KEYCODE_HOME')
shell('svc power stayon false')

// 5. Size, from the bundle of the measure variant.
let size
if (!has('no-size') && (flag('aab') || !flag('apk'))) {
  const bundletool = spawnSync('bundletool', ['version'], { encoding: 'utf8' })
  if (bundletool.status !== 0) {
    size = { skipped: 'bundletool was not found on PATH' }
  } else {
    if (!flag('aab')) {
      execFileSync(
        path.join(platformDir, 'gradlew'),
        [':app:bundleMeasure', '--no-daemon', '--console=plain'],
        { cwd: platformDir, stdio: 'inherit' },
      )
    }
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-measure-size-'))
    try {
      const bundle =
        flag('aab') ??
        path.join(platformDir, 'app', 'build', 'outputs', 'bundle', 'measure', 'app-measure.aab')
      const spec = path.join(work, 'device.json')
      const apks = path.join(work, 'app.apks')
      execFileSync(
        'bundletool',
        [
          'get-device-spec',
          `--adb=${adbPath}`,
          `--device-id=${serial}`,
          `--output=${spec}`,
          '--overwrite',
        ],
        { stdio: 'inherit' },
      )
      execFileSync(
        'bundletool',
        [
          'build-apks',
          `--bundle=${bundle}`,
          `--output=${apks}`,
          '--overwrite',
          `--device-spec=${spec}`,
        ],
        { stdio: 'inherit' },
      )
      const total = execFileSync(
        'bundletool',
        ['get-size', 'total', `--apks=${apks}`, `--device-spec=${spec}`],
        { encoding: 'utf8' },
      )
      const [minimum, maximum] = total.trim().split('\n').pop().split(',').map(Number)
      size = { 'size.app.wearos': { minBytes: minimum, maxBytes: maximum } }
    } finally {
      fs.rmSync(work, { recursive: true, force: true })
    }
  }
}

// Record.
const commit = (() => {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
  } catch {
    return undefined
  }
})()
const result = {
  commit,
  platform: 'wearos',
  device: identity,
  variant: 'measure',
  app: applicationId,
  compiled,
  metrics: {
    start: startSummary,
    'render.apply': summaryOf('render.apply'),
    'action.roundTrip': summaryOf('action.roundTrip'),
    'mem.footprint': {
      firstPssKb: at('mem.footprint', 'first'),
      endPssKb: at('mem.footprint', 'end'),
      render200PssKb: at('mem.footprint', 'render200'),
      render600PssKb: at('mem.footprint', 'render600'),
      growthKb,
      dumpsysFirst: meminfoFirst,
      dumpsysEnd: meminfoEnd,
    },
    'mem.samples': samplePoints.length > 0 ? memorySamples : undefined,
    'mem.engine': { firstKb: at('mem.engine', 'first'), endKb: at('mem.engine', 'end') },
    'cpu.active': { cpuMs: cpuAfter - cpuBefore, taps },
    'cpu.idle': idle,
    size,
  },
}
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
writeRaw()
console.log(`wrote ${out}`)
