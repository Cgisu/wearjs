// The steps of the Wear OS emulator check, least proven first. Each `run`
// returns its evidence or throws with what it saw instead.

import { openProbe, projects, readNumber, shellErrors, tapAndRead } from './lib/probe.mjs'
import { PLUGIN_STEPS } from './plugin-steps.mjs'
import { LATE_STEPS } from './late-steps.mjs'

/**
 * The pattern a failed entry is logged with: a debuggable build logs the message, and a release
 * build only that an evaluation failed (`js error in <file>`, or `js error: unhandled promise
 * rejection` for a rejection), so the shrunk build is checked against that line.
 */
const logged = (context, debugPattern, releasePattern) =>
  context.variant === 'debug' ? debugPattern : releasePattern

/**
 * A release build logs no message for the limit, so an entry that the limit stopped is told by the
 * time it ran: close to the 10 seconds the limit allows.
 */
const checkElapsed = (context, startedAt, what) => {
  if (context.variant === 'debug') return
  const elapsed = Date.now() - startedAt
  if (elapsed < 8000) {
    throw new Error(`${what} stopped after ${elapsed} ms, not at the 10 second limit`)
  }
}

const CORE_STEPS = [
  {
    name: '1 starter app: wear run wearos',
    run: async ({ device, createProject, wear, launch }) => {
      device.adb(['uninstall', 'com.example.starter'], { allowFail: true })
      const project = createProject('starter', {
        appName: 'Starter Watch',
        appId: 'com.example.starter',
      })
      projects.starter = project
      if (!project.reused) wear(project.dir, ['add', 'wearos'])
      const since = device.now()
      const output = launch(project)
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
    name: '1 starter app: a list row navigates, Back and the swipe return',
    needs: ['1 starter app: wear run wearos'],
    run: async ({ device }) => {
      await device.tapText('Outdoor Run')
      const detail = await device.waitForText(/Workout \| .*run/i, 'the detail screen')
      device.key('KEYCODE_BACK')
      // Home comes back scrolled where it was left: the row that was tapped is
      // in view, the title and the rows under it may not be (a lazy list
      // leaves them out of the dump), so the next row is found by tapText.
      await device.waitForText(/^(?!.*SELECTED).*Outdoor Run/, 'the home screen after Back')
      await device.tapText('Pool Swim')
      await device.waitForText(/swim/, 'the detail screen for the second row')
      device.swipeRight()
      await device.waitForText(/^(?!.*SELECTED).*Pool Swim/, 'the home screen after the swipe')
      await device.tapText('Pool Swim')
      await device.waitForText(/swim/, 'the detail screen again')
      await device.tapText('Done')
      await device.waitForText(/^(?!.*SELECTED).*Outdoor Run/, 'the home screen after Done')
      return [`detail: ${detail[0]}`, 'Back, the swipe and Done return to Workouts']
    },
  },
  {
    name: '1 starter app: connectedDebugAndroidTest',
    debugOnly: true,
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
      const { device, createProject, wear, launch } = context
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
        // The probe restores its last screen: one left by an earlier run would open there.
        device.adb(['uninstall', project.applicationId], { allowFail: true })
        launch(project)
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
    name: '37 ring: alone on its screen it is centred, and it turns to a new value',
    needs: ['probe app: wear add wearos, wear run wearos'],
    run: async context => {
      const { device } = context
      const since = device.now()
      // With the animations off, a new value draws a new ring, and one that
      // does not turn would pass.
      const restoreAnimations = device.normalAnimations()
      try {
        await openProbe(context, 'ring')
        const label = (await device.nodes()).find(n => n.text === 'ring' || n.desc === 'ring')
        const width = device.width()
        const middle = (label.bounds[0] + label.bounds[2]) / 2 / width
        if (Math.abs(middle - 0.5) > 0.03) {
          throw new Error(`the ring is at ${Math.round(middle * 100)} % of the screen's width`)
        }
        // The value changes every 3 seconds between a tenth and nine tenths of
        // the ring. The time is above the part that is counted.
        const lit = []
        await context
          .waitFor(
            () => {
              lit.push(device.litPixels({ from: 0.2 }))
              return Math.max(...lit) > 2 * Math.min(...lit) && Math.min(...lit) > 0
            },
            'the ring at both values',
            { timeout: 12_000, interval: 300 },
          )
          .catch(error => {
            if (lit.length < 10) throw error
            throw new Error(
              `the ring stays: ${Math.min(...lit)} to ${Math.max(...lit)} lit pixels in ${lit.length} pictures`,
            )
          })
        const errors = shellErrors(device, since)
        if (errors.length > 0) throw new Error(`shell errors: ${errors.join(' / ')}`)
        return [
          `its middle at ${Math.round(middle * 100)} % of the width`,
          `${Math.min(...lit)} to ${Math.max(...lit)} lit pixels`,
        ]
      } finally {
        restoreAnimations()
      }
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
      await tapAndRead(device, 'Ping', /pings 1/, 'a tap after the recursion', 15_000)
      // The script catches the nesting error, a SyntaxError.
      await device.tapText('Nest')
      const nest = await device.waitForText(/nest caught \w+/, 'the nesting error', 30_000)
      await tapAndRead(device, 'Ping', /pings 2/, 'a tap after the nesting', 15_000)
      const since = device.now()
      const loopStartedAt = Date.now()
      await device.tapText('Loop')
      const limit = await context.waitFor(
        () =>
          logged(context, /10 second execution limit/, /js error in [^\n]*/).exec(
            device.logcat(since, 'wear:E *:S'),
          ),
        'the execution limit in logcat',
        { timeout: 25_000, interval: 1000 },
      )
      checkElapsed(context, loopStartedAt, 'the loop')
      await tapAndRead(device, 'Ping', /pings 3/, 'a tap after the loop was stopped', 15_000)
      return [recurse[0], `nest: ${nest[0]}`, `loop: ${limit[0]}`, 'pings 1, 2, 3 after each']
    },
  },
  {
    name: '23 engine: the standard library, regular expressions and typed arrays',
    needs: ['probe app: wear add wearos, wear run wearos'],
    run: async context => {
      await openProbe(context, 'engine')
      const line = await context.device.waitForText(
        /engine facts (\d+) differ (\d+) (\S*); checks differ (\d+) ?(\S*)/,
        'the engine line',
      )
      const [, facts, factDiffs, factNames, checkDiffs, checkNames] = line
      if (factDiffs !== '0') throw new Error(`${factDiffs} of ${facts} facts differ: ${factNames}`)
      if (checkDiffs !== '0') throw new Error(`${checkDiffs} checks differ: ${checkNames}`)
      return `${facts} facts of the conformance set hold, every check holds`
    },
  },
  {
    name: '24 tempo example: home, settings, breathing and history',
    run: async context => {
      const { device, createProject, wear, launch } = context
      device.adb(['uninstall', 'com.example.tempo'], { allowFail: true })
      const project = createProject('tempo', {
        appName: 'Tempo',
        appId: 'com.example.tempo',
        example: 'tempo',
      })
      if (!project.reused) wear(project.dir, ['add', 'wearos'])
      const since = device.now()
      launch(project)
      try {
        await device.waitForText(/Tempo/, 'the Tempo home screen', 40_000)
        await device.tapText('Settings', { scroll: 12 })
        await device.waitForText(/ACCENT/, 'the settings screen')
        device.key('KEYCODE_BACK')
        await device.tapText('Breathe', { scroll: 12 })
        await device.waitForText(/Begin|Minutes|Inhale|Hold|Exhale/, 'the breathing screen')
        device.key('KEYCODE_BACK')
        await device.tapText('History', { scroll: 12 })
        await device.waitForText(/History/, 'the history screen')
        device.key('KEYCODE_BACK')
        await device.waitForText(/^(?!.*ACCENT).*Settings/, 'the home screen after Back')
        const errors = shellErrors(device, since)
        if (errors.length > 0) throw new Error(`shell errors: ${errors.join(' / ')}`)
        return ['home, Settings, Breathe and History open and Back returns']
      } finally {
        device.adb(['uninstall', 'com.example.tempo'], { allowFail: true })
      }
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
    name: '31 rows: a tap on each glyph button of a row reaches its own handler',
    needs: ['probe app: wear add wearos, wear run wearos'],
    run: async context => {
      const { device } = context
      const since = device.now()
      await openProbe(context, 'rows')
      await device.waitForText(/P0 M0 N0/, 'the counts before a tap')
      // The glyph buttons are found by the name TalkBack reads, where the row
      // is drawn first: low on a small round screen, which moves and scales a
      // row to keep its ends inside the circle. Nothing is scrolled.
      const buttons = (await device.nodes()).filter(n =>
        ['Previous', 'Play', 'Next'].includes(n.desc),
      )
      if (buttons.length !== 3) {
        throw new Error(`glyph buttons on screen: ${buttons.map(n => n.desc).join(', ') || 'none'}`)
      }
      const middle = (buttons[1].bounds[1] + buttons[1].bounds[3]) / 2 / device.height()
      for (const [label, expected] of [
        ['Previous', 'P1 M0 N0'],
        ['Next', 'P1 M0 N1'],
        ['Play', 'P1 M1 N1'],
        ['Previous', 'P2 M1 N1'],
      ]) {
        await device.tapText(label, { scroll: 0 })
        await device.waitForText(new RegExp(expected), `${expected} after a tap on ${label}`)
      }
      const errors = shellErrors(device, since)
      if (errors.length > 0) throw new Error(`shell errors: ${errors.join(' / ')}`)
      return [
        `the row at ${Math.round(middle * 100)} % of the screen's height`,
        'Previous, Next, Play and Previous again: P2 M1 N1',
      ]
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
          logged(
            context,
            /Unhandled promise rejection: [^\n]*probe rejection/,
            /js error: unhandled promise rejection/,
          ).exec(device.logcat(since, 'wear:E *:S')),
        'the unhandled rejection in logcat',
        { timeout: 15_000, interval: 500 },
      )
      await tapAndRead(
        device,
        'Ping',
        new RegExp(`pings ${pings + 1}`),
        'a tap after the rejection',
        15_000,
      )
      // Promise jobs that queue one another stop at the limit of their entry.
      since = device.now()
      const chainStartedAt = Date.now()
      await device.tapText('Chain')
      const limit = await context.waitFor(
        () =>
          logged(context, /10 second execution limit/, /js error in [^\n]*/).exec(
            device.logcat(since, 'wear:E *:S'),
          ),
        'the execution limit in logcat',
        { timeout: 25_000, interval: 1000 },
      )
      checkElapsed(context, chainStartedAt, 'the chain')
      await tapAndRead(
        device,
        'Ping',
        new RegExp(`pings ${pings + 2}`),
        'a tap after the chain was stopped',
        15_000,
      )
      // A chain of promises in which each one waits for the next fills the
      // heap before the time limit. The job that runs out of the
      // 64 MB cap rejects its promise, which no handler takes, and the entry
      // ends with the unhandled-rejection report, whose message is the memory
      // message. The process lives on and the next entry is answered.
      const pid = device.pid(projects.probe.applicationId)
      since = device.now()
      await device.tapText('Memory')
      const memoryPattern = logged(
        context,
        /Unhandled promise rejection: script failed: out of memory or uncatchable error/,
        /js error: unhandled promise rejection/,
      )
      const memory = await context.waitFor(
        () => memoryPattern.exec(device.logcat(since, 'wear:E *:S')),
        'the unhandled-rejection report of the memory cap in logcat',
        { timeout: 25_000, interval: 1000 },
      )
      const crash = device.logcat(since, 'AndroidRuntime:E *:S')
      if (/FATAL EXCEPTION/.test(crash)) throw new Error(`the app ended: ${crash.slice(0, 400)}`)
      if (device.pid(projects.probe.applicationId) !== pid)
        throw new Error('the process changed after the memory stop')
      await tapAndRead(
        device,
        'Ping',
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
