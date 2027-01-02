// Steps that exercise the plugins through the probe app.
import { sleep } from '../lib/env.mjs'
import { describeRound, promptRound, shortName } from './lib/permissions.mjs'
import {
  ACTIVITY,
  endInBackground,
  HEALTH_SERVICES,
  launch,
  openProbe,
  probeHome,
  projects,
  readNumber,
  runAs,
  tapAndRead,
} from './lib/probe.mjs'

const PROBE = 'probe app: wear add wearos, wear run wearos'
const needs = [PROBE]

const app = () => projects.probe.applicationId

/** Wear OS 7 is Android 17, API level 37: the session is a Live Update from here on. */
const LIVE_UPDATE_SDK = 37
/**
 * The probe's session notification in `dumpsys notification --noredact`: the
 * text from the probe's `NotificationRecord(` to the next one, when it names
 * the channel `wearjs_session`; undefined while there is none.
 */
const sessionNotificationRecord = dump =>
  dump
    .split(/(?=NotificationRecord\()/)
    .find(text => text.includes(`pkg=${app()}`) && /channel=wearjs_session\b/.test(text))

/**
 * Whether the probe's session notification carries
 * Notification.FLAG_PROMOTED_ONGOING, which the system sets on a promoted
 * ongoing notification: undefined while there is no record of it, otherwise
 * `{ promoted, flags }` with the flags as the dump prints them. On API 37 the
 * dump prints the notification's flags as names
 * (`flags=ONGOING_EVENT|…|PROMOTED_ONGOING`); the record's other `flags=`
 * values are hexadecimal ones of other fields, such as the audio attributes'
 * `flags=0x800(FLAG_MUTE_HAPTIC)`, and are not read.
 */
const sessionNotificationPromotion = dump => {
  const record = sessionNotificationRecord(dump)
  if (record === undefined) return undefined
  const printed = [
    ...new Set([...record.matchAll(/\bflags=([A-Z_]+(?:\|[A-Z_]+)*)(?![\w(])/g)].map(m => m[1])),
  ]
  const promoted = printed.some(value => value.split('|').includes('PROMOTED_ONGOING'))
  return { promoted, flags: printed.join(' ') }
}

/**
 * The heart rate permission of the probe app on this device: the probe
 * targets API 36, so it holds READ_HEART_RATE on API 36 or higher and
 * BODY_SENSORS (declared up to API 35) on an earlier image.
 */
const heartRatePermission = device =>
  Number(device.shell('getprop ro.build.version.sdk').trim()) >= 36
    ? 'android.permission.health.READ_HEART_RATE'
    : 'android.permission.BODY_SENSORS'

/** Grants the notification permission, which exists from API 33; an earlier system shows notifications without it. */
const grantNotifications = (device, options) => {
  if (device.apiLevel() >= 33)
    device.shell(`pm grant ${app()} android.permission.POST_NOTIFICATIONS`, options)
}

/** Ends the probe's process; its notifications stay posted. */
const endProbe = async context => {
  const { device } = context
  // On Wear OS 3 run-as sees no process of the app, so the system ends it.
  if (device.apiLevel() < 33) return endInBackground(context, app())
  runAs(device, app(), `kill -9 ${device.pid(app())}`)
  await context.waitFor(() => device.pid(app()) === '', 'the probe process ended', {
    timeout: 10_000,
    interval: 500,
  })
}

// The first workout asks for the notification permission; granted, nothing covers the probe.
const grantHealth = device => {
  grantNotifications(device, { allowFail: true })
  for (const permission of [
    heartRatePermission(device),
    'android.permission.ACTIVITY_RECOGNITION',
  ]) {
    device.shell(`pm grant ${app()} ${permission}`)
  }
}

export const PLUGIN_STEPS = [
  {
    name: '7 fetch under network.allow',
    needs,
    run: async context => {
      const { device } = context
      await openProbe(context, 'fetch')
      // A refusal's message takes several lines, more with a larger font
      // scale, and pushes the next chip below the edge.
      const allowed = await tapAndRead(
        device,
        'Allowed',
        /allowed \d+|[A-Z_]{4,}/,
        'the allowed request',
        40_000,
      )
      if (allowed[0] !== 'allowed 204') throw new Error(`allowed host: ${allowed[0]}`)
      const blocked = await tapAndRead(
        device,
        'Blocked',
        /blocked sent|ERR [^|]*/,
        'the refused request',
      )
      if (!/blocked by network policy: host example\.net is not in network\.allow/.test(blocked[0]))
        throw new Error(`a host outside network.allow: ${blocked[0]}`)
      // Not the refusal of the host above, which shows until the redirect's outcome replaces it.
      const redirect = await tapAndRead(
        device,
        'Redirect',
        /redirect \d+|ERR (?![^|]*example\.net)[^|]*/,
        'the redirect',
        40_000,
      )
      if (!/blocked by network policy: host www\.google\.com is not/.test(redirect[0]))
        throw new Error(`a redirect off network.allow: ${redirect[0]}`)
      return [
        allowed[0],
        `host off the list: ${blocked[0]}`,
        `redirect to a host off the list: ${redirect[0]}`,
      ]
    },
  },
  {
    name: '8 buttons: stem1 reaches a listener, else the primary action, which the one-handed gesture runs from API 37',
    needs,
    run: async context => {
      const { device } = context
      const sdk = Number(device.shell('getprop ro.build.version.sdk').trim())
      // From API 37 the primary-action button shows the gesture's hint. The
      // system decides how often (it keeps a hint history per app), so the
      // history is cleared first; the command exists on an emulator
      // (developer.android.com/training/wearables/compose/one-handed-gestures).
      if (sdk >= 37) device.shell(`cmd IWearGestureService hint clear ${app()}`)
      const since = device.now()
      await openProbe(context, 'buttons')
      const listed = await tapAndRead(device, 'Listen', /listening \d+|[A-Z_]{4,}/)
      device.key('KEYCODE_STEM_1')
      await device.waitForText(/presses 1 primary 0/, 'a press counted by the listener')
      await tapAndRead(device, 'Unlisten', /not listening/)
      device.key('KEYCODE_STEM_1')
      await device.waitForText(/presses 1 primary 1/, 'the primary action run by stem1')
      const shown = [listed[0], 'stem1 with a listener: presses 1 primary 0', 'without: primary 1']
      // Wear OS 7 (API 37) has the one-handed gesture. The system's gesture
      // service injects it as the double pinch, for the app in front that
      // subscribed to the primary action; it fails when no app did.
      if (sdk < 37) {
        return [...shown, 'no one-handed gesture below API 37']
      }
      // The button takes the gesture while its middle is on the screen; the
      // list takes it, and scrolls, otherwise.
      const middle = async () => {
        const button = (await device.nodes()).find(n => n.text === 'Primary')
        return button ? (button.bounds[1] + button.bounds[3]) / 2 : undefined
      }
      const onScreen = y => y !== undefined && y > 0 && y < device.height()
      // Once the button is there, the system may show the gesture's hint
      // (the gesture service logs each one), which takes the place of the
      // button's label while it plays.
      const hinted = () =>
        new RegExp(
          `notifyHintShown: action=PrimaryAction [^\\n]*package=${app().replace(/\./g, '\\.')}`,
        ).test(device.logcat(since, 'WearGestureService:D *:S'))
      for (let swipe = 0; swipe < 4; swipe++) {
        if (onScreen(await middle()) || hinted()) break
        device.swipeUp()
        await sleep(800)
      }
      await context.waitFor(
        hinted,
        'the gesture hint of the primary action (notifyHintShown in logcat)',
        {
          timeout: 30_000,
          interval: 1000,
        },
      )
      await device.waitForText(
        /(^| \| )Primary( \| |$)/,
        'the label of Primary back after the hint',
      )
      const y = await middle()
      if (!onScreen(y)) throw new Error(`the middle of Primary is not on the screen: ${y}`)
      // The shell registers the button for the gesture after it is laid out there.
      await sleep(1000)
      device.shell('cmd IWearGestureService gesture DoublePinch')
      await device.waitForText(/presses 1 primary 2/, 'the primary action run by the gesture')
      return [...shown, 'gesture hint shown', 'one-handed gesture: primary 2']
    },
  },
  {
    name: '9 location: fixes from geo fix, then PERMISSION_DENIED after revoke',
    needs,
    run: async context => {
      const { device } = context
      device.shell(`pm grant ${app()} android.permission.ACCESS_FINE_LOCATION`)
      device.shell(`pm grant ${app()} android.permission.ACCESS_COARSE_LOCATION`)
      device.shell('cmd location set-location-enabled true', { allowFail: true })
      await openProbe(context, 'location')
      const started = await tapAndRead(
        device,
        'Start',
        /granted updating|[a-z]+ updating|[A-Z_]{4,}/,
      )
      if (started[0] !== 'granted updating') throw new Error(`start: ${started[0]}`)
      for (let i = 0; i < 8; i++) {
        device.emu(
          `geo fix ${(-122.084 + i * 0.0003).toFixed(5)} ${(37.422 + i * 0.0003).toFixed(5)}`,
        )
        await sleep(1200)
        if ((await readNumber(device, /fixes (\d+)/)) >= 2) break
      }
      const fixes = await readNumber(device, /fixes (\d+)/)
      if (fixes < 2) throw new Error(`fixes ${fixes} after eight geo fixes`)
      const accuracy = await device.waitForText(/fix accuracy \d+/, 'the accuracy')
      await tapAndRead(device, 'Stop', /stopped/)
      // Revoking a runtime permission ends the app's process.
      device.shell(`pm revoke ${app()} android.permission.ACCESS_FINE_LOCATION`)
      device.shell(`pm revoke ${app()} android.permission.ACCESS_COARSE_LOCATION`)
      await sleep(1000)
      await openProbe(context, 'location')
      const denied = await tapAndRead(
        device,
        'Start',
        /PERMISSION_DENIED|[a-z]+ updating|[A-Z_]{4,}/,
      )
      if (denied[0] !== 'PERMISSION_DENIED') throw new Error(`after revoke: ${denied[0]}`)
      return [started[0], `fixes ${fixes}`, accuracy[0], `after revoke: ${denied[0]}`]
    },
  },
  {
    name: '10 health: synthetic workout samples',
    needs,
    run: async context => {
      const { device, runner } = context
      grantHealth(device)
      const broadcast = action =>
        device.shell(`am broadcast -a "${action}" ${HEALTH_SERVICES}`, { allowFail: true })
      broadcast('whs.USE_SYNTHETIC_PROVIDERS')
      runner.cleanup(() => {
        broadcast('whs.synthetic.user.STOP_EXERCISE')
        broadcast('whs.USE_SENSOR_PROVIDERS')
      })
      broadcast('whs.synthetic.user.START_WALKING')
      await openProbe(context, 'health')
      const perms = await tapAndRead(device, 'Perms', /hr \w+ steps \w+|[A-Z_]{4,}/)
      const started = await tapAndRead(
        device,
        'Start',
        /workout|[A-Z_]{4,}/,
        'the workout start',
        30_000,
      )
      if (started[0] !== 'workout') throw new Error(`startWorkout: ${started[0]}`)
      broadcast('whs.synthetic.user.START_RUNNING')
      const samples = await device.waitForText(
        /hr [1-9]\d* steps [1-9]\d* kcal \d+/,
        'heart rate and step samples',
        60_000,
      )
      const ended = await tapAndRead(device, 'End', /ended|[A-Z_]{4,}/, 'the workout end', 30_000)
      if (ended[0] !== 'ended') throw new Error(`endWorkout: ${ended[0]}`)
      broadcast('whs.synthetic.user.STOP_EXERCISE')
      return [
        `checkPermissions: ${perms[0]}`,
        `samples: ${samples[0]}`,
        'endWorkout({ save: false }) resolved',
      ]
    },
  },
  {
    name: '21 health: pause, resume and the current workout',
    needs,
    run: async context => {
      const { device, runner } = context
      grantHealth(device)
      const broadcast = action =>
        device.shell(`am broadcast -a "${action}" ${HEALTH_SERVICES}`, { allowFail: true })
      broadcast('whs.USE_SYNTHETIC_PROVIDERS')
      runner.cleanup(() => {
        broadcast('whs.synthetic.user.STOP_EXERCISE')
        broadcast('whs.USE_SENSOR_PROVIDERS')
      })
      broadcast('whs.synthetic.user.START_WALKING')
      await openProbe(context, 'workout')
      // Each chip shows "done <chip>" or the code it failed with; the
      // sequence line holds the events and the answers in their order. Both
      // lines are above the chips, and the list scrolls to reach a chip, so
      // it is scrolled back to its top before they are read.
      const chip = async (label, word) => {
        await device.tapText(label)
        for (let i = 0; i < 3; i++) {
          device.swipeDown()
          await sleep(300)
        }
        const line = await device.waitForText(
          new RegExp(`done ${word}|[A-Z_]{4,}`),
          `the outcome of ${label}`,
          30_000,
        )
        if (line[0] !== `done ${word}`) throw new Error(`${label}: ${line[0]}`)
      }
      await chip('Begin', 'begin')
      await chip('Pause', 'pause')
      await chip('Resume', 'resume')
      await chip('Finish', 'finish')
      broadcast('whs.synthetic.user.STOP_EXERCISE')
      const [, sequence] = await device.waitForText(/seq (\S+)/, 'the workout sequence')
      // The paused event (USER_PAUSED in an update) comes before the pause
      // resolves, a second pause resolves at once without an event, and the
      // running event (ACTIVE) before the resume resolves.
      const expected = [
        'get:off',
        'run',
        'ok:start',
        'paused',
        'ok:pause',
        'ok:pause2',
        'get:paused',
        'run',
        'ok:resume',
        'get:run',
        'off',
        'ok:end',
        'get:off',
      ].join(',')
      if (sequence !== expected) throw new Error(`sequence ${sequence}, expected ${expected}`)
      return [`seq ${sequence}`]
    },
  },
  {
    name: '30 health: a heart-rate reading and the daily totals',
    needs,
    run: async context => {
      const { device, runner } = context
      grantHealth(device)
      const broadcast = action =>
        device.shell(`am broadcast -a "${action}" ${HEALTH_SERVICES}`, { allowFail: true })
      broadcast('whs.USE_SYNTHETIC_PROVIDERS')
      runner.cleanup(() => {
        broadcast('whs.synthetic.user.STOP_EXERCISE')
        broadcast('whs.USE_SENSOR_PROVIDERS')
      })
      broadcast('whs.synthetic.user.START_WALKING')
      await openProbe(context, 'readings')
      // The shell waits up to 30 s for the sensor.
      const rate = await tapAndRead(
        device,
        'Rate',
        /rate (none|(\d+) (\w+) age (-?\d+) (\w+))|[A-Z_]{4,}/,
        'the heart-rate reading',
        45_000,
      )
      if (!(Number(rate[2]) > 0) || rate[3] !== 'measured' || rate[5] !== 'shared')
        throw new Error(`readHeartRate: ${rate[0]}`)
      if (Math.abs(Number(rate[4])) > 40) throw new Error(`an old reading: ${rate[0]}`)

      // The first call may come back without values; the events bring them.
      const DAY = /day steps (\S+) distance (\S+) energy (\S+) from (\w+)/
      const first = await tapAndRead(device, 'Totals', DAY, 'the first totals')
      const asked = Date.now()
      // Health Services of the Wear OS 3 image leaves the synthetic steps out of
      // the day's totals and delivers 0.
      const counts = device.apiLevel() >= 33
      const event = await device.waitForText(
        counts
          ? /events [1-9]\d* steps [1-9]\d* distance [\d.]+ energy [\d.]+ from midnight/
          : /events [1-9]\d* steps \d+ distance [\d.]+ energy [\d.]+ from midnight/,
        'a dailyTotals event with each total',
        180_000,
      )
      const waited = Math.round((Date.now() - asked) / 1000)
      const second = await tapAndRead(device, 'Totals', DAY, 'the totals after an event')

      // The shell keeps the totals of the day: a new process answers with them at once.
      device.shell(`am force-stop ${app()}`)
      launch(device, app())
      await openProbe(context, 'readings')
      const kept = await tapAndRead(device, 'Totals', DAY, 'the totals after a restart')
      for (const [when, totals] of [
        ['after an event', second],
        ['after a restart', kept],
      ]) {
        if (!(Number(totals[1]) >= (counts ? 1 : 0)) || totals[4] !== 'midnight')
          throw new Error(`the totals ${when}: ${totals[0]}`)
      }
      if (Number(kept[1]) < Number(second[1]))
        throw new Error(`fewer steps after a restart: ${kept[0]}, before it ${second[0]}`)
      broadcast('whs.synthetic.user.STOP_EXERCISE')
      return [
        `readHeartRate: ${rate[0]}`,
        `getDailyTotals at first: ${first[0]}`,
        `dailyTotals after ${waited} s: ${event[0]}`,
        `after a restart: ${kept[0]}`,
      ]
    },
  },
  {
    name: '34 heart-rate prompt: the system dialog refused, then allowed',
    needs,
    run: async context => {
      const { device } = context
      // READ_HEART_RATE from API 36, BODY_SENSORS on an earlier image: the
      // permission the plugin asks for on this watch (HealthPermissionSet.heartRate).
      const permission = heartRatePermission(device)
      const rounds = []
      try {
        for (const [choice, expected] of [
          ['deny', 'denied'],
          ['allow', 'granted'],
        ]) {
          const round = await promptRound(context, {
            choice,
            // Revoking a granted permission ends the probe's process.
            open: () => openProbe(context, 'health'),
            applicationId: app(),
            permissions: [permission],
            name: `heart-rate-${choice}`,
          })
          rounds.push(round)
          // requestPermissions resolves what the dialog's answer left held;
          // checkPermissions reads denied for a permission the plugin asked for.
          if (round.asked !== expected || round.after !== expected)
            throw new Error(`${describeRound(round)}; expected ${expected}`)
          if (round.states[permission]?.granted !== (expected === 'granted'))
            throw new Error(`dumpsys package after ${choice}: ${describeRound(round)}`)
        }
      } finally {
        // The later steps read heart rate with the permission granted.
        device.shell(`pm clear-permission-flags ${app()} ${permission} user-set user-fixed`, {
          allowFail: true,
        })
        grantHealth(device)
      }
      return [`API ${device.apiLevel()}, ${shortName(permission)}`, ...rounds.map(describeRound)]
    },
  },
  {
    name: '11 motion: accelerometer batches from the emulator sensor',
    needs,
    run: async context => {
      const { device } = context
      device.shell(`pm grant ${app()} android.permission.ACTIVITY_RECOGNITION`, { allowFail: true })
      await openProbe(context, 'motion')
      const started = await tapAndRead(device, 'Start', /acc \w+ steps \w+|[A-Z_]{4,}/)
      if (!/acc true/.test(started[0])) throw new Error(`start: ${started[0]}`)
      // Wear OS 3 goes into ambient mode when the acceleration changes; its
      // sensor delivers without a change.
      if (device.apiLevel() >= 33) {
        for (let i = 0; i < 4; i++) {
          device.emu(`sensor set acceleration ${(i % 2) * 0.5}:${i * 0.3}:9.8`)
          await sleep(500)
        }
      }
      const batches = await context.waitFor(
        async () => {
          const n = await readNumber(device, /batches (\d+)/)
          return n >= 3 ? n : 0
        },
        'three accelerometer batches',
        { timeout: 20_000, interval: 1000 },
      )
      // On Wear OS 7 the changed acceleration can be read as a lowered wrist
      // (the ungaze gesture in logcat), which puts the screen into ambient
      // mode, where a tap only wakes it; the screen is woken before Stop.
      device.wake()
      await sleep(500)
      await tapAndRead(device, 'Stop', /stopped/)
      const stopped = await readNumber(device, /batches (\d+)/)
      await sleep(2500)
      const later = await readNumber(device, /batches (\d+)/)
      if (later > stopped + 1)
        throw new Error(`batches kept arriving after stop: ${stopped} -> ${later}`)
      return [started[0], `batches ${batches}`, `after stopUpdates: ${stopped} -> ${later}`]
    },
  },
  {
    name: '12 notifications: schedule, action event, forged intents ignored',
    needs,
    run: async context => {
      const { device } = context
      grantNotifications(device)
      await openProbe(context, 'notify')
      const permission = await device.waitForText(/permission \w+|[A-Z_]{4,}/, 'the permission')
      if (permission[0] !== 'permission granted') throw new Error(permission[0])
      const scheduled = await tapAndRead(device, 'Schedule', /scheduled 1|[A-Z_]{4,}/)
      const posted = await context.waitFor(
        () =>
          /pkg=com\.example\.wearprobe[^\n]*tag=probe[^\n]*/.exec(
            device.shell('dumpsys notification --noredact'),
          ),
        'the notification in dumpsys notification',
        { timeout: 20_000, interval: 1000 },
      )
      // Forged choices: the exported activity started with the extras and no secret, or a wrong one.
      const since = device.now()
      const extras =
        '--es wearjs.notification.id probe --es wearjs.notification.action ack --es wearjs.notification.data {}'
      // Single top, as the shell's own notifications start it, so a running activity receives it.
      device.shell(`am start --activity-single-top -n ${app()}/${ACTIVITY} ${extras}`)
      await sleep(1000)
      device.shell(
        `am start --activity-single-top -n ${app()}/${ACTIVITY} ${extras} --es wearjs.notification.secret 0000`,
      )
      const ignored = await context.waitFor(
        () => {
          const lines = device
            .logcat(since, 'wear:W *:S')
            .match(/ignored a notification choice[^\n]*/g)
          return lines && lines.length >= 2 ? lines : undefined
        },
        'two ignored choices in logcat',
        { timeout: 10_000, interval: 500 },
      )
      await device.waitForText(/actions 0/, 'no action event from the forged intents')
      // The real choice: open the notification from the stream and choose its action.
      await tapNotificationAction(device, context)
      const action = await device.waitForText(/action ack 7/, 'the action event', 20_000)
      await device.waitForText(/actions 1/, 'one action event')
      return [
        scheduled[0],
        `dumpsys: ${posted[0].slice(0, 80)}`,
        `forged: ${ignored.length} ignored, actions 0`,
        action[0],
      ]
    },
  },
  {
    // A tap on the card of a notification with buttons expands it in the
    // notification stream instead of starting its content intent, so the
    // taps are on the buttons: Later opens the notification's own screen
    // (the button has none), Go opens its own.
    name: '27 notifications with open: a real tap in the stream opens the screen on a cold start and while running',
    needs: [...needs, '12 notifications: schedule, action event, forged intents ignored'],
    // From API 33 the process is ended with run-as, which a debug build allows.
    debugOnly: true,
    run: async context => {
      const { device } = context
      const id = app()
      const post = async () => {
        await openProbe(context, 'notify')
        await tapAndRead(device, 'Schedule open', /scheduled 1|[A-Z_]{4,}/)
      }
      const heard = text => Number(/heard (\d+)/.exec(text)?.[1] ?? NaN)
      // Cold: the process ends while the notification stays posted (a
      // force-stop would remove it), then a tap on it starts the app.
      await post()
      device.key('KEYCODE_HOME')
      await sleep(1000)
      const before = device.pid(id)
      await endProbe(context)
      const coldHow = await chooseInStream(device, context, {
        home: false,
        card: 'Probe open',
        button: 'Later',
        shown: /opened tapped launch notification heard [1-9]/,
      })
      const cold = await device.waitForText(
        /opened tapped launch notification heard [1-9]\d*/,
        'the screen the notification opened, with the action heard',
        20_000,
      )
      const coldPid = device.pid(id)
      if (coldPid === '' || coldPid === before)
        throw new Error('the tap did not start a new process')
      // The stack is home and the target: Back leads home.
      device.key('KEYCODE_BACK')
      await device.waitForText(/probe \w+/, 'home below the opened screen')
      // Running: the same notification again, chosen while the process lives.
      await post()
      const runningHow = await chooseInStream(device, context, {
        card: 'Probe open',
        button: 'Later',
        shown: /opened tapped running notification/,
      })
      const running = await device.waitForText(
        /opened tapped running notification heard \d+/,
        'the screen opened while the app ran',
        20_000,
      )
      if (device.pid(id) !== coldPid) throw new Error('the process changed while the app ran')
      if (!(heard(running[0]) > heard(cold[0])))
        throw new Error(`no new action event: ${running[0]}`)
      // While the app runs the screen opens above the one it showed.
      device.key('KEYCODE_BACK')
      await device.waitForText(/(^| \| )notify( \| |$)/, 'the notify screen below the opened one')
      // A button with its own open.
      await post()
      await chooseInStream(device, context, {
        card: 'Probe open',
        button: 'Go',
        shown: /opened button running notification/,
      })
      const button = await device.waitForText(
        /opened button running notification heard \d+/,
        'the screen of the button',
        20_000,
      )
      if (!(heard(button[0]) > heard(running[0])))
        throw new Error(`no new action event: ${button[0]}`)
      device.key('KEYCODE_BACK')
      await device.waitForText(/(^| \| )notify( \| |$)/, 'the notify screen below the opened one')
      return [
        `cold (${coldHow}): ${cold[0].replace(/ up .*$/, '')}, new process, Back leads home`,
        `running (${runningHow}): ${running[0].replace(/ up .*$/, '')}, same process, Back leads to the screen it showed`,
        `button: ${button[0].replace(/ up .*$/, '')}`,
      ]
    },
  },
  {
    // Opening the app arms what is pending again, so everything a firing and
    // a change of the time zone do is read from the store and the alarms
    // while the process is ended.
    name: '32 repeating notifications: shown with the app ended, armed for the next day, moved with the time zone',
    needs,
    debugOnly: true,
    run: async context => {
      const { device } = context
      const id = app()
      const stored = () =>
        Object.fromEntries(
          JSON.parse(runAs(device, id, 'cat files/wearjs/notifications.json')).notifications.map(
            entry => [entry.id, entry],
          ),
        )
      /** The moments the receiver's alarms are set for, earliest first (`when` in the dump of Wear OS 3, `origWhen` later). */
      const alarms = () =>
        [
          ...device
            .shell('dumpsys alarm')
            .matchAll(
              /(?:origWhen|when) (\d+)(?: whenElapsed \S+)? com\.example\.wearprobe\}\s+tag=\S*WearNotificationReceiver/g,
            ),
        ]
          .map(match => Number(match[1]))
          .sort((a, b) => a - b)
      const moments = entries =>
        Object.values(entries)
          .map(entry => entry.at)
          .sort((a, b) => a - b)
      const expectArmed = (entries, when) => {
        const [found, wanted] = [alarms().join(), moments(entries).join()]
        if (found !== wanted) throw new Error(`alarms ${when}: ${found}, stored ${wanted}`)
      }
      const timeIn = (at, timeZone) =>
        new Intl.DateTimeFormat('en-GB', {
          timeZone,
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(at))
      const zone = device.shell('getprop persist.sys.timezone').trim() || 'GMT'
      const setZone = name => device.shell(`cmd alarm set-timezone ${name}`)
      const end = async () => {
        device.key('KEYCODE_HOME')
        await sleep(1000)
        await endProbe(context)
      }
      grantNotifications(device)
      try {
        await openProbe(context, 'notify')
        const set = await tapAndRead(device, 'Repeat', /repeats at \d+:\d+|[A-Z_]{4,}/)
        const first = stored()
        expectArmed(first, 'after schedule')
        await end()
        const shown = await context.waitFor(
          () =>
            /pkg=com\.example\.wearprobe[^\n]*tag=daily[^\n]*/.exec(
              device.shell('dumpsys notification --noredact'),
            ),
          'the repeat in dumpsys notification',
          { timeout: 180_000, interval: 3000 },
        )
        await sleep(1000)
        const next = stored()
        if (next.daily.at !== first.daily.at + 24 * 3_600_000)
          throw new Error(`the next time is ${next.daily.at}, the first was ${first.daily.at}`)
        if (next.days.at !== first.days.at) throw new Error('the other repeat moved')
        expectArmed(next, 'after the firing')

        // Another zone: the same time of the day is another moment.
        const away = zone === 'Asia/Tokyo' ? 'America/New_York' : 'Asia/Tokyo'
        await end().catch(() => undefined)
        setZone(away)
        const moved = await context.waitFor(
          () => {
            const entries = stored()
            return entries.days.at !== next.days.at ? entries : undefined
          },
          'the repeats moved to the time zone',
          { timeout: 30_000, interval: 1000 },
        )
        await sleep(1000)
        expectArmed(moved, 'in the other zone')
        const noon = timeIn(moved.days.at, away)
        if (!/^(Mon|Wed|Fri),? 12:00$/.test(noon)) throw new Error(`in ${away}: ${noon}`)
        if (timeIn(moved.daily.at, away).slice(-5) !== timeIn(next.daily.at, zone).slice(-5))
          throw new Error(`the daily one is at ${timeIn(moved.daily.at, away)} in ${away}`)
        setZone(zone)

        // A forced stop clears the alarms; the next start sets them.
        device.shell(`am force-stop ${id}`)
        await sleep(1000)
        const stopped = alarms().length
        if (stopped !== 0) throw new Error(`${stopped} alarms after a forced stop`)
        // The app opens on the screen it was left at.
        launch(device, id)
        await device.waitForText(/(^| \| )notify( \| |$)/, 'the notify screen restored')
        const back = stored()
        expectArmed(back, 'after the next start')
        if (back.days.at !== next.days.at) throw new Error('not back at the time of the first zone')
        const pending = await tapAndRead(device, 'Pending', /daily \d \S+|nothing pending/)
        await tapAndRead(device, 'Cancel repeats', /cancelled/)
        if (alarms().length !== 0) throw new Error('alarms left after cancel')
        return [
          set[0],
          `shown with the process ended: ${/tag=\S+/.exec(shown[0])[0]}`,
          'the next one a day later, armed before the app ran again',
          `in ${away}: ${noon}`,
          `after a forced stop and a start: ${moments(back).length} alarms; ${pending[0]}`,
        ]
      } finally {
        setZone(zone)
      }
    },
  },
  {
    // The tiles are added and shown with the broadcasts Wear OS has for a
    // developer. The system draws them, without the app: their texts are on the screen.
    name: '38 widgets: a tile shows what the app published, opens its screen on a cold start, and ends a countdown',
    needs,
    // From API 33 the process is ended with run-as, which a debug build allows.
    debugOnly: true,
    run: async context => {
      const { device } = context
      const surface = (operation, extras) =>
        device.shell(
          `am broadcast -a com.google.android.wearable.app.DEBUG_SURFACE --es operation ${operation} ${extras}`,
        )
      const component = widget => `--ecn component ${app()}/wearjs.shell.widgets.${widget}Tile`
      const addTile = widget => {
        const answer = surface('add-tile', component(widget))
        const index = /Index=\[(\d+)\]/.exec(answer)?.[1]
        if (index === undefined) throw new Error(`no tile added: ${answer.trim().slice(-200)}`)
        return index
      }
      const showTile = async index => {
        device.key('KEYCODE_HOME')
        // The watch face comes to the front first; until then it covers the tile.
        await sleep(3000)
        device.shell(
          `am broadcast -a com.google.android.wearable.app.DEBUG_SYSUI --es operation show-tile --ei index ${index}`,
        )
      }
      const evidence = []
      await openProbe(context, 'widgets')
      await tapAndRead(device, 'Clear', /cleared/)
      await tapAndRead(device, 'Publish', /published 4 of 8/)
      try {
        await showTile(addTile('Cups'))
        await device.waitForText(/4 of 8/, 'the tile with the published value', 30_000)
        const before = device.pid(app())
        await endProbe(context)
        await device.tapText('4 of 8', { scroll: 0 })
        const opened = await device.waitForText(
          /opened widget \w+ .*? heard/,
          'the screen of the widget',
          20_000,
        )
        if (!/launch surface cups heard/.test(opened[0])) throw new Error(`opened as: ${opened[0]}`)
        const pid = device.pid(app())
        if (pid === '' || pid === before) throw new Error('the tap did not start a new process')
        evidence.push(`tile "4 of 8"; tap after the process ended: ${opened[0]}`)

        await openProbe(context, 'widgets')
        await tapAndRead(device, 'Count down', /counting/)
        await showTile(addTile('Timer'))
        // The tiles of Wear OS 3 cannot count by themselves and show whole minutes.
        const seconds = device.apiLevel() >= 33
        if (seconds) {
          // No text can be read while it changes each second, so the picture is.
          await sleep(4000)
          const pictures = new Set()
          for (let i = 0; i < 4; i++) {
            pictures.add(device.litPixels())
            await sleep(1100)
          }
          if (pictures.size < 2) throw new Error('the tile does not count')
        } else {
          await device.waitForText(/1 min/, 'the minutes left', 20_000)
        }
        await endProbe(context)
        await device.waitForText(/Finished/, 'the end of the countdown', 75_000)
        // Wear OS 3 starts the process again for the tile's service, which has no script.
        if (device.pid(app()) !== '') {
          const start = device
            .shell('logcat -d -s ActivityManager:I')
            .split('\n')
            .findLast(line => line.includes(`Start proc ${device.pid(app())}:`))
          if (!/ for service \{.*TimerTile\}/.test(start ?? '')) {
            throw new Error(`the app ran at the end of the countdown: ${start}`)
          }
        }
        evidence.push(
          `the countdown ${seconds ? 'changes each second' : 'shows "1 min"'}, then "Finished" with the app closed`,
        )
        // The app ended on this screen and restores it; the next step starts from the list.
        launch(device, app())
        await device.waitForText(/^(?=.*widgets).*Publish/, 'the restored widgets screen', 20_000)
        await probeHome(context)
      } finally {
        for (const widget of ['Cups', 'Timer']) surface('remove-tile', component(widget))
        device.key('KEYCODE_HOME')
      }
      return evidence
    },
  },
  {
    name: '6 storage and secure storage across a restart; clear keeps the shell keys',
    needs,
    run: async context => {
      const { device } = context
      await openProbe(context, 'storage')
      await tapAndRead(device, 'Write', /written|[A-Z_]{4,}/)
      device.shell(`am force-stop ${app()}`)
      launch(device, app())
      await openProbe(context, 'storage')
      const read = await tapAndRead(device, 'Read', /k1 \S+ k2 \S+ s1 \S+ keys \d+|[A-Z_]{4,}/)
      if (read[0] !== 'k1 v1 k2 v2 s1 6 keys 1') throw new Error(`after restart: ${read[0]}`)
      await tapAndRead(device, 'Remove', /removed/)
      const removed = await tapAndRead(device, 'Read', /k1 \S+ k2 \S+ s1 \S+ keys \d+/)
      if (removed[0] !== 'k1 null k2 v2 s1 null keys 0')
        throw new Error(`after remove: ${removed[0]}`)
      await tapAndRead(device, 'Write', /written/)
      // run-as reads the app's private files of a debuggable build only.
      const readsFiles = context.variant === 'debug'
      const before = readsFiles ? prefsDigest(device) : {}
      await tapAndRead(device, 'Clear', /cleared/)
      const cleared = await tapAndRead(device, 'Read', /k1 \S+ k2 \S+ s1 \S+ keys \d+/)
      if (cleared[0] !== 'k1 null k2 null s1 null keys 0')
        throw new Error(`after clear: ${cleared[0]}`)
      const after = readsFiles ? prefsDigest(device) : {}
      const shellFiles = Object.keys(before).filter(
        f => !/^(wear|wear_secure_storage)\.xml$/.test(f),
      )
      // The notifications step ran first, so the install's secret is there to keep.
      if (readsFiles && !shellFiles.includes('wearjs.notifications.xml'))
        throw new Error(
          `no shell preference file to compare: ${Object.keys(before).join(', ') || 'none'}`,
        )
      const changed = shellFiles.filter(f => before[f] !== after[f])
      if (changed.length > 0)
        throw new Error(`clear changed the shell's own files: ${changed.join(', ')}`)
      return [
        `after restart: ${read[0]}`,
        `after remove: ${removed[0]}`,
        `after clear: ${cleared[0]}`,
        readsFiles
          ? `shell preference files unchanged: ${shellFiles.join(', ') || 'none'}`
          : 'shell preference files not read: the build is not debuggable',
      ]
    },
  },
  {
    name: '13 sessions: foreground service, live update or ongoing activity, ended',
    needs,
    run: async context => {
      const { device } = context
      // A notification is shown (and promoted) only with the permission, which the notifications step grants as well.
      grantNotifications(device)
      await openProbe(context, 'session')
      await device.waitForText(/active false/, 'no session at first')
      const since = device.now()
      const started = await tapAndRead(
        device,
        'Start',
        /active true|[A-Z_]{4,}/,
        'the session start',
      )
      if (started[0] !== 'active true') throw new Error(`start: ${started[0]}`)
      const service = await context.waitFor(
        () =>
          /ServiceRecord\{[^}]*wearjs\.shell\.WearSessionService[^}]*\}/.exec(
            device.shell(`dumpsys activity services ${app()}`),
          ),
        'the session service',
        { timeout: 10_000, interval: 500 },
      )
      const services = device.shell(`dumpsys activity services ${app()}`)
      // Wear OS 3 prints the notification's flags as a number, in which 0x2 is ONGOING_EVENT.
      const foreground =
        /isForeground=true[^\n]*(ONGOING_EVENT|\bflags=0x[0-9a-f]*[2367abef]\b)/.test(services)
      const sdk = Number(device.shell('getprop ro.build.version.sdk').trim())
      let ongoingNote
      if (sdk >= LIVE_UPDATE_SDK) {
        // Wear OS 7 and higher: a Live Update replaces the Ongoing Activity
        // (developer.android.com/training/wearables/always-on). The system
        // sets FLAG_PROMOTED_ONGOING when it promotes the notification.
        const promotion = await context
          .waitFor(
            () => {
              const found = sessionNotificationPromotion(
                device.shell('dumpsys notification --noredact'),
              )
              return found?.promoted ? found : undefined
            },
            'the session notification promoted (PROMOTED_ONGOING) in dumpsys notification',
            { timeout: 10_000, interval: 1000 },
          )
          .catch(() => undefined)
        if (!foreground || promotion === undefined) {
          const seen = sessionNotificationPromotion(device.shell('dumpsys notification --noredact'))
          throw new Error(
            `foreground ${foreground}, session notification ${seen === undefined ? 'not found' : `flags ${seen.flags || 'none'}`} without PROMOTED_ONGOING`,
          )
        }
        ongoingNote = `Live Update: session notification flags ${promotion.flags}`
      } else {
        // The Ongoing Activity is read from the post that the system's
        // notification stream logs (the Wear OS 5.1 image does), or else from
        // the `android.wearable.ongoingactivities.EXTENSIONS` bundle in the
        // extras that `dumpsys notification --noredact` prints (the Wear OS 6.0
        // image logs no such post and prints the extras).
        const ongoing = await context
          .waitFor(
            () => {
              if (
                /localPackageName=com\.example\.wearprobe[^\n]*channelId=wearjs_session[^\n]*isOngoingActivityStyle=true/.test(
                  device.logcat(since, '*:D'),
                )
              )
                return 'Ongoing Activity post in logcat'
              const record = sessionNotificationRecord(
                device.shell('dumpsys notification --noredact'),
              )
              if (/\bandroid\.wearable\.ongoingactivities\.EXTENSIONS=Bundle\b/.test(record ?? ''))
                return 'Ongoing Activity extras in dumpsys notification'
              return undefined
            },
            'the Ongoing Activity in logcat or in dumpsys notification',
            { timeout: 10_000, interval: 1000 },
          )
          .catch(() => undefined)
        if (!foreground || ongoing === undefined)
          throw new Error(`foreground ${foreground}, ongoing activity ${ongoing !== undefined}`)
        ongoingNote = ongoing
      }
      // endsAt is 20 s after the start: the countdown ends the session by itself.
      const ended = await device.waitForText(/ended:\w+/, 'the ended event', 40_000)
      await context.waitFor(
        () => !/WearSessionService/.test(device.shell(`dumpsys activity services ${app()}`)),
        'the service to stop',
        { timeout: 10_000, interval: 500 },
      )
      // A second session ended by the script.
      await tapAndRead(device, 'Start', /active true/)
      const endedByScript = await tapAndRead(device, 'End', /active false|[A-Z_]{4,}/)
      await context.waitFor(
        () => !/WearSessionService/.test(device.shell(`dumpsys activity services ${app()}`)),
        'the service to stop after end',
        { timeout: 10_000, interval: 500 },
      )
      const events = await device.waitForText(/events[^|]*/, 'the event list')
      return [
        `service: ${service[0].slice(0, 60)}`,
        'foreground with an ONGOING_EVENT notification',
        ongoingNote,
        `countdown: ${ended[0]}`,
        `end(): ${endedByScript[0]}, service gone`,
        events[0].trim(),
      ]
    },
  },
  {
    name: '14 speech: availability, speak, cue, stop',
    needs,
    run: async context => {
      const { device } = context
      await openProbe(context, 'speech')
      const available = await tapAndRead(
        device,
        'Avail',
        /speech \w+ sound \w+|[A-Z_]{4,}/,
        'availability',
        30_000,
      )
      // The Wear OS 3 image has no text-to-speech engine: speech is reported as
      // not available and speak fails, while the cue still plays.
      const engine =
        device.apiLevel() >= 33 ||
        /\//.test(
          device.shell('cmd package query-services --brief -a android.intent.action.TTS_SERVICE'),
        )
      if (available[0] !== `speech ${engine} sound true`)
        throw new Error(`availability: ${available[0]}, a speech engine installed: ${engine}`)
      const spoke = await tapAndRead(device, 'Speak', /spoke \w+|[A-Z_]{4,}/, 'speak', 30_000)
      if (spoke[0] !== (engine ? 'spoke true' : 'UNAVAILABLE'))
        throw new Error(`speak: ${spoke[0]}`)
      const cue = await tapAndRead(device, 'Cue', /cue done|[A-Z_]{4,}/, 'the cue', 30_000)
      if (cue[0] !== 'cue done') throw new Error(`playCue: ${cue[0]}`)
      if (!engine) return [available[0], `speak: ${spoke[0]}, no engine installed`, cue[0]]
      const stopped = await tapAndRead(
        device,
        'Interrupt',
        /stopped \w+|[A-Z_]{4,}/,
        'stop',
        30_000,
      )
      if (stopped[0] !== 'stopped true') throw new Error(`stop: ${stopped[0]}`)
      return [available[0], spoke[0], cue[0], stopped[0]]
    },
  },
  {
    name: '15 sign-in and attestation without a phone or a Cloud project',
    needs,
    run: async context => {
      const { device } = context
      const since = device.now()
      await openProbe(context, 'signin')
      // assert before prepare: the first call of the process.
      const assert = await tapAndRead(
        device,
        'Assert',
        /asserted|[A-Z_]{4,}/,
        'assert before prepare',
        30_000,
      )
      const available = await tapAndRead(
        device,
        'Avail',
        /platform \w+ password \w+ web \w+ attest \w+|[A-Z_]{4,}/,
      )
      const web = await tapAndRead(
        device,
        'Web',
        /web signed in|[A-Z_]{4,}/,
        'signInWithWeb',
        30_000,
      )
      const prepare = await tapAndRead(device, 'Prepare', /prepared|[A-Z_]{4,}/, 'prepare', 60_000)
      // The plugin's REFERENCE.md: "call prepare first" is NATIVE_ERROR, an invalid
      // project number INVALID_ARGUMENT; Play Integrity may also answer that
      // the app is not recognized (not installed from Play) or Play is out of date.
      if (assert[0] !== 'NATIVE_ERROR') throw new Error(`assert before prepare: ${assert[0]}`)
      if (!['INVALID_ARGUMENT', 'UNAVAILABLE', 'NATIVE_ERROR'].includes(prepare[0]))
        throw new Error(`prepare: ${prepare[0]}`)
      if (web[0] !== 'UNAVAILABLE') throw new Error(`signInWithWeb without a phone: ${web[0]}`)
      const messages = (device.logcat(since, '*:I').match(/\[probe\] signin: [^\n]*/g) ?? []).map(
        line => line.replace('[probe] signin: ', ''),
      )
      return [
        available[0],
        `assert before prepare: ${assert[0]}`,
        `signInWithWeb: ${web[0]}`,
        `prepare with a made-up project: ${prepare[0]}`,
        `messages: ${messages.join(' / ')}`,
      ]
    },
  },
]

/** File name to checksum of each preferences file of the probe. */
function prefsDigest(device) {
  const out = runAs(device, app(), 'sh -c "cd shared_prefs && md5sum *.xml"')
  const digest = {}
  for (const line of out.split('\n')) {
    const [sum, file] = line.trim().split(/\s+/)
    if (sum && file) digest[file] = sum
  }
  return digest
}

/**
 * Open the notification stream from the watch face (a swipe up) and choose
 * the probe's notification titled `card` as a user does: tap it, which
 * expands it, and tap its action `button`. Done once the screen matches
 * `shown`; returns the taps it took. A timeout names what was on screen.
 */
async function chooseInStream(device, context, { card, button, shown, home = true }) {
  // Home from the app; on the watch face it would open the app list.
  if (home) {
    device.key('KEYCODE_HOME')
    await sleep(1500)
  }
  const h = device.height()
  device.shell(`input swipe ${h / 2} ${Math.round(h * 0.88)} ${h / 2} ${Math.round(h * 0.15)} 300`)
  await sleep(1500)
  const taps = []
  let last = ''
  const tap = (node, name) => {
    const [x1, y1, x2, y2] = node.bounds
    device.shell(`input tap ${Math.round((x1 + x2) / 2)} ${Math.round((y1 + y2) / 2)}`)
    taps.push(name)
  }
  try {
    await context.waitFor(
      async () => {
        const nodes = await device.nodes()
        last = nodes
          .map(n => (n.text || n.desc || '') + (n.clickable ? '*' : ''))
          .filter(text => text !== '' && text !== '*')
          .join(' | ')
        if (shown.test(last)) return true
        const action = button ? actionButton(nodes, button, card) : undefined
        const title = nodes.find(n => n.text === card)
        if (action) tap(action, `button ${button}`)
        else if (title && !taps.includes('card')) tap(title, 'card')
        else device.swipeUp()
        return false
      },
      `the notification ${card} in the stream`,
      { timeout: 40_000, interval: 2000 },
    )
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : error}; taps ${taps.join(', ')}; screen: ${last}`,
    )
  }
  return taps.join(', ')
}

/**
 * The node to tap for the action `label` of an expanded notification: the
 * label itself when it is clickable, otherwise the smallest clickable node
 * around it that does not also hold the card's text `card`. On Wear OS 5 the
 * label is clickable; on Wear OS 7 the label of the probe's one action is a
 * plain text in a clickable button, and the expanded card around both is
 * clickable too.
 */
function actionButton(nodes, label, card) {
  const found = nodes.find(n => n.text === label)
  if (!found) return undefined
  if (found.clickable) return found
  const holds = (outer, inner) =>
    outer.bounds[0] <= inner.bounds[0] &&
    outer.bounds[1] <= inner.bounds[1] &&
    outer.bounds[2] >= inner.bounds[2] &&
    outer.bounds[3] >= inner.bounds[3]
  const title = nodes.find(n => n.text === card)
  const area = n => (n.bounds[2] - n.bounds[0]) * (n.bounds[3] - n.bounds[1])
  return nodes
    .filter(n => n.clickable && holds(n, found) && !(title && holds(n, title)))
    .sort((a, b) => area(a) - area(b))[0]
}

/**
 * Open the notification stream from the watch face (a swipe up), open the
 * probe's notification, scroll to its "Ack" action and choose it.
 */
async function tapNotificationAction(device, context) {
  device.key('KEYCODE_HOME')
  await sleep(1500)
  const h = device.height()
  device.shell(`input swipe ${h / 2} ${Math.round(h * 0.88)} ${h / 2} ${Math.round(h * 0.15)} 300`)
  await sleep(1500)
  let opened = false
  await context.waitFor(
    async () => {
      const nodes = await device.nodes()
      const ack = actionButton(nodes, 'Ack', 'Probe notification')
      if (ack) {
        const [x1, y1, x2, y2] = ack.bounds
        device.shell(`input tap ${Math.round((x1 + x2) / 2)} ${Math.round((y1 + y2) / 2)}`)
        return true
      }
      const card = nodes.find(n => n.text === 'Probe notification')
      if (card && !opened) {
        const [x1, y1, x2, y2] = card.bounds
        device.shell(`input tap ${Math.round((x1 + x2) / 2)} ${Math.round((y1 + y2) / 2)}`)
        opened = true
      } else {
        device.swipeUp()
      }
      return false
    },
    'the Ack action in the notification stream',
    { timeout: 30_000, interval: 1500 },
  )
}
