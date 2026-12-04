// The steps of the Wear OS emulator check, least proven first. Each `run`
// returns its evidence or throws with what it saw instead.

import { openProbe, projects, readNumber, shellErrors } from './lib/probe.mjs'
import { PLUGIN_STEPS } from './plugin-steps.mjs'
import { LATE_STEPS } from './late-steps.mjs'

const CORE_STEPS = [
  {
    name: '1 starter app: wear run wearos',
    run: async ({ device, createProject, wear }) => {
      for (const id of ['com.example.starter', 'com.example.wearprobe']) {
        device.adb(['uninstall', id], { allowFail: true })
      }
      const project = createProject('starter', {
        appName: 'Starter Watch',
        appId: 'com.example.starter',
      })
      projects.starter = project
      if (!project.reused) wear(project.dir, ['add', 'wearos'])
      const since = device.now()
      const output = wear(project.dir, ['run', 'wearos'])
      if (!/launched/.test(output)) throw new Error(`no launch reported:\n${output.slice(-500)}`)
      await device.waitForText(/Workouts/, 'the starter title', 30_000)
      const text = await device.screenText()
      const errors = shellErrors(device, since)
      if (errors.length > 0) throw new Error(`shell errors: ${errors.join(' / ')}`)
      return [
        `pid ${device.pid(project.applicationId) ? 'running' : 'missing'}`,
        `screen: ${text.slice(0, 120)}`,
      ]
    },
  },
  {
    name: '1 starter app: a list row navigates and Back returns',
    needs: ['1 starter app: wear run wearos'],
    run: async ({ device }) => {
      await device.tapText('Outdoor Run')
      const detail = await device.waitForText(/Workout \| .*run/i, 'the detail screen')
      device.key('KEYCODE_BACK')
      // Home comes back scrolled where it was left: the rows, not the title, are in view.
      await device.waitForText(/^(?!.*SELECTED).*Pool Swim/, 'the home screen after Back')
      await device.tapText('Pool Swim')
      await device.waitForText(/swim/, 'the detail screen for the second row')
      await device.tapText('Done')
      await device.waitForText(/^(?!.*SELECTED).*Outdoor Run/, 'the home screen after Done')
      return [`detail: ${detail[0]}`, 'Back and Done return to Workouts']
    },
  },
  {
    name: '1 starter app: connectedDebugAndroidTest',
    needs: ['1 starter app: wear run wearos'],
    run: async ({ gradle }) => {
      const output = gradle(projects.starter, ['connectedDebugAndroidTest'])
      const started = /Starting (\d+) tests on (.+)/.exec(output)
      if (!/BUILD SUCCESSFUL/.test(output)) throw new Error(output.slice(-800))
      return started ? `${started[1]} test(s) passed on ${started[2].trim()}` : 'BUILD SUCCESSFUL'
    },
  },
  {
    name: 'probe app: wear add wearos, wear run wearos',
    run: async context => {
      const { device, createProject, wear } = context
      const project = createProject('probe', {
        appName: 'Wear Probe',
        appId: 'com.example.wearprobe',
        probe: true,
      })
      projects.probe = project
      if (!project.reused) wear(project.dir, ['add', 'wearos'])
      if (context.reuse && context.noInstall) {
        device.shell(`am start -S -n ${project.applicationId}/wearjs.shell.MainActivity`)
      } else {
        wear(project.dir, ['run', 'wearos'])
      }
      await device.waitForText(/probe tick/, 'the probe list', 30_000)
      return 'probe list on screen'
    },
  },
  {
    name: '2 renders driven by a timer',
    needs: ['probe app: wear add wearos, wear run wearos'],
    run: async context => {
      const { device } = context
      const since = device.now()
      await openProbe(context, 'tick')
      const first = await readNumber(device, /ticks (\d+)/)
      await context.waitFor(
        async () => (await readNumber(device, /ticks (\d+)/)) >= first + 3,
        'three more ticks',
        { timeout: 15_000, interval: 500 },
      )
      await device.tapText('Same')
      await device.waitForText(/mark same/, 'the identical writes')
      await device.tapText('Tap')
      await device.waitForText(/taps 1 /, 'the tap after the identical writes')
      const after = await readNumber(device, /ticks (\d+)/)
      await context.waitFor(
        async () => (await readNumber(device, /ticks (\d+)/)) >= after + 2,
        'ticks after the tap',
        { timeout: 10_000, interval: 500 },
      )
      const errors = shellErrors(device, since)
      if (errors.length > 0) throw new Error(`shell errors: ${errors.join(' / ')}`)
      return [`ticks ${first} -> ${after}+`, 'ten identical writes, then a tap counted']
    },
  },
  {
    name: '3 engine limits: recursion, nesting, endless loop',
    needs: ['probe app: wear add wearos, wear run wearos'],
    run: async context => {
      const { device } = context
      await openProbe(context, 'limits')
      await device.tapText('Recurse')
      const recurse = await device.waitForText(/recurse caught \w+/, 'the recursion error', 30_000)
      await device.tapText('Ping')
      await device.waitForText(/pings 1/, 'a tap after the recursion')
      // Rhino's JSON.parse recurses in Java: running out of the thread's stack
      // ends the evaluation (the shell reports it and renews the engine
      // context) instead of reaching the script's catch.
      let since = device.now()
      await device.tapText('Nest')
      const nest = await context.waitFor(
        async () =>
          /nest caught \w+/.exec(await device.screenText()) ||
          /script exceeded the stack[^\n]*/.exec(device.logcat(since, 'wear:E *:S')),
        'the nesting error on screen or in logcat',
        { timeout: 30_000, interval: 1000 },
      )
      await device.tapText('Ping')
      await device.waitForText(/pings 2/, 'a tap after the nesting')
      since = device.now()
      await device.tapText('Loop')
      const limit = await context.waitFor(
        () => /10 second execution limit/.exec(device.logcat(since, 'wear:E *:S')),
        'the execution limit in logcat',
        { timeout: 25_000, interval: 1000 },
      )
      await device.tapText('Ping')
      await device.waitForText(/pings 3/, 'a tap after the loop was stopped', 15_000)
      return [recurse[0], `nest: ${nest[0]}`, `loop: ${limit[0]}`, 'pings 1, 2, 3 after each']
    },
  },
  {
    name: '4 error codes reach JavaScript',
    needs: ['probe app: wear add wearos, wear run wearos'],
    run: async context => {
      await openProbe(context, 'codes')
      const line = await context.device.waitForText(
        /shell (\S+) phone (\S+) arg (\S+)/,
        'the codes line',
      )
      const [, shell, phone, arg] = line
      if (shell !== '2') throw new Error(`shell version ${shell}`)
      if (phone !== 'DISABLED') throw new Error(`PhoneLink with its capability off: ${phone}`)
      if (arg !== 'INVALID_ARGUMENT') throw new Error(`Storage.set with a number value: ${arg}`)
      const text = await context.device.screenText()
      if (!/java undefined packages undefined/.test(text))
        throw new Error(`host objects visible: ${text}`)
      return [line[0], 'java undefined packages undefined']
    },
  },
  {
    name: '18 entries: many awaited calls, an unhandled rejection, a job chain at the limit, a promise chain at the heap budget',
    needs: ['probe app: wear add wearos, wear run wearos'],
    run: async context => {
      const { device } = context
      await openProbe(context, 'entries')
      const pings = await readNumber(device, /pings (\d+)/)
      // Each of the calls is answered in an entry of its own.
      await device.tapText('Many')
      const many = await device.waitForText(/many \d+/, 'the count of answered calls', 120_000)
      if (many[0] !== 'many 2000') throw new Error(`answered calls: ${many[0]}`)
      // A rejection no handler takes is reported, and the script goes on.
      let since = device.now()
      await device.tapText('Reject')
      const rejection = await context.waitFor(
        () =>
          /Unhandled promise rejection: [^\n]*probe rejection/.exec(
            device.logcat(since, 'wear:E *:S'),
          ),
        'the unhandled rejection in logcat',
        { timeout: 15_000, interval: 500 },
      )
      await device.tapText('Ping')
      await device.waitForText(new RegExp(`pings ${pings + 1}`), 'a tap after the rejection')
      // Promise jobs that queue one another stop at the limit of their entry.
      since = device.now()
      await device.tapText('Chain')
      const limit = await context.waitFor(
        () => /10 second execution limit/.exec(device.logcat(since, 'wear:E *:S')),
        'the execution limit in logcat',
        { timeout: 25_000, interval: 1000 },
      )
      await device.tapText('Ping')
      await device.waitForText(
        new RegExp(`pings ${pings + 2}`),
        'a tap after the chain was stopped',
        15_000,
      )
      // A chain of promises in which each one waits for the next fills the
      // heap before the time limit. The heap budget stops the entry with the
      // memory message; the process lives on and the next entry is answered.
      const pid = device.pid(projects.probe.applicationId)
      since = device.now()
      await device.tapText('Memory')
      const memory = await context.waitFor(
        () =>
          /script failed: out of memory or uncatchable error/.exec(
            device.logcat(since, 'wear:E *:S'),
          ),
        'the memory message in logcat',
        { timeout: 25_000, interval: 1000 },
      )
      const crash = device.logcat(since, 'AndroidRuntime:E *:S')
      if (/FATAL EXCEPTION/.test(crash)) throw new Error(`the app ended: ${crash.slice(0, 400)}`)
      if (device.pid(projects.probe.applicationId) !== pid)
        throw new Error('the process changed after the memory stop')
      await device.tapText('Ping')
      await device.waitForText(
        new RegExp(`pings ${pings + 3}`),
        'a tap after the memory stop',
        15_000,
      )
      return [
        many[0],
        rejection[0],
        `chain: ${limit[0]}`,
        `memory: ${memory[0]}, same process`,
        'a tap counted after each',
      ]
    },
  },
]

export const STEPS = [...CORE_STEPS, ...PLUGIN_STEPS, ...LATE_STEPS]

export const NOT_COVERED = [
  ['phone-link', 'needs a paired phone'],
  ['push (FCM)', 'needs a Firebase project and a Google account'],
  ['Google account sign-in', 'needs a Google account on the emulator'],
  ['Play Integrity verdict', 'needs a Play-installed app and a Cloud project'],
]
