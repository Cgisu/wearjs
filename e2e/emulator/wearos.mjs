// The Wear OS emulator check: builds the shell from `wear init` projects,
// installs it on a running emulator and drives it with adb. Every step prints
// `ok`, `not ok` or `skip` with the evidence it read from the screen
// (`uiautomator dump`), logcat or `dumpsys`. See e2e/README.md.
//
//   node e2e/emulator/wearos.mjs [--serial <emulator serial>] [--only <step prefix>,...] [--keep]
//     [--scratch <dir>] [--reuse] [--no-install] [--variant debug|measure] [--engine quickjs|rhino]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { repoRoot, sleep, waitFor } from '../lib/env.mjs'
import { Device, pickEmulator } from './lib/adb.mjs'
import { createProject, DEFAULT_ENGINE, ENGINES, gradle, wear } from './lib/project.mjs'
import { createRunner } from './lib/runner.mjs'
import { NOT_COVERED, STEPS } from './steps.mjs'

const args = process.argv.slice(2)
const option = name => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : undefined
}
const only = option('only')?.split(',')
const keep = args.includes('--keep')
// Development of the check itself: keep projects that exist in --scratch.
const reuse = args.includes('--reuse')
// With --reuse: launch the probe that is installed instead of building it again.
const noInstall = args.includes('--no-install')
// `debug` (the default) installs the debug build with `wear run wearos`. `measure`
// builds and installs the measure variant, which is shrunk with the release
// rules and not debuggable; steps that need the development channel or `run-as`
// are skipped.
const variant = option('variant') ?? 'debug'
if (!['debug', 'measure'].includes(variant)) {
  console.error(`--variant is debug or measure, not ${variant}`)
  process.exit(1)
}

// The engine of the Wear OS shell of every project the check makes: the
// default of `wearos.engine` (QuickJS) leaves the key out, `rhino` sets it.
const engine = option('engine') ?? DEFAULT_ENGINE
if (!ENGINES.includes(engine)) {
  console.error(`--engine is ${ENGINES.join(' or ')}, not ${engine}`)
  process.exit(1)
}

// The CLI runs its built output; build it when it is missing.
if (!fs.existsSync(path.join(repoRoot, 'packages/cli/dist/index.js'))) {
  console.log('# building the packages (pnpm build)')
  const built = spawnSync('pnpm', ['build'], { cwd: repoRoot, stdio: 'inherit' })
  if (built.status !== 0) process.exit(1)
}

let serial
try {
  serial = pickEmulator(option('serial'))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
const device = new Device(serial)
const release = device.shell('getprop ro.build.version.release').trim()
const sdk = device.shell('getprop ro.build.version.sdk').trim()
console.log(
  `# Wear OS emulator check on ${serial} (Android ${release}, API ${sdk}), engine ${engine}`,
)

const scratch = option('scratch') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'wear-emulator-'))
fs.mkdirSync(scratch, { recursive: true })
console.log(`# scratch projects in ${scratch}`)

const runner = createRunner({ only })
runner.cleanup(device.stayAwake())
// Turn the charger off so the charging screen does not cover the app.
device.adb(['emu', 'power', 'ac', 'off'], { allowFail: true })
device.adb(['emu', 'power', 'status', 'discharging'], { allowFail: true })
runner.cleanup(() => {
  device.adb(['emu', 'power', 'ac', 'on'], { allowFail: true })
  device.adb(['emu', 'power', 'status', 'charging'], { allowFail: true })
})
const restoreFontScale = device.defaultFontScale()
runner.cleanup(restoreFontScale)
console.log(`# font scale 1.0 for the run (found ${restoreFontScale.found})`)
if (!keep) runner.cleanup(() => fs.rmSync(scratch, { recursive: true, force: true }))

/** Builds the project for the variant, installs it and starts it; returns the output of `wear`. */
const launch = project => {
  if (variant === 'debug') return wear(project.dir, ['run', 'wearos'])
  const built = wear(project.dir, ['build', 'wearos', '--measure'])
  device.adb([
    'install',
    '-r',
    path.join(project.shellDir, 'app/build/outputs/apk/measure/app-measure.apk'),
  ])
  device.shell(`am start -S -n ${project.applicationId}/wearjs.shell.MainActivity`)
  return `${built}\nlaunched`
}

const context = {
  variant,
  launch,
  device,
  serial,
  scratch,
  runner,
  engine,
  createProject: (name, options) => createProject(scratch, name, { ...options, reuse, engine }),
  reuse,
  noInstall,
  gradle: (project, tasks) => gradle(project, tasks, serial),
  wear,
  sleep,
  waitFor,
  measurements: {},
}

let interrupted = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    interrupted = true
    console.log(`# interrupted by ${signal}`)
    await runner.finish()
    process.exit(130)
  })
}

for (const step of STEPS) {
  if (interrupted) break
  if (step.debugOnly && variant !== 'debug') {
    runner.skip(step.name, `needs the debug build, this run is ${variant}`)
    continue
  }
  await runner.step(step.name, () => step.run(context), { needs: step.needs })
}
if (Object.keys(context.measurements).length > 0) {
  console.log('\n# measurements')
  for (const [name, value] of Object.entries(context.measurements)) console.log(`${name}: ${value}`)
}
for (const [name, reason] of NOT_COVERED) runner.notCovered(name, reason)
const ok = await runner.finish()
process.exit(ok ? 0 : 1)
