// Lifecycle, the development loop and the measurements.
import fs from 'node:fs'
import path from 'node:path'
import { openDeviceSession } from '../lib/device-tools.mjs'
import { repoRoot, sleep } from '../lib/env.mjs'
import { describeRound, promptRound, targetSdkOf } from './lib/permissions.mjs'
import { startDevTarget, wear } from './lib/project.mjs'
import {
  ACTIVITY,
  launch,
  openProbe,
  probeHome,
  projects,
  readNumber,
  runAs,
  tapAndRead,
} from './lib/probe.mjs'

const PROBE = 'probe app: wear add wearos, wear run wearos'

/** A screenshot of the emulator's screen, saved in the run's scratch folder. */
function screenshot(context, name) {
  context.device.shell('screencap -p /sdcard/wear-screenshot.png')
  context.device.adb(['pull', '/sdcard/wear-screenshot.png', path.join(context.scratch, name)])
  context.device.shell('rm /sdcard/wear-screenshot.png', { allowFail: true })
}

/**
 * The settings that let `KEYCODE_SLEEP` put the screen into ambient mode: the
 * always-on display turned on (the global setting `ambient_enabled`), and no
 * stay-on, which keeps the screen interactive. Returns the undo.
 */
const ALWAYS_ON_SETTING = { namespace: 'global', key: 'ambient_enabled' }
function allowAmbient(device) {
  const { namespace, key } = ALWAYS_ON_SETTING
  const found = device.shell(`settings get ${namespace} ${key}`).trim()
  device.shell(`settings put ${namespace} ${key} 1`)
  device.shell('svc power stayon false')
  return () => {
    if (found === 'null') {
      device.shell(`settings delete ${namespace} ${key}`, { allowFail: true })
    } else {
      device.shell(`settings put ${namespace} ${key} ${found}`, { allowFail: true })
    }
    device.shell('svc power stayon true', { allowFail: true })
    device.wake()
  }
}

const app = () => projects.probe.applicationId

/** Total PSS in kB from `dumpsys meminfo`. */
function pss(device, applicationId) {
  const out = device.shell(`dumpsys meminfo ${applicationId}`)
  const match = /TOTAL PSS:\s+(\d+)/.exec(out) ?? /^\s*TOTAL\s+(\d+)/m.exec(out)
  if (!match) throw new Error(`no PSS in dumpsys meminfo: ${out.slice(0, 200)}`)
  return Number(match[1])
}

/**
 * Swipe the list until the screen text matches `pattern`: `swipeUp` moves
 * the list toward its end, `swipeDown` toward its start. Returns the text.
 */
async function swipeUntil(device, pattern, direction, description) {
  let text = ''
  for (let i = 0; i < 16; i++) {
    text = await device.screenText()
    if (pattern.test(text)) return text
    device[direction]()
    await sleep(700)
  }
  throw new Error(`${description} not in view: ${text.slice(0, 300)}`)
}

/** The rows of the keys probe that counted a tap, as "<row> taps <n>". */
const tappedRows = text => [...text.matchAll(/\b([rn]\d+) taps ([1-9]\d*)/g)].map(m => m[0])

/** The height in pixels of the probe's "level 1" line. */
async function lineHeight(device) {
  const node = (await device.nodes()).find(n => n.text.startsWith('level 1 '))
  if (!node) throw new Error('no "level 1" line on screen')
  return node.bounds[3] - node.bounds[1]
}

const BODY_SENSORS = 'android.permission.BODY_SENSORS'
const READ_HEART_RATE = 'android.permission.health.READ_HEART_RATE'

/** Health Services' synthetic providers with a walk, for a heart-rate reading; returns the undo. */
function syntheticProviders(device) {
  const broadcast = action =>
    device.shell(`am broadcast -a "${action}" com.google.android.wearable.healthservices`, {
      allowFail: true,
    })
  broadcast('whs.USE_SYNTHETIC_PROVIDERS')
  broadcast('whs.synthetic.user.START_WALKING')
  return () => {
    broadcast('whs.synthetic.user.STOP_EXERCISE')
    broadcast('whs.USE_SENSOR_PROVIDERS')
  }
}

/**
 * The state of the app's activity in `dumpsys activity activities` (the
 * `state=` line of its ActivityRecord: RESUMED, PAUSED, STOPPED, …). The
 * top resumed activity is not read: it still names the app while the
 * screen sleeps and the activity is stopped.
 */
function activityState(device, applicationId) {
  const lines = device.shell('dumpsys activity activities').split('\n')
  const at = lines.findIndex(
    line => /\bHist\b/.test(line) && line.includes(`${applicationId}/${ACTIVITY}`),
  )
  if (at < 0) throw new Error(`no activity record of ${applicationId} in dumpsys activity`)
  for (const line of lines.slice(at + 1, at + 60)) {
    if (/\bHist\b/.test(line)) break
    const state = /^\s*(?:m)?[sS]tate=(\w+)/.exec(line)
    if (state) return state[1]
  }
  throw new Error(
    `no state in the activity record of ${applicationId}: ${lines
      .slice(at, at + 30)
      .map(line => line.trim())
      .join(' / ')
      .slice(0, 1500)}`,
  )
}

/**
 * Steps 25 and 35: the dim app (e2e/emulator/dim-app) in a project of its own,
 * with `display.alwaysOn` true (25) or left out (35), put into the system's
 * ambient mode with KEYCODE_SLEEP and woken with KEYCODE_WAKEUP. The activity
 * observes ambient mode when wearObservesAmbient (WearPolicy.kt) says so: with
 * the always-on display, or on API 36 or higher for an app that targets 36 or
 * higher, which Wear OS 6 keeps visible and resumed while the screen is dimmed
 * (developer.android.com/training/wearables/always-on). Then the script hears
 * onDim, the phase `inactive` and onWake, the nodes follow their `dimmed`
 * hints, and renders after onDim's wait for the system's update of the dimmed
 * screen. Otherwise Wear OS 5 and lower show a blurred screenshot of the
 * paused app (same page), and the script hears onPause and onResume only.
 */
async function dimmedScreen(context, { name, applicationId, alwaysOn, shots }) {
  const { device, createProject, wear, launch, runner } = context
  device.adb(['uninstall', applicationId], { allowFail: true })
  const project = createProject(name, { appName: 'Dim Watch', appId: applicationId })
  fs.copyFileSync(path.join(repoRoot, 'e2e/emulator/dim-app/app.js'), project.appFile)
  const configFile = path.join(project.dir, 'wear.config.json')
  const config = JSON.parse(fs.readFileSync(configFile, 'utf8'))
  if (alwaysOn) config.display = { alwaysOn: true }
  else delete config.display
  fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n')
  if (!project.reused) wear(project.dir, ['add', 'wearos'])
  const restore = allowAmbient(device)
  runner.cleanup(restore)
  const since = device.now()
  launch(project)
  try {
    const manifest = fs.readFileSync(
      path.join(project.shellDir, 'app/src/main/AndroidManifest.xml'),
      'utf8',
    )
    if (!manifest.includes('android.permission.WAKE_LOCK'))
      throw new Error('the manifest does not declare WAKE_LOCK')
    await device.waitForText(/Screen on/, 'the app on screen', 40_000)
    const before = await device.screenText()
    if (!/5:12/.test(before) || !/Balance 1200/.test(before))
      throw new Error(`the values before dimming: ${before}`)
    const sdk = device.apiLevel()
    const target = targetSdkOf(device, applicationId)
    const observes = alwaysOn || (sdk >= 36 && target >= 36)
    const setting = `API ${sdk}, targetSdk ${target}, display.alwaysOn ${alwaysOn}`
    screenshot(context, `${shots}-on.png`)
    device.key('KEYCODE_SLEEP')
    if (!observes) return [setting, ...(await withoutObserver(context, applicationId, since))]
    const dim = await context.waitFor(
      () => /\[dim\] onDim (\w+) burnIn=(\w+) lowBit=(\w+) phase=(\w+)/.exec(device.logcat(since)),
      'onDim in logcat',
      { timeout: 20_000, interval: 500 },
    )
    const paused = await context.waitFor(
      () => /\[dim\] onPause phase=(\w+)/.exec(device.logcat(since)),
      'onPause in logcat after onDim',
      { timeout: 20_000, interval: 500 },
    )
    if (paused[1] !== 'inactive') throw new Error(`the phase while dimmed: ${paused[1]}`)
    // The hints apply in the frame the screen dims in, before the script's
    // render. The dimmed screen is read without waking it.
    const hinted = await context.waitFor(
      async () => {
        const text = await device.screenText({ wake: false })
        return /--/.test(text) && !/5:12/.test(text) && !/Balance 1200/.test(text) ? text : null
      },
      'the placeholder and the hidden text',
      { timeout: 10_000, interval: 500 },
    )
    const heldFirst = /Screen on/.test(hinted)
    // The render made in onDim is drawn at once, not at the next ambient update.
    const started = Date.now()
    const dimmedText = await readDimmed(
      context,
      /Screen dimmed/,
      'the render of onDim, drawn while dimmed',
    )
    const drawnAfter = Math.round((Date.now() - started) / 1000)
    screenshot(context, `${shots}-dimmed.png`)
    if (!device.pid(applicationId)) throw new Error('the app is not running while dimmed')
    const resumed = activityState(device, applicationId)
    if (resumed !== 'RESUMED') throw new Error(`the activity while dimmed: ${resumed}`)
    const held = await heldUntilUpdate(context, dimmedText, since)
    device.key('KEYCODE_WAKEUP')
    const wake = await context.waitFor(
      () => /\[dim\] onWake phase=(\w+) ticks=(\d+)/.exec(device.logcat(since)),
      'onWake in logcat',
      { timeout: 20_000, interval: 500 },
    )
    const resumedLine = await context.waitFor(
      () => /\[dim\] onResume phase=(\w+)/.exec(device.logcat(since)),
      'onResume in logcat after onWake',
      { timeout: 20_000, interval: 500 },
    )
    await device.waitForText(/Screen on/, 'the screen on again', 20_000)
    const after = await device.screenText()
    if (!/5:12/.test(after) || !/Balance 1200/.test(after))
      throw new Error(`the values after waking: ${after}`)
    return [
      setting,
      'manifest: WAKE_LOCK',
      `onDim: updates=${dim[1]} burnIn=${dim[2]} lowBit=${dim[3]} phase=${dim[4]}, then onPause phase=${paused[1]}`,
      `dimmed frame: "--" drawn, the hidden text gone${heldFirst ? ', the earlier render held' : ''}`,
      `the render of onDim drawn about ${drawnAfter} s after the hints`,
      `the activity while dimmed: ${resumed}`,
      held,
      `onWake: phase=${wake[1]} after ${wake[2]} ticks, onResume phase=${resumedLine[1]}, the values back`,
    ]
  } finally {
    restore()
    device.adb(['uninstall', applicationId], { allowFail: true })
  }
}

/**
 * Reads the dimmed screen until it matches `pattern`, without waitForText,
 * which wakes the screen before each read, and without waking it after a
 * failed dump. Returns the text.
 */
async function readDimmed(context, pattern, description, timeout = 20_000) {
  let seen = ''
  await context
    .waitFor(
      async () => {
        seen = await context.device.screenText({ wake: false })
        return pattern.test(seen) ? seen : null
      },
      description,
      { timeout, interval: 500 },
    )
    .catch(error => {
      throw new Error(`${error.message.split('; last value')[0]}; screen: ${seen.slice(0, 300)}`)
    })
  return seen
}

/**
 * While dimmed, the dim app's timer writes a tick into the state every
 * second. The shell holds those renders and draws the latest one at the
 * system's update of the dimmed screen (onUpdateAmbient, as rarely as once a
 * minute: developer.android.com/training/wearables/always-on): the count on
 * the screen stays, then moves once, then stays again. A wake draws the held
 * render too, so the screen is read without waking it and a change that
 * comes with onWake does not count.
 */
async function heldUntilUpdate(context, dimmedText, since) {
  const ticks = text => Number(/Screen dimmed \w+ ticks (\d+)/.exec(text)?.[1])
  const read = async () => {
    const text = await context.device.screenText({ wake: false })
    const value = ticks(text)
    if (Number.isNaN(value)) {
      const woke = /\[dim\] onWake/.test(context.device.logcat(since))
      throw new Error(
        `the dimmed screen is gone (${woke ? 'onWake ran' : 'no onWake'}): ${text.slice(0, 200)}`,
      )
    }
    return value
  }
  const first = ticks(dimmedText)
  const started = Date.now()
  let drawn
  while (Date.now() - started < 75_000) {
    await sleep(1500)
    const value = await read()
    if (value !== first) {
      // A wake draws the held render as well; this one must come while dimmed.
      if (/\[dim\] onWake/.test(context.device.logcat(since)))
        throw new Error(`ticks ${first}, then ${value} as the screen woke`)
      drawn = { value, after: Math.round((Date.now() - started) / 1000) }
      break
    }
  }
  if (!drawn)
    throw new Error(`ticks ${first} on the dimmed screen for 75 s: no update drew a later render`)
  const steady = Date.now()
  while (Date.now() - steady < 4500) {
    await sleep(1500)
    const value = await read()
    if (value !== drawn.value)
      throw new Error(`ticks ${first}, then ${drawn.value}, then ${value}: renders are not held`)
  }
  return `ticks ${first} held for ${drawn.after} s, then ticks ${drawn.value} drawn at the system's update and held again`
}

/**
 * Below API 36 an app without the always-on display does not observe ambient
 * mode (wearObservesAmbient): the system pauses it and shows its blurred
 * screenshot. The screen is not read while asleep, because a failed dump
 * wakes it.
 */
async function withoutObserver(context, applicationId, since) {
  const { device } = context
  const paused = await context.waitFor(
    () => /\[dim\] onPause phase=(\w+)/.exec(device.logcat(since)),
    'onPause in logcat',
    { timeout: 20_000, interval: 500 },
  )
  await sleep(5000)
  if (/\[dim\] onDim/.test(device.logcat(since))) throw new Error('onDim ran without the observer')
  const resumed = activityState(device, applicationId)
  if (resumed === 'RESUMED') throw new Error('the activity stayed resumed while asleep')
  device.key('KEYCODE_WAKEUP')
  const resumedLine = await context.waitFor(
    () => /\[dim\] onResume phase=(\w+)/.exec(device.logcat(since)),
    'onResume in logcat',
    { timeout: 20_000, interval: 500 },
  )
  await device.waitForText(/Screen on/, 'the screen on again', 20_000)
  const after = await device.screenText()
  if (!/5:12/.test(after) || !/Balance 1200/.test(after))
    throw new Error(`the values after waking: ${after}`)
  if (/\[dim\] onWake/.test(device.logcat(since))) throw new Error('onWake ran without onDim')
  return [
    'no ambient observer below API 36 without the always-on display',
    `asleep: onPause phase=${paused[1]}, no onDim, the activity ${resumed}`,
    `awake: onResume phase=${resumedLine[1]}, no onWake, the values back`,
  ]
}

export const LATE_STEPS = [
  {
    name: '16 lifecycle: background and return, process death, font scale',
    needs: [PROBE],
    run: async context => {
      const { device, runner } = context
      await openProbe(context, 'life')
      await device.tapText('Deeper')
      await device.waitForText(/level 2/, 'the second level')
      const pid = device.pid(app())
      device.key('KEYCODE_HOME')
      await sleep(1500)
      launch(device, app())
      await device.waitForText(/level 2/, 'the second level after returning from home')
      if (device.pid(app()) !== pid) throw new Error('the process changed on a return from home')
      // The system ends a process in the background: the snapshot restores the stack.
      device.key('KEYCODE_HOME')
      await sleep(2000)
      device.shell(`am kill ${app()}`)
      await context.waitFor(() => device.pid(app()) !== pid, 'the process to end', {
        timeout: 10_000,
      })
      launch(device, app())
      const restored = await device.waitForText(
        /level 2 up (\d+)s/,
        'the restored second level',
        20_000,
      )
      const newPid = device.pid(app())
      if (!newPid || newPid === pid) throw new Error('no new process after am kill')
      device.key('KEYCODE_BACK')
      await device.waitForText(/level 1/, 'the first level below the restored one')
      // A font scale change is handled by the activity: the script keeps running.
      const scale = device.shell('settings get system font_scale').trim()
      runner.cleanup(() =>
        device.shell(`settings put system font_scale ${/^[\d.]+$/.test(scale) ? scale : '1.0'}`),
      )
      await device.tapText('Refresh')
      const before = await readNumber(device, /level 1 up (\d+)s/)
      const heightBefore = await lineHeight(device)
      device.shell('settings put system font_scale 1.3')
      // The activity handles the change itself: the text grows in the same process.
      const heightAfter = await context.waitFor(
        async () => {
          const h = await lineHeight(device)
          return h > heightBefore ? h : 0
        },
        'the text to grow with the font scale',
        { timeout: 10_000, interval: 700 },
      )
      await device.tapText('Refresh')
      const after = await readNumber(device, /level 1 up (\d+)s/)
      device.shell(`settings put system font_scale ${/^[\d.]+$/.test(scale) ? scale : '1.0'}`)
      if (device.pid(app()) !== newPid)
        throw new Error('the process changed on a font scale change')
      if (after < before)
        throw new Error(`the script restarted on a font scale change: up ${before}s -> ${after}s`)
      return [
        'home and back: same process, level 2',
        `am kill: new process, restored "${restored[0]}"`,
        `font scale 1.3: text height ${heightBefore} -> ${heightAfter} px, same process, up ${before}s -> ${after}s`,
      ]
    },
  },
  {
    name: '19 keys: scroll restored after a relaunch, a row inserted above a keyed row',
    needs: [PROBE],
    run: async context => {
      const { device } = context
      await openProbe(context, 'keys')
      await device.tapText('Reset')
      await device.waitForText(/^(?!.*n1 taps).*r01 taps 0/, 'the twelve rows after Reset')
      // A row low in the list is brought into view; the first row leaves it.
      const low = await swipeUntil(device, /r10 taps 0/, 'swipeUp', 'row r10')
      if (/r01 taps/.test(low)) throw new Error(`r01 still in view with r10: ${low.slice(0, 200)}`)
      // The system ends the process in the background; the launch restores the
      // screen and its scroll position.
      const pid = device.pid(app())
      device.key('KEYCODE_HOME')
      await sleep(2000)
      device.shell(`am kill ${app()}`)
      await context.waitFor(() => device.pid(app()) !== pid, 'the process to end', {
        timeout: 10_000,
      })
      launch(device, app())
      await device.waitForText(
        /^(?!.*r01 taps).*r10 taps 0/,
        'row r10 in view, r01 not, after the relaunch',
        20_000,
      )
      const newPid = device.pid(app())
      if (!newPid || newPid === pid) throw new Error('no new process after am kill')
      // A tap before the insertion and one after it, on the same keyed row.
      await swipeUntil(device, /r07 taps 0/, 'swipeDown', 'row r07')
      await device.tapText('r07 taps 0', { scroll: 0 })
      await device.waitForText(/r07 taps 1/, 'the first tap counted on r07')
      // From the top the inserted row is placed below Reset, in view; with only
      // a strip of Insert in view at the top edge it is placed above the screen.
      await device.scrollToTop()
      await device.tapText('Insert', { scroll: 0 })
      await device.waitForText(/n1 taps 0/, 'the row inserted at the top')
      await swipeUntil(device, /r07 taps 1/, 'swipeUp', 'row r07 after the insertion')
      await device.tapText('r07 taps 1', { scroll: 0 })
      const after = await device.waitForText(
        /r06 taps 0.*r07 taps 2|r07 taps 2.*r08 taps 0/,
        'the second tap counted on r07',
      )
      const others = tappedRows(await device.screenText()).filter(row => !row.startsWith('r07 '))
      if (others.length > 0) throw new Error(`another row counted a tap: ${others.join(', ')}`)
      return [
        'r10 in view and r01 not, before and after am kill and a launch',
        'Insert put n1 above the rows',
        `r07 counted both taps, before and after the insertion; neighbours: ${after[0]}`,
      ]
    },
  },
  {
    name: '26 open requests: offered on a cold start, handed over while running, one activity for each start',
    needs: [PROBE],
    // The install's secret is read with run-as.
    debugOnly: true,
    run: async context => {
      const { device } = context
      const id = app()
      const request = tag =>
        JSON.stringify({ v: 1, source: 'test', route: 'opened', params: { tag } })
      const start = (tag, secret) =>
        device.shell(
          `am start -n ${id}/${ACTIVITY} --es wearjs.open.request '${request(tag)}'` +
            (secret ? ` --es wearjs.open.secret ${secret}` : ''),
        )
      // The activities in the back stack: one "Hist" line each (the other
      // lines of the dump name the same records again).
      const activities = () =>
        device
          .shell('dumpsys activity activities')
          .split('\n')
          .filter(line => /^\s*\* Hist\s+#\d+:/.test(line) && line.includes(`${id}/${ACTIVITY}`))
          .length
      // A stack two screens deep above home, from whatever place the step
      // before left: the cold start below must replace it.
      await openProbe(context, 'life')
      await device.tapText('Deeper')
      await device.waitForText(/level 2/, 'the second level')
      // A request without the secret is ignored; reading one makes the
      // install's secret, which a debug build lets run-as read.
      const since = device.now()
      start('forged')
      await context.waitFor(
        () => /ignored an open request/.exec(device.logcat(since, 'wear:W *:S')),
        'the forged request ignored in logcat',
        { timeout: 10_000, interval: 500 },
      )
      const prefs = runAs(device, id, 'cat shared_prefs/wearjs.notifications.xml')
      const secret = /name="choiceSecret">([0-9a-f]{64})</.exec(prefs)?.[1]
      if (!secret) throw new Error(`no secret in the preferences: ${prefs.slice(0, 200)}`)
      if (/opened forged/.test(await device.screenText()))
        throw new Error('the forged request opened')
      // A cold start: the process ends, then a start that carries a request.
      device.shell(`am force-stop ${id}`)
      await sleep(1000)
      start('cold', secret)
      const cold = await device.waitForText(
        /opened cold launch/,
        'the screen of the cold start',
        20_000,
      )
      const pid = device.pid(id)
      // While running: the start reaches the running activity (single top),
      // and replaces the screen of the same route with other params.
      start('warm', secret)
      const warm = await device.waitForText(
        /opened warm running/,
        'the screen of the request while running',
      )
      // A second start as the launcher makes it, while the app runs.
      device.shell(
        `am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${id}/${ACTIVITY}`,
      )
      await sleep(1500)
      const after = await device.waitForText(
        /opened warm running/,
        'the same screen after a second start',
      )
      const records = activities()
      if (records !== 1) throw new Error(`${records} MainActivity records after the starts, not 1`)
      if (device.pid(id) !== pid) throw new Error('the process changed while the app ran')
      // Back leaves the opened screen for home: the cold start replaced the
      // restored levels, and the request while running replaced the top.
      device.key('KEYCODE_BACK')
      const below = await device.waitForText(
        /probe \w+|level [12]/,
        'the screen below the opened one',
      )
      if (!/probe \w+/.test(below[0])) throw new Error(`a restored screen is below: ${below[0]}`)
      return [
        'a request without the secret ignored',
        cold[0],
        warm[0],
        `${after[0]} after a launcher start; ${records} MainActivity record, same process`,
      ]
    },
  },
  {
    name: '28 links: a VIEW intent of a declared scheme opens a screen, on a cold start and while running',
    needs: [PROBE],
    run: async context => {
      const { device } = context
      const id = app()
      // The probe declares the scheme wearprobe (links.schemes). An implicit
      // VIEW intent, as developer.android.com/training/app-links/deep-linking
      // tests one; the package keeps another app of the scheme out of it.
      const view = url =>
        device.shell(`am start -W -a android.intent.action.VIEW -d '${url}' ${id}`)
      const resolved = device.shell(
        `cmd package query-activities -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'wearprobe://open/opened' ${id}`,
      )
      if (!resolved.includes(ACTIVITY)) {
        throw new Error(`no activity resolves the link: ${resolved.slice(0, 300)}`)
      }
      // A cold start: the process ends, then the link starts the app.
      await probeHome(context)
      device.shell(`am force-stop ${id}`)
      await sleep(1000)
      view('wearprobe://open/opened?tag=urlcold')
      const cold = await device.waitForText(
        /opened urlcold launch url/,
        'the screen of the link that started the app',
        20_000,
      )
      const pid = device.pid(id)
      // While running: the link reaches the running activity (single top).
      view('wearprobe://open/opened?tag=urlwarm&extra=%C3%A9')
      const warm = await device.waitForText(
        /opened urlwarm running url/,
        'the screen of the link while running',
      )
      if (device.pid(id) !== pid) throw new Error('the process changed while the app ran')
      // A link that is not of the form is refused by the shell, and one for
      // a screen without open is dropped by the runtime: the screen stays.
      const since = device.now()
      view('wearprobe://open/opened/x?tag=bad')
      const refused = await context.waitFor(
        () => /ignored a link: its path is not one route/.exec(device.logcat(since, 'wear:W *:S')),
        'the malformed link ignored in logcat',
        { timeout: 10_000, interval: 500 },
      )
      view('wearprobe://open/home?tag=home')
      const dropped = await context.waitFor(
        () => /open request dropped: [^\n]*/.exec(device.logcat(since)),
        'the link to a screen without open dropped in logcat',
        { timeout: 10_000, interval: 500 },
      )
      await sleep(1000)
      const still = await device.waitForText(/opened urlwarm running url/, 'the screen unchanged')
      const records = device
        .shell('dumpsys activity activities')
        .split('\n')
        .filter(
          line => /^\s*\* Hist\s+#\d+:/.test(line) && line.includes(`${id}/${ACTIVITY}`),
        ).length
      if (records !== 1) throw new Error(`${records} MainActivity records after the links, not 1`)
      return [
        `the VIEW filter resolves to ${ACTIVITY}`,
        cold[0],
        warm[0],
        refused[0],
        dropped[0],
        `${still[0]} after both, ${records} MainActivity record`,
      ]
    },
  },
  {
    name: '20 mismatch: a render of another schema version shows the mismatch screen',
    run: async context => {
      const { device, createProject, wear, launch } = context
      const applicationId = 'com.example.wearmismatch'
      device.adb(['uninstall', applicationId], { allowFail: true })
      const project = createProject('mismatch', { appName: 'Mismatch Watch', appId: applicationId })
      fs.copyFileSync(path.join(repoRoot, 'e2e/emulator/mismatch-app/app.js'), project.appFile)
      if (!project.reused) wear(project.dir, ['add', 'wearos'])
      const since = device.now()
      launch(project)
      try {
        if (context.variant !== 'debug') {
          // A release build shows the fixed text and logs no detail: the sentence and the
          // script's console output are debug-only.
          await device.waitForText(
            /This app cannot start\. Update or reinstall it\./,
            'the text of a release build',
            40_000,
          )
          if (!device.pid(applicationId)) throw new Error('the app is not running')
          return ['screen: This app cannot start. Update or reinstall it.']
        }
        const shown = await device.waitForText(
          /wear\.js version mismatch: schema protocol, script (\d+), shell (\d+)\. Install one version/,
          'the mismatch sentence',
          40_000,
        )
        if (Number(shown[1]) !== Number(shown[2]) + 1) throw new Error(`versions: ${shown[0]}`)
        // The call after the render is not answered: the shell drops it.
        const after = await context.waitFor(
          () => /\[mismatch\] after (\w+)/.exec(device.logcat(since)),
          'the outcome of the call after the mismatch in logcat',
          { timeout: 15_000, interval: 500 },
        )
        if (after[1] !== 'unanswered')
          throw new Error(`the call after the mismatch was ${after[1]}`)
        const logged = device
          .logcat(since, 'wear:E *:S')
          .split('\n')
          .filter(line => line.includes('version mismatch: schema protocol'))
        if (logged.length !== 1) throw new Error(`mismatch logged ${logged.length} times`)
        if (!device.pid(applicationId)) throw new Error('the app is not running')
        return [`screen: ${shown[0]}…`, 'logged once', `the call after it: ${after[1]}`]
      } finally {
        device.adb(['uninstall', applicationId], { allowFail: true })
      }
    },
  },
  {
    name: '17 measurements',
    needs: [PROBE],
    run: async context => {
      const { device, measurements } = context
      device.shell(`am force-stop ${app()}`)
      await sleep(1000)
      const since = device.now()
      const started = device.shell(`am start -W -n ${app()}/${ACTIVITY}`)
      const total = /TotalTime:\s*(\d+)/.exec(started)
      await device.waitForText(/probe \w+/, 'the first screen', 20_000)
      // A debuggable build logs the first render; the measure build's recorder logs the start.
      const marker = await context.waitFor(
        () =>
          context.variant === 'debug'
            ? /first render after (\d+) ms/.exec(device.logcat(since, 'wear:I *:S'))
            : /start\.cold_ms=(\d+)/.exec(device.logcat(since, 'wear.perf:I *:S')),
        'the first-render marker in logcat',
        { timeout: 10_000, interval: 500 },
      )
      await sleep(3000)
      const pssStart = pss(device, app())
      await openProbe(context, 'tick')
      const ticks = await readNumber(device, /ticks (\d+)/)
      await sleep(120_000)
      const ticksAfter = await readNumber(device, /ticks (\d+)/)
      const pssLater = pss(device, app())
      const apk = path.join(
        projects.probe.shellDir,
        `app/build/outputs/apk/${context.variant}/app-${context.variant}.apk`,
      )
      const bundle = path.join(projects.probe.shellDir, 'app/src/main/assets/app/app.js')
      // mem.engine reads the engine's own heap with QuickJS, and the whole Java heap with Rhino.
      measurements.engine =
        context.engine === 'quickjs'
          ? 'QuickJS (mem.engine is the bytes in its own heap)'
          : 'Rhino (mem.engine is the Java heap in use after a collection)'
      measurements['cold start, am start -W TotalTime (ms)'] = total ? total[1] : 'n/a'
      measurements['cold start, process start to first render (ms)'] = marker[1]
      measurements['PSS after start (kB)'] = pssStart
      measurements['PSS after 2 min on the ticking screen (kB)'] =
        `${pssLater} (${ticksAfter - ticks} ticks)`
      measurements[`${context.variant} APK (bytes)`] = fs.statSync(apk).size
      measurements['bundle app.js (bytes)'] = fs.statSync(bundle).size
      return Object.entries(measurements).map(([k, v]) => `${k} ${v}`)
    },
  },
  {
    name: '5 wear dev --target wearos: channel, reload, mapped error, place kept across a reload and a relaunch',
    debugOnly: true,
    needs: ['1 starter app: wear run wearos'],
    run: async context => {
      const { device, runner } = context
      const project = projects.starter
      const original = fs.readFileSync(project.appFile, 'utf8')
      // The starter with a snapshot for a relaunch, written before `wear dev`
      // builds: a reload keeps the app's place through it, and the installed
      // bundle restores what a reloaded script saved.
      const restoring = original.replace('const app = defineApp({\n', '$&  restore: true,\n')
      if (restoring === original) throw new Error('the starter app has no defineApp({ line')
      runner.cleanup(() => fs.writeFileSync(project.appFile, original))
      fs.writeFileSync(project.appFile, restoring)
      const dev = await startDevTarget(project)
      runner.cleanup(() => dev.stop())
      try {
        await dev.waitForOutput('wearos app started on the emulator', 'the launch line', 600_000)
        await device.waitForText(/Workouts/, 'the starter on screen', 30_000)
        // The app reads its channel file once at the start and deletes it.
        const listing = device.shell(
          `run-as ${project.applicationId} sh -c 'ls -a no_backup; echo listed=$?'`,
          { allowFail: true },
        )
        if (!/listed=0/.test(listing))
          throw new Error(`run-as could not list no_backup: ${listing.trim()}`)
        if (listing.includes('wear-dev-channel.properties'))
          throw new Error('the channel file is still in no_backup')
        const pid = device.pid(project.applicationId)
        // A reload brings the home screen back scrolled where it was left,
        // with its title above the screen when the list was scrolled: a title
        // is read with the list back at its top.
        const titleShown = (pattern, description) =>
          context.waitFor(
            async () => {
              device.wake()
              await device.scrollToTop()
              return pattern.exec(await device.screenText())
            },
            `${description} on screen`,
            { timeout: 30_000, interval: 1000 },
          )
        fs.writeFileSync(
          project.appFile,
          restoring.replace("title: 'Workouts'", "title: 'Workouts Live'"),
        )
        await titleShown(/Workouts Live/, 'the edited title without a rebuild')
        if (device.pid(project.applicationId) !== pid)
          throw new Error('the process changed on reload')
        fs.writeFileSync(
          project.appFile,
          restoring
            .replace("title: 'Workouts'", "title: 'Workouts Throw'")
            .replace(
              "onSelect: id => navigate('detail', { workout: id }),",
              "onSelect: id => {\n              throw new Error('probe failure ' + id)\n            },",
            ),
        )
        await titleShown(/Workouts Throw/, 'the second reload')
        await device.tapText('Outdoor Run')
        const mapped = await dev.waitForOutput(
          '\\[[^\\]\\n]*:error\\] Error: probe failure run[^\\n]*',
          'the thrown error in the dev server output',
          20_000,
        )
        if (!/app\/app\.js:\d+/.test(mapped[0]))
          throw new Error(`not mapped to source: ${mapped[0]}`)
        // A reload keeps the app's place: a reload while the detail screen
        // shows comes back on that screen, from the new bundle, in the same
        // process, with the home screen below it.
        const again = restoring.replace("title: 'Workouts'", "title: 'Workouts Again'")
        fs.writeFileSync(project.appFile, again)
        await titleShown(/Workouts Again/, 'the third reload')
        await device.tapText('Outdoor Run')
        await device.waitForText(/Workout \| .*run/i, 'the detail screen of the reloaded script')
        const kept = again.replace("label: 'Selected'", "label: 'Selected Kept'")
        if (kept === again) throw new Error("the starter's detail screen has no label: 'Selected'")
        fs.writeFileSync(project.appFile, kept)
        await device.waitForText(/Selected Kept/i, 'the detail screen after a reload on it', 30_000)
        const keptScreen = await device.screenText()
        if (!/Workout \|/.test(keptScreen) || !/\brun\b/.test(keptScreen))
          throw new Error(`not the detail screen of the run after the reload: ${keptScreen}`)
        if (device.pid(project.applicationId) !== pid)
          throw new Error('the process changed on the reload from the detail screen')
        device.key('KEYCODE_BACK')
        await titleShown(/Workouts Again/, 'the home screen below the kept one')
        // A relaunch after a reload: leaving the front saves the snapshot, and
        // a launch without the channel, from the installed bundle, opens on the
        // screen that was left.
        await device.tapText('Outdoor Run')
        await device.waitForText(/Selected Kept/i, 'the detail screen of the reloaded script')
        const reloadedPid = device.pid(project.applicationId)
        device.key('KEYCODE_HOME')
        await sleep(2000)
        await dev.stop()
        if (!dev.exited) throw new Error('wear dev did not stop')
        device.shell(`am kill ${project.applicationId}`)
        await context.waitFor(
          () => device.pid(project.applicationId) !== reloadedPid,
          'the process to end',
          { timeout: 10_000 },
        )
        launch(device, project.applicationId)
        const restored = await device.waitForText(
          /Workout \| .*run/i,
          'the detail screen restored at the launch after am kill',
          20_000,
        )
        const relaunchedPid = device.pid(project.applicationId)
        if (!relaunchedPid || relaunchedPid === reloadedPid)
          throw new Error('no new process after am kill')
        return [
          'channel file read and deleted (not in no_backup)',
          'reload: title changed, same process',
          `terminal: ${mapped[0].trim()}`,
          `reload on the detail screen: "${keptScreen.slice(0, 80)}", same process, home below`,
          'server stopped',
          `after a reload, home and am kill: a launch restored "${restored[0]}"`,
        ]
      } finally {
        fs.writeFileSync(project.appFile, original)
        await dev.stop()
      }
    },
  },
  {
    name: '22 recording: a session recorded on the emulator replays under Node without a difference',
    debugOnly: true,
    needs: ['1 starter app: wear run wearos'],
    run: async context => {
      const { device, runner } = context
      const project = projects.starter
      const dev = await startDevTarget(project, ['--record'])
      runner.cleanup(() => dev.stop())
      try {
        await dev.waitForOutput('wearos app started on the emulator', 'the launch line', 600_000)
        // The built-in script is not a recording: the server reloads the app to the
        // recording form, and the script starts again with the recorder in front.
        const started = await dev.waitForOutput(
          'recording [^\\n]* to \\.wear/recordings/(\\d{4}-\\S+)',
          'the recording to start',
          120_000,
        )
        const name = started[1]
        await device.waitForText(/Workouts/, 'the starter on screen', 30_000)
        await device.tapText('Outdoor Run')
        await device.waitForText(/Workout \| .*run/i, 'the detail screen', 20_000)
        device.key('KEYCODE_BACK')
        await device.waitForText(/Daily goal/, 'the home screen again', 20_000)
        // Leaving the front sends the recorder's waiting records.
        device.key('KEYCODE_HOME')
        await sleep(3000)
        await dev.stop()
        if (!dev.exited) throw new Error('wear dev did not stop')
        const folder = path.join(project.dir, '.wear/recordings', name)
        const records = fs
          .readFileSync(path.join(folder, 'records.jsonl'), 'utf8')
          .split('\n')
          .filter(line => line.startsWith('{"n":'))
        if (records.length < 5) throw new Error(`the recording has ${records.length} entries`)
        const header = JSON.parse(fs.readFileSync(path.join(folder, 'header.json'), 'utf8'))
        // The header names the engine; the script of QuickJS on Wear OS is not lowered and says so.
        const stage1 = context.engine === 'quickjs'
        if (
          header.platform !== 'wearos' ||
          header.engine !== context.engine ||
          (header.form === 'stage1') !== stage1
        )
          throw new Error(`unexpected header: ${JSON.stringify(header)}`)
        // A script that is not lowered has no stage-one file: app.js is that script.
        if (fs.existsSync(path.join(folder, 'app.stage1.js')) === stage1)
          throw new Error(`app.stage1.js ${stage1 ? 'is' : 'is not'} in the recording`)
        if (fs.readFileSync(path.join(folder, 'records.jsonl'), 'utf8').includes('{"gap"'))
          throw new Error('the recording has a gap')
        // The replay exits 0 only without a difference: the CLI throws otherwise.
        const report = wear(project.dir, ['replay', name], { timeout: 120_000 })
        const closing = /no difference in (\d+) entries\./.exec(report)
        if (!closing) throw new Error(`the replay did not report no difference:\n${report}`)
        // The recording written as a scenario file in the check project (a scenario resolves @wearjs/testing from its project), and the run of it.
        const scenarioFile = path.join(project.dir, `${name}.scenario.js`)
        const written = wear(project.dir, ['replay', name, `--to-scenario=${scenarioFile}`], {
          timeout: 120_000,
        })
        const wrote = /wrote [^\n]*: (\d+) actions?(, \d+ left out as a comment)?/.exec(written)
        if (!wrote) throw new Error(`the scenario was not written:\n${written}`)
        if (wrote[2]) throw new Error(`actions were left as a comment:\n${written}`)
        if (Number(wrote[1]) < 1) throw new Error(`the scenario has no action:\n${written}`)
        const tested = wear(project.dir, ['test', scenarioFile], { timeout: 300_000 })
        if (!/\b1 passed\b/.test(tested) || /\bfailed\b/.test(tested))
          throw new Error(`the scenario did not pass:\n${tested}`)
        return [
          `${name}: ${records.length} entries from the emulator`,
          `replay under Node: ${closing[0]}`,
          `as a scenario: ${wrote[1]} action${wrote[1] === '1' ? '' : 's'}, none left as a comment; wear test passes`,
        ]
      } finally {
        await dev.stop()
      }
    },
  },
  {
    name: '29 tools: plugin answers and the requests of fetch in a device session',
    debugOnly: true,
    needs: [PROBE],
    run: async context => {
      const { device, runner } = context
      const dev = await startDevTarget(projects.probe)
      runner.cleanup(() => dev.stop())
      let session
      try {
        await dev.waitForOutput('wearos app started on the emulator', 'the launch line', 600_000)
        session = await openDeviceSession(dev)
        const { events, send, setAnswer, responseOf, settledRequest } = session
        if (session.platform !== 'wearos') throw new Error(`session of ${session.platform}`)

        /** Tap a chip of the probe screen; returns its outcome and the position its events start at. */
        const tap = async (label, pattern, timeout) => {
          const from = events.length
          const outcome = (await tapAndRead(device, label, pattern, undefined, timeout))[0]
          return { outcome, from }
        }
        const open = async screenId => {
          await send({ type: 'navigate', screenId })
          await device.waitForText(new RegExp(`(^| \\| )${screenId}( \\| |$)`), screenId)
        }

        await send({ type: 'requestFailures' })
        const tables = await session.waitForEvent(
          event => event.type === 'failureTables',
          'the failure tables of the app',
        )
        if (tables.platform !== 'wearos') throw new Error(`tables of ${tables.platform}`)

        // A failure of the plugin's table answers the next call only.
        await open('storage')
        await setAnswer({
          plugin: 'Storage',
          method: 'get',
          answer: { kind: 'failure', failure: 'getNeedsKey' },
        })
        const answered = await tap('Read', /INVALID_ARGUMENT/)
        const failed = await responseOf('Storage', 'get', answered.from)
        if (failed.simulated !== true || failed.code !== 'INVALID_ARGUMENT')
          throw new Error(`the response of the answered call: ${JSON.stringify(failed)}`)
        const shellRead = await tap('Read', /k1 [^|]*/)
        const read = await responseOf('Storage', 'get', shellRead.from)
        if (read.simulated === true) throw new Error('the call after the answer was answered too')

        // The shell's own refusal answers every call until it is cleared, and
        // a denied request resolves without reaching the shell.
        await open('health')
        await setAnswer({
          plugin: 'Health',
          method: 'checkPermissions',
          answer: { kind: 'shellFailure', failure: 'disabled' },
          repeat: true,
        })
        for (const call of ['first', 'second']) {
          const { from } = await tap('Perms', /DISABLED/)
          const { code } = await responseOf('Health', 'checkPermissions', from)
          if (code !== 'DISABLED') throw new Error(`the ${call} call with the answer: ${code}`)
        }
        const cleared = await session.sendAnswers({ type: 'clearPluginAnswers' })
        if (cleared.answers.length !== 0) throw new Error('an answer is left after the clear')
        const perms = await tap('Perms', /hr \w+ steps \w+/)
        await setAnswer({
          plugin: 'Health',
          method: 'requestPermissions',
          answer: { kind: 'permissionsDenied' },
        })
        const asked = await tap('Ask', /asked denied/)
        const denied = await responseOf('Health', 'requestPermissions', asked.from)
        if (denied.simulated !== true) throw new Error('the request reached the shell')

        // A failure the Wear OS shell never raises is refused with the reason.
        const refused = await session.sendAnswers({
          type: 'setPluginAnswer',
          plugin: 'Health',
          method: 'requestPermissions',
          answer: { kind: 'failure', failure: 'requestPermissionsFailed', params: { reason: 'x' } },
        })
        if (!refused.refused || refused.answers.length !== 0)
          throw new Error(`a watchOS failure was taken: ${JSON.stringify(refused)}`)

        // The requests of fetch: a call and its status, and a refusal of the policy.
        await open('fetch')
        const sent = await tap('Allowed', /allowed 204/, 40_000)
        const allowed = await settledRequest(
          'https://connectivitycheck.gstatic.com/generate_204',
          sent.from,
        )
        if (allowed.status !== 204) throw new Error(`the allowed call: ${JSON.stringify(allowed)}`)
        const stopped = await tap('Blocked', /ERR [^|]*example\.net/)
        const blocked = await settledRequest('https://example.net/', stopped.from)
        if (blocked.refused !== 'host example.net is not in network.allow')
          throw new Error(`the refused call: ${JSON.stringify(blocked)}`)
        return [
          `failure tables of ${tables.tables.length} plugins`,
          `Storage.get: INVALID_ARGUMENT once, then the shell ("${shellRead.outcome.trim()}")`,
          `Health.checkPermissions: DISABLED until cleared, then "${perms.outcome}"`,
          'Health.requestPermissions: resolved denied, not sent to the shell',
          `refused: ${refused.refused}`,
          `requests: ${allowed.status} in ${allowed.durationMs} ms; ${blocked.refused}`,
        ]
      } finally {
        session?.close()
        await dev.stop()
      }
    },
  },
  {
    name: '25 always-on: the screen dims in ambient mode with the hints applied, and wakes',
    run: context =>
      dimmedScreen(context, {
        name: 'dim',
        applicationId: 'com.example.weardim',
        alwaysOn: true,
        shots: 'always-on',
      }),
  },
  {
    name: '35 dimmed without always-on: ambient mode observed from Wear OS 6 for an app that targets 36',
    run: context =>
      dimmedScreen(context, {
        name: 'dim-off',
        applicationId: 'com.example.weardimoff',
        alwaysOn: false,
        shots: 'dimmed',
      }),
  },
  {
    name: '36 target 35 heart rate: BODY_SENSORS through the dialog, then a reading',
    run: async context => {
      const { device, createProject, wear, runner } = context
      const applicationId = 'com.example.wearpulse35'
      device.adb(['uninstall', applicationId], { allowFail: true })
      const project = createProject('pulse35', {
        appName: 'Pulse Watch',
        appId: applicationId,
        source: path.join(repoRoot, 'e2e/emulator/heart-rate-app/app.js'),
      })
      const configFile = path.join(project.dir, 'wear.config.json')
      const config = JSON.parse(fs.readFileSync(configFile, 'utf8'))
      config.capabilities = { ...config.capabilities, health: true }
      config.wearos = { ...config.wearos, targetSdkVersion: 35 }
      fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n')
      if (!project.reused) wear(project.dir, ['add', 'wearos'])
      // Below target 36 the manifest declares BODY_SENSORS for every API level
      // and no READ_HEART_RATE (packages/plugins/health/wear-plugin.json).
      const manifest = fs.readFileSync(
        path.join(project.shellDir, 'app/src/main/AndroidManifest.xml'),
        'utf8',
      )
      const bodySensors = /<uses-permission[^>]*android\.permission\.BODY_SENSORS"[^>]*>/.exec(
        manifest,
      )
      if (!bodySensors || /maxSdkVersion/.test(bodySensors[0]))
        throw new Error(`BODY_SENSORS in the manifest: ${bodySensors?.[0] ?? 'missing'}`)
      if (manifest.includes(READ_HEART_RATE))
        throw new Error('the manifest of a target-35 app declares READ_HEART_RATE')
      const restoreProviders = syntheticProviders(device)
      runner.cleanup(restoreProviders)
      context.launch(project)
      try {
        const open = async () => {
          device.shell(`am start -n ${applicationId}/${ACTIVITY}`)
          await device.waitForText(/Perms/, 'the heart-rate app on screen', 40_000)
        }
        await open()
        const target = targetSdkOf(device, applicationId)
        if (target !== 35) throw new Error(`targetSdk ${target}, not 35`)
        // A target-35 app asks for BODY_SENSORS on every API level
        // (HealthPermissionSet.heartRate). On Wear OS 6 or higher the system
        // requests READ_HEART_RATE on the app's behalf, as a compatibility for
        // apps that target API 35 or lower
        // (developer.android.com/training/wearables/versions/6/changes, "More
        // granular health permissions"), so both are read.
        const sdk = device.apiLevel()
        const permissions = [BODY_SENSORS, ...(sdk >= 36 ? [READ_HEART_RATE] : [])]
        const rounds = []
        for (const [choice, expected] of [
          ['deny', 'denied'],
          ['allow', 'granted'],
        ]) {
          const round = await promptRound(context, {
            choice,
            open,
            applicationId,
            permissions,
            name: `pulse35-${choice}`,
          })
          rounds.push(round)
          if (round.asked !== expected || round.after !== expected)
            throw new Error(`${describeRound(round)}; expected ${expected}`)
          for (const permission of permissions) {
            if (round.states[permission]?.granted !== (expected === 'granted'))
              throw new Error(`dumpsys package after ${choice}: ${describeRound(round)}`)
          }
        }
        // The heart rate itself, from Health Services' synthetic providers.
        const rate = await tapAndRead(
          device,
          'Rate',
          /rate (\d+(?:\.\d+)?) (\w+)|rate none|[A-Z_]{4,}/,
          'the heart-rate reading',
          45_000,
        )
        if (!(Number(rate[1]) > 0)) throw new Error(`readHeartRate: ${rate[0]}`)
        return [
          `API ${sdk}, targetSdk ${target}, manifest: BODY_SENSORS without maxSdkVersion`,
          ...rounds.map(describeRound),
          `readHeartRate: ${rate[0]}`,
        ]
      } finally {
        device.adb(['uninstall', applicationId], { allowFail: true })
      }
    },
  },
]
