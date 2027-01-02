// The steps of the watchOS simulator check, least proven first. Each `run`
// returns its evidence or throws with what it saw instead.
import fs from 'node:fs'
import path from 'node:path'
import { sleep, waitFor } from '../lib/env.mjs'
import { TYPE, startAgent } from './lib/agent.mjs'
import {
  bundleOf,
  installAgent,
  openProbe,
  probeAppDir,
  logSize,
  projects,
  readNumber,
  shellErrors,
  skipStep,
  startApp,
  swipeUntil,
  waitForPrinted,
} from './lib/probe.mjs'
import { LATE_STEPS } from './late-steps.mjs'

const STARTER = '1 starter app: wear run watchos'
const PROBE = 'probe app: wear add watchos, wear run watchos'

/** The rows of the keys probe that counted a tap, as "<row> taps <n>". */
const tappedRows = text => [...text.matchAll(/\b([rn]\d+) taps ([1-9]\d*)/g)].map(m => m[0])

/**
 * The row of the keys probe at the top of the list: the one that starts nearest
 * to the end of the navigation bar, where a restored list puts it. Two rows
 * when the list rests about halfway between them.
 */
const rowsAtTop = ({ elements }) => {
  const bar = elements.find(e => e.type === TYPE.navigationBar)
  if (!bar) throw new Error('no navigation bar in the tree')
  const rows = elements
    .filter(e => e.type === TYPE.button && /^[rn]\d+ taps/.test(e.label))
    .map(e => ({ name: e.label.split(' ')[0], away: Math.abs(e.y - bar.y - bar.h) }))
    .sort((a, b) => a.away - b.away)
  return rows.filter(row => row.away - rows[0].away < 6).map(row => row.name)
}

/** A straight line of about 1.5 km for the simulated position (step 9). */
const ROUTE = ['37.4220,-122.0840', '37.4355,-122.0840']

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
    name: '31 rows: a tap on each glyph button of a row reaches its own handler',
    needs: [PROBE],
    run: async context => {
      const { agent } = context
      const { file, since } = await startApp(context, projects.probe)
      await agent.waitForText(/probe entries/, 'the probe list', 30_000)
      await openProbe(context, 'rows', /P0 M0 N0/)
      // The glyph buttons are found by the name VoiceOver reads.
      for (const [label, expected] of [
        ['Previous', 'P1 M0 N0'],
        ['Next', 'P1 M0 N1'],
        ['Play', 'P1 M1 N1'],
        ['Previous', 'P2 M1 N1'],
      ]) {
        await agent.tapText(label)
        await agent.readAtTop(new RegExp(expected), `${expected} after a tap on ${label}`)
      }
      const errors = shellErrors(file, since)
      if (errors.length > 0) throw new Error(`shell errors: ${errors.join(' / ')}`)
      return 'Previous, Next, Play and Previous again: P2 M1 N1'
    },
  },
  {
    name: '9 location: positions of a simulated route, one position, then PERMISSION_DENIED after revoke',
    needs: [PROBE],
    run: async context => {
      const { agent, sim } = context
      const bundleId = bundleOf(projects.probe)
      sim.privacy('grant', 'location', bundleId)
      sim.startRoute(ROUTE)
      try {
        await startApp(context, projects.probe)
        await openProbe(context, 'location', /fixes \d+ accuracy/)
        await agent.tapText('Start')
        const started = await agent.readAtTop(
          /\w+ (precise|approximate) updating|[A-Z_]{4,}/,
          'the updates',
        )
        if (started[0] !== 'granted precise updating') throw new Error(`start: ${started[0]}`)
        const moving = await agent.readAtTop(/fixes ([3-9]|\d{2,}) accuracy \d+/, 'three positions')
        await agent.tapText('Stop')
        await agent.readAtTop(/stopped/, 'the updates stopped')
        // The probe still listens, so the count shows a position that comes after Stop.
        await sleep(1500)
        const [, atStop] = await agent.readAtTop(/fixes (\d+)/, 'the count after Stop')
        await sleep(3000)
        const [, later] = await agent.readAtTop(/fixes (\d+)/, 'the count three seconds later')
        if (later !== atStop)
          throw new Error(`fixes ${atStop} after Stop, ${later} three seconds later`)
        await agent.tapText('Here')
        const here = await agent.readAtTop(/here within \d+|[A-Z_]{4,}/, 'one position', 25_000)
        if (!here[0].startsWith('here')) throw new Error(`one position: ${here[0]}`)
        sim.privacy('revoke', 'location', bundleId)
        await startApp(context, projects.probe)
        await openProbe(context, 'location', /fixes \d+ accuracy/)
        await agent.tapText('Start')
        const denied = await agent.readAtTop(
          /\w+ (precise|approximate) updating|[A-Z_]{4,}/,
          'the refusal',
        )
        if (denied[0] !== 'PERMISSION_DENIED') throw new Error(`after revoke: ${denied[0]}`)
        return [started[0], moving[0], here[0], `after revoke: ${denied[0]}`]
      } finally {
        sim.clearLocation()
        sim.privacy('reset', 'location', bundleId)
      }
    },
  },
  {
    // What the widget extension draws from is read here. The watch face and the
    // Smart Stack are the system's own views, whose texts no test can read.
    name: '38 widgets: what the app publishes is where the widget extension of the installed app reads it',
    needs: [PROBE],
    run: async context => {
      const { agent, sim } = context
      const bundleId = bundleOf(projects.probe)
      const extensions = fs
        .readdirSync(path.join(sim.appContainer(bundleId), 'PlugIns'))
        .filter(name => name.endsWith('Widgets.appex'))
      if (extensions.length !== 1) throw new Error(`widget extensions: ${extensions.join(', ')}`)
      const group = `group.${projects.probe.applicationId}`
      const file = path.join(sim.groupContainer(bundleId, group), 'wear-widgets.json')
      const stored = () =>
        fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).widgets.cups : undefined
      await startApp(context, projects.probe)
      await openProbe(context, 'widgets', /Publish/)
      await agent.tapUntil('Publish', /published 4 of 8/, 'the published value')
      const content = stored()
      if (content?.text !== '4 of 8' || content.progress !== 0.5)
        throw new Error(`stored: ${JSON.stringify(content)}`)
      await agent.tapUntil('Clear', /cleared/, 'the cleared widget')
      if (stored() !== undefined) throw new Error(`stored after clear: ${JSON.stringify(stored())}`)
      return [
        `${extensions[0]} in the app`,
        `stored ${JSON.stringify(content)}, and none after clear`,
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
      const before = rowsAtTop(await agent.tree())
      // The app leaves the front, the process ends, and the launch restores the
      // screen and its scroll position.
      const pid = sim.pid(bundleId)
      await agent.home()
      await sleep(2500)
      sim.terminate(bundleId)
      await sim.waitForExit(bundleId)
      await startApp(context, projects.probe)
      let top = []
      await waitFor(
        async () => {
          top = rowsAtTop(await agent.tree())
          return before.includes(top[0])
        },
        `row ${before.join(' or ')} at the top after the relaunch`,
        { timeout: 30_000, interval: 300 },
      ).catch(async error => {
        throw new Error(
          `${error.message}; at the top: ${top.join(', ')}; ${await agent.describe(30)}`,
        )
      })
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
        `${top[0]} at the top before and after the process ended and a launch, r01 out of view before it`,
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

// The system UI of the watch (the permission alert, a delivered
// notification). Its views are not in the accessibility tree that the agent
// reads, so the step taps them at their place on the screen, through this
// application.
const CAROUSEL = 'com.apple.Carousel'
// Their places in points, by the size of the screen: Allow on the permission
// alert scrolled to its end, the card of a notification delivered on the watch
// face, and the first button of a pushed notification shown in full, under its
// content.
const SYSTEM_PLACES = {
  // 46 mm
  '208x248': { allow: [104, 182], card: [104, 80], share: [104, 143] },
  // 40 mm
  '162x197': { allow: [81, 160], card: [80, 66], share: [80, 149] },
}
/**
 * What shows when the opened screen is left: a row of the home screen, or a
 * button of the notify screen that a restored stack would have there. The
 * buttons and not the title, which `texts` leaves out on a small screen.
 */
const BELOW_OPENED = /probe \w+|Schedule open|Push buttons|Cancel repeats/

/** The places on the screen of the simulator; undefined for a size not listed. */
const systemPlaces = async agent => {
  const { screen } = await agent.tree()
  return screen && SYSTEM_PLACES[`${screen[2]}x${screen[3]}`]
}

OPEN_STEPS.push({
  name: '27 notifications with open: a delivered notification tapped after the app ended opens its screen',
  needs: [PROBE],
  run: async context => {
    const { agent, sim } = context
    const bundleId = bundleOf(projects.probe)
    await startApp(context, projects.probe)
    const places = await systemPlaces(agent)
    if (!places) {
      throw skipStep(
        `the positions of the system's alert and notification card are known for these screens only, in points: ${Object.keys(SYSTEM_PLACES).join(', ')}`,
      )
    }
    await openProbe(context, 'notify', /Schedule open/)
    await agent.tapText('Allow')
    // The permission alert: the crown scrolls it to its end, where Allow is
    // the last of its two buttons. A touch on Don't Allow denies; one on the
    // text does nothing. The alert can come up after the first turns, which
    // then leave it at its top, so the turns and the touch are repeated until
    // the app has the answer.
    await sleep(2500)
    let permission
    for (let round = 0; round < 3 && !permission; round++) {
      await agent.crown(3)
      await sleep(1000)
      await agent.crown(3)
      await sleep(1500)
      await agent.target(CAROUSEL)
      await agent.tapAt(...places.allow)
      await agent.target(bundleId)
      permission = await agent
        .waitForText(/permission \w+/, 'the answer to the permission alert', 5000)
        .catch(() => undefined)
    }
    if (!permission) {
      throw new Error(`no answer to the permission alert${await agent.shoot('27-permission-wait')}`)
    }
    if (permission[0] !== 'permission granted') {
      throw new Error(`${permission[0]}${await agent.shoot('27-permission')}`)
    }
    // Delivered 8 seconds after it is scheduled; the app ends before that.
    await agent.tapText('Schedule open')
    await agent.waitForText(/scheduled 1/, 'the scheduled notification')
    await agent.home()
    sim.terminate(bundleId)
    await sim.waitForExit(bundleId)
    await sleep(12_000)
    const atDelivery = sim.pid(bundleId)
      ? 'a process of the app ran at the delivery'
      : 'no process of the app ran'
    // The notification shows on the watch face as a card at the top.
    let opened
    for (let attempt = 0; attempt < 3 && !opened; attempt++) {
      await agent.target(CAROUSEL)
      await agent.tapAt(...places.card)
      await agent.target(bundleId)
      opened = await agent
        .waitForText(
          /opened tapped \w+ notification (before|after) heard \d+/,
          'the opened screen',
          8000,
        )
        .catch(() => undefined)
    }
    if (!opened)
      throw new Error(
        `the tapped notification did not open the screen${await agent.shoot('27-tap')}`,
      )
    // A cold start: the stack is home and the target, not the screen restored.
    const below = await agent.backUntil(BELOW_OPENED, 'the screen below the opened one')
    if (!/probe \w+/.test(below[0]))
      throw new Error('Back led to the restored notify screen, not to home')
    return [opened[0].replace(/ up .*$/, ''), atDelivery, 'Back leads to home']
  },
})

OPEN_STEPS.push({
  name: '32 repeating notifications: one entry each with the next time, and a place for each weekday',
  // The permission is asked for and answered there.
  needs: [PROBE, OPEN_STEPS[OPEN_STEPS.length - 1].name],
  run: async context => {
    const { agent } = context
    await startApp(context, projects.probe)
    await openProbe(context, 'notify', /Schedule open/)
    const tapped = Date.now()
    await agent.tapText('Repeat')
    const set = await agent.readAtTop(/repeats at (\d+:\d+)/, 'the repeats scheduled')
    const read = async () => {
      await agent.tapText('Pending')
      const text = await agent.readAtTop(
        /daily \d \d+:\d+, days \d 12:0|days \d 12:0, daily \d \d+:\d+|nothing pending/,
        'the two repeats',
      )
      return /daily (\d) (\d+:\d+)/.exec(text[0]) ?? []
    }
    const [, day, time] = await read()
    if (time !== set[1]) throw new Error(`daily is at ${time}, scheduled ${set[1]}`)
    // The simulator runs on the host's clock: wait until the time has passed, then the next one is a day later.
    // The app schedules it one to two minutes after the tap, which can be after midnight.
    const [hour, minute] = time.split(':').map(Number)
    const due = new Date(tapped)
    due.setHours(hour, minute, 5, 0)
    if (due.getTime() < tapped) due.setDate(due.getDate() + 1)
    await sleep(Math.max(0, due.getTime() - Date.now()))
    const [, nextDay, nextTime] = await read()
    if (nextTime !== time || Number(nextDay) !== (Number(day) + 1) % 7)
      throw new Error(`after it was due: ${nextDay} ${nextTime}, before ${day} ${time}`)
    await agent.tapText('Places')
    const places = await agent.readAtTop(/places \S+ \S+ \S+/, 'the places taken', 20_000)
    if (places[0] !== 'places taken taken INVALID_ARGUMENT') throw new Error(places[0])
    await agent.tapText('Repeat')
    await agent.readAtTop(/repeats at/, 'the repeats scheduled again')
    await agent.tapText('Cancel repeats')
    await agent.readAtTop(/cancelled/, 'the repeats cancelled')
    await agent.tapText('Pending')
    await agent.readAtTop(/nothing pending/, 'nothing pending after cancel')
    return [
      set[0],
      `one entry each; daily ${day} ${time}, then ${nextDay} ${nextTime}`,
      places[0],
      'nothing pending after cancel',
    ]
  },
})

// A push as APNs delivers it, naming the category the probe registers.
const PUSH_WITH_BUTTONS = {
  aps: { alert: { title: 'Probe push', body: 'Pushed with buttons' }, category: 'probe' },
  wearjs: JSON.stringify({
    id: 'probepush',
    priority: 'default',
    data: { n: 9 },
    category: 'probe',
  }),
}

OPEN_STEPS.push({
  name: '33 push buttons: a simulated push shows the buttons of the category the app registered, and one opens its screen',
  needs: [PROBE, OPEN_STEPS.find(step => step.name.startsWith('27 ')).name],
  run: async context => {
    const { agent, sim } = context
    const bundleId = bundleOf(projects.probe)
    await startApp(context, projects.probe)
    const { share } = await systemPlaces(agent)
    await openProbe(context, 'notify', /Schedule open/)
    await agent.tapText('Push buttons')
    const sent = await agent.readAtTop(/push [\w ]+/, 'the categories sent')
    if (!/push (categories sent|apns)/.test(sent[0])) throw new Error(sent[0])
    await sleep(2000)
    await agent.home()
    sim.terminate(bundleId)
    await sim.waitForExit(bundleId)
    // The next change of the screen has to be the notification, not the minute
    // on the watch face. A face that does not rest within 10 seconds gives no
    // picture: the first still one after the push is taken as the notification.
    const second = new Date().getSeconds()
    if (second > 30) await sleep((61 - second) * 1000)
    const face = await sim
      .waitForStill('the watch face at rest', { still: 1500, timeout: 10_000 })
      .catch(() => undefined)
    sim.push(bundleId, PUSH_WITH_BUTTONS)
    // The notification comes in small, where a tap opens the app, and then
    // shows in full, with the buttons of its category under the content.
    await sim.waitForStill('the notification in full', { after: face })
    // A touch after which the button's screen does not show is repeated. The
    // button closes the notification, so the next touch can open the screen
    // only when the one before it missed.
    let opened
    let taps = 0
    while (!opened) {
      const shown = await agent.shoot(`33-before-tap-${++taps}`)
      await agent.target(CAROUSEL)
      await agent.tapAt(...share)
      await agent.target(bundleId)
      opened = await agent
        .waitForText(
          /opened pushshare launch notification (before|after) heard [1-9]/,
          'the screen of the Share button',
          10_000,
        )
        .catch(async error => {
          if (taps < 3) return undefined
          throw new Error(`${error.message}${shown}${await agent.shoot('33-share')}`)
        })
    }
    // A cold start: the stack is home and the button's screen.
    const below = await agent.backUntil(BELOW_OPENED, 'the screen below the opened one')
    if (!/probe \w+/.test(below[0]))
      throw new Error('Back led to the restored notify screen, not to home')
    return [
      sent[0].trim(),
      `${opened[0].replace(/ up .*$/, '')} (${taps} ${taps === 1 ? 'tap' : 'taps'})`,
      'Back leads to home',
    ]
  },
})

export const STEPS = [...CORE_STEPS, ...OPEN_STEPS, ...LATE_STEPS]

export const NOT_COVERED = [
  [
    'Health (HealthKit workout, heart rate, steps)',
    'the simulator has no heart-rate or motion sensors and no Health permission sheet to answer',
  ],
  [
    'push (APNs)',
    'a push sent through APNs needs a signing key and a device token; step 33 delivers one with simctl push',
  ],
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
