// The steps of the watchOS simulator check, least proven first. Each `run`
// returns its evidence or throws with what it saw instead.
import { sleep } from '../lib/env.mjs'
import { startAgent } from './lib/agent.mjs'
import {
  bundleOf,
  installAgent,
  openProbe,
  probeAppDir,
  logSize,
  projects,
  readNumber,
  shellErrors,
  startApp,
  swipeUntil,
  waitForPrinted,
} from './lib/probe.mjs'
import { LATE_STEPS } from './late-steps.mjs'

const STARTER = '1 starter app: wear run watchos'
const PROBE = 'probe app: wear add watchos, wear run watchos'

/** The rows of the keys probe that counted a tap, as "<row> taps <n>". */
const tappedRows = text => [...text.matchAll(/\b([rn]\d+) taps ([1-9]\d*)/g)].map(m => m[0])

const CORE_STEPS = [
  {
    name: STARTER,
    run: async context => {
      const { sim, createProject, wear, scratch } = context
      for (const id of ['com.example.starter.watchkitapp', 'com.example.simprobe.watchkitapp']) {
        sim.uninstall(id)
      }
      const project = createProject('starter', {
        appName: 'Starter Watch',
        appId: 'com.example.starter',
      })
      projects.starter = project
      if (!project.reused) wear(project.dir, ['add', 'watchos'])
      // The agent's test is part of the project that `wear run` generates; it
      // serves the commands of every step that follows, for every project.
      installAgent(project)
      const output = wear(project.dir, ['run', 'watchos'])
      if (!/simulator/.test(output))
        throw new Error(`wear run did not name the simulator:\n${output.slice(-600)}`)
      context.agent = await startAgent({
        shellDir: project.shellDir,
        simulator: sim,
        folder: `${scratch}/agent`,
        logFile: `${scratch}/agent.log`,
      })
      context.agent.shots = `${scratch}/shots`
      context.runner.cleanup(() => context.agent.stop())
      const { file, since } = await startApp(context, project)
      await context.agent.waitForText(/Workouts/, 'the starter title', 40_000)
      const text = await context.agent.screenText()
      const errors = shellErrors(file, since)
      if (errors.length > 0) throw new Error(`shell errors: ${errors.join(' / ')}`)
      return [
        `pid ${sim.pid(bundleOf(project)) ? 'running' : 'missing'}`,
        `screen: ${text.slice(0, 120)}`,
      ]
    },
  },
  {
    name: '1 starter app: a list row round-trips to JS, Back and Done return',
    needs: [STARTER],
    run: async ({ agent }) => {
      await agent.tapUntil('Outdoor Run', /Workout \| .*run|Done/i, 'the detail screen')
      const detail = await agent.screenText()
      const home = await agent.backUntil(/Pool Swim|Outdoor Run/, 'the home screen after Back')
      const how = home.how
      await agent.tapUntil('Pool Swim', /swim/i, 'the detail screen for the second row')
      await agent.tapUntil('Done', /Pool Swim|Outdoor Run/, 'the home screen after Done')
      return [`detail: ${detail.slice(0, 80)}`, `Back (${how}) and Done return to Workouts`]
    },
  },
  {
    name: PROBE,
    needs: [STARTER],
    run: async context => {
      const { sim, createProject, wear } = context
      sim.uninstall('com.example.simprobe.watchkitapp')
      const project = createProject('probe', {
        appName: 'Sim Probe',
        appId: 'com.example.simprobe',
        probe: probeAppDir,
      })
      projects.probe = project
      if (!project.reused) wear(project.dir, ['add', 'watchos'])
      wear(project.dir, ['run', 'watchos'])
      await startApp(context, project)
      await context.agent.waitForText(/probe entries/, 'the probe list', 40_000)
      return 'probe list on screen'
    },
  },
  {
    name: '18 entries: many awaited calls, an unhandled rejection, a job chain at the limit, a promise chain at the heap budget',
    needs: [PROBE],
    run: async context => {
      const { agent, sim } = context
      const { applicationId } = projects.probe
      const file = (await startApp(context, projects.probe)).file
      await agent.waitForText(/probe entries/, 'the probe list', 30_000)
      await openProbe(context, 'entries', /pings \d+/)
      const pings = await readNumber(agent, /pings (\d+)/)
      const bundleId = bundleOf(projects.probe)
      // Each of the calls is answered in an entry of its own.
      await agent.tapText('Many')
      const many = await agent.readAtTop(/many \d+/, 'the count of answered calls', 180_000)
      if (many[0] !== 'many 2000') throw new Error(`answered calls: ${many[0]}`)
      // A rejection no handler takes is reported, and the script goes on.
      let since = logSize(file)
      await agent.tapText('Reject')
      const rejection = await waitForPrinted(
        file,
        since,
        /\[wear js error\] [^\n]*probe rejection/,
        'the unhandled rejection',
        15_000,
      )
      await agent.tapText('Ping')
      await agent.readAtTop(new RegExp(`pings ${pings + 1}`), 'a tap after the rejection')
      // Promise jobs that queue one another stop at the limit of their entry.
      since = logSize(file)
      await agent.tapText('Chain')
      const limit = await waitForPrinted(
        file,
        since,
        /script exceeded the 10 second execution limit/,
        'the execution limit',
        30_000,
      )
      await agent.tapText('Ping')
      await agent.readAtTop(new RegExp(`pings ${pings + 2}`), 'a tap after the chain was stopped')
      // A chain of promises in which each one waits for the next fills the heap
      // before the time limit. QuickJS turns the failed allocation in a job into
      // a rejection, which is reported with the memory message; the chain ends,
      // the process lives on and the next entry is answered.
      const pid = sim.pid(bundleId)
      since = logSize(file)
      await agent.tapText('Memory')
      const memory = await waitForPrinted(
        file,
        since,
        /Unhandled promise rejection: script failed: out of memory or uncatchable error/,
        'the report of the stopped chain',
        30_000,
      )
      if (sim.pid(bundleId) !== pid) throw new Error('the process changed after the memory stop')
      await agent.tapText('Ping')
      await agent.readAtTop(new RegExp(`pings ${pings + 3}`), 'a tap after the memory stop')
      return [
        many[0],
        rejection[0].slice(0, 80),
        `chain: ${limit[0]}`,
        `memory: ${memory[0]}, same process ${applicationId}`,
        'a tap counted after each',
      ]
    },
  },
  {
    name: '19 keys: scroll restored after a relaunch, a row inserted above a keyed row',
    needs: [PROBE],
    run: async context => {
      const { agent, sim } = context
      const bundleId = bundleOf(projects.probe)
      await openProbe(context, 'keys', /Reset/)
      await agent.tapText('Reset')
      await agent.waitForText(/^(?!.*n1 taps).*r01 taps 0/, 'the twelve rows after Reset')
      // A row low in the list is brought into view; the first row leaves it.
      const low = await swipeUntil(agent, /r10 taps 0/, 'swipeUp', 'row r10')
      if (/r01 taps/.test(low)) throw new Error(`r01 still in view with r10: ${low.slice(0, 200)}`)
      // The app leaves the front, the process ends, and the launch restores the
      // screen and its scroll position.
      const pid = sim.pid(bundleId)
      await agent.home()
      await sleep(2500)
      sim.terminate(bundleId)
      await sim.waitForExit(bundleId)
      await startApp(context, projects.probe)
      await agent.waitForText(
        /^(?!.*r01 taps).*r10 taps 0/,
        'row r10 in view, r01 not, after the relaunch',
        30_000,
      )
      const newPid = sim.pid(bundleId)
      if (!newPid || newPid === pid) throw new Error('no new process after the terminate')
      // A tap before the insertion and one after it, on the same keyed row.
      await swipeUntil(agent, /r07 taps 0/, 'swipeDown', 'row r07')
      await agent.tapUntil('r07 taps 0', /r07 taps 1/, 'the first tap counted on r07', {
        scroll: 0,
        tries: 1,
      })
      await swipeUntil(agent, /Insert/, 'swipeDown', 'the Insert chip')
      await agent.tapUntil('Insert', /n1 taps 0/, 'the row inserted at the top', {
        scroll: 0,
        tries: 1,
      })
      await swipeUntil(agent, /r07 taps 1/, 'swipeUp', 'row r07 after the insertion')
      const after = await agent.tapUntil(
        'r07 taps 1',
        /r06 taps 0.*r07 taps 2|r07 taps 2.*r08 taps 0/,
        'the second tap counted on r07',
        { scroll: 0, tries: 1 },
      )
      const others = tappedRows(await agent.screenText()).filter(row => !row.startsWith('r07 '))
      if (others.length > 0) throw new Error(`another row counted a tap: ${others.join(', ')}`)
      return [
        'r10 in view and r01 not, before and after the process ended and a launch',
        'Insert put n1 above the rows',
        `r07 counted both taps, before and after the insertion; neighbours: ${after[0]}`,
      ]
    },
  },
]

const OPEN_STEPS = [
  {
    name: '26 open requests: one held at launch is offered before the app runs, above a restored stack',
    needs: [PROBE],
    run: async context => {
      const { agent, sim } = context
      const bundleId = bundleOf(projects.probe)
      // A stack two screens deep that a relaunch would restore.
      await openProbe(context, 'life', /level 1/)
      await agent.tapText('Deeper')
      await agent.waitForText(/level 2/, 'the second level')
      await agent.home()
      await sleep(2500)
      sim.terminate(bundleId)
      await sim.waitForExit(bundleId)
      // A development build takes a request named in the environment of its
      // launch into its holder before the runtime exists, as a notification
      // tapped before the launch reaches it.
      const request = JSON.stringify({
        v: 1,
        source: 'test',
        route: 'opened',
        params: { tag: 'cold' },
      })
      const { file, since } = await startApp(context, projects.probe, {
        env: { WEAR_OPEN_REQUEST: request },
      })
      const cold = await agent.waitForText(
        /opened cold launch/,
        'the screen of the request',
        30_000,
      )
      const errors = shellErrors(file, since)
      if (errors.length > 0) throw new Error(`shell errors: ${errors.join(' / ')}`)
      // The request won over the restored stack: home is below it, not level 2.
      // A tap during the first screen's transition is lost; backUntil retries.
      await agent.backUntil(/probe \w+|level [12]/, 'the screen below the opened one')
      const home = await agent.screenText()
      if (/level [12]/.test(home))
        throw new Error(`a restored screen is below: ${home.slice(0, 200)}`)
      return [cold[0], 'back leads to home, not to the restored level 2']
    },
  },
]

export const STEPS = [...CORE_STEPS, ...OPEN_STEPS, ...LATE_STEPS]

export const NOT_COVERED = [
  [
    'Health (HealthKit workout, heart rate, steps)',
    'the simulator has no heart-rate or motion sensors and no Health permission sheet to answer',
  ],
  ['push (APNs)', 'needs a signed app with a push entitlement and a token from a real device'],
  ['phone-link', 'needs a paired iPhone simulator with the companion app'],
  [
    'Digital Crown and Double Tap hardware',
    'the crown is turned by a test command, not by hardware; Double Tap exists on a watch only',
  ],
  [
    'haptics, always-on display, wrist-down behaviour',
    'the simulator has no Taptic Engine and no wrist sensor',
  ],
  ['Sign in with Apple, App Attest', 'need a signed-in account and a device'],
]
