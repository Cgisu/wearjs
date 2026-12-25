// The watchOS simulator check: builds the shell from `wear init` projects,
// installs it on a watch simulator and drives it through the accessibility
// tree with a UI test that serves commands (e2e/simulator/agent). Every step
// prints `ok`, `not ok` or `skip` with the evidence it read from the screen,
// from the app's output or from the CLI. See e2e/README.md.
//
//   node e2e/simulator/watchos.mjs [--udid <simulator udid>] [--only <step prefix>,...] [--keep]
//     [--scratch <dir>] [--reuse]
//
// Without --udid it runs on the booted watch simulator, or else on the first
// one of the newest installed watchOS.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { repoRoot, sleep, waitFor } from '../lib/env.mjs'
import { createProject, wear } from '../emulator/lib/project.mjs'
import { createRunner } from '../emulator/lib/runner.mjs'
import { Simulator, pickSimulator } from './lib/simctl.mjs'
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

if (process.platform !== 'darwin') {
  console.error('The watchOS simulator check runs on macOS with Xcode.')
  process.exit(1)
}

// The CLI runs its built output; build it when it is missing.
if (!fs.existsSync(path.join(repoRoot, 'packages/cli/dist/index.js'))) {
  console.log('# building the packages (pnpm build)')
  const built = spawnSync('pnpm', ['build'], { cwd: repoRoot, stdio: 'inherit' })
  if (built.status !== 0) process.exit(1)
}

let sim
try {
  if (args.includes('--udid') && !option('udid')) throw new Error('--udid needs a simulator udid.')
  sim = new Simulator(pickSimulator(option('udid')))
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
console.log(`# watchOS simulator check on ${sim.name} (${sim.udid}, ${sim.runtime})`)

const scratch = option('scratch') ?? fs.mkdtempSync(path.join(os.tmpdir(), 'wear-simulator-'))
fs.mkdirSync(scratch, { recursive: true })
console.log(`# scratch projects in ${scratch}`)

const runner = createRunner({ only })
if (!keep) runner.cleanup(() => fs.rmSync(scratch, { recursive: true, force: true }))
// The simulator is shut down at the end when this run started it.
const booted = sim.boot()
console.log(`# simulator ${booted ? 'booted for this run' : 'was already booted'}`)
if (booted) runner.cleanup(() => sim.shutdown())
runner.cleanup(() => sim.detach())

const context = {
  sim,
  agent: undefined,
  scratch,
  runner,
  createProject: (name, options) =>
    createProject(scratch, name, { ...options, platform: 'watchos', reuse }),
  reuse,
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
  await runner.step(step.name, () => step.run(context), { needs: step.needs })
}
if (Object.keys(context.measurements).length > 0) {
  console.log('\n# measurements')
  for (const [name, value] of Object.entries(context.measurements)) console.log(`${name}: ${value}`)
}
for (const [name, reason] of NOT_COVERED) runner.notCovered(name, reason)
const ok = await runner.finish()
process.exit(ok ? 0 : 1)
