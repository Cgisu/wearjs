// The probe app of the watchOS simulator check (e2e/simulator/watchos.mjs).
// Each screen exercises one part of the runtime and shows the outcome as short
// text: counts and states. The check reads the text through the accessibility
// tree and taps the chips by their labels.
import { defineApp, WScreen, WText, WList, WChip, WButton, WRow } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'
import { Notifications } from '@wearjs/plugin-notifications'
import { Location } from '@wearjs/plugin-location'
import { widgets } from './widgets.js'

const bootedAt = Date.now()
const uptime = () => `up ${Math.floor((Date.now() - bootedAt) / 1000)}s`

const PROBES = ['entries', 'keys', 'life', 'notify', 'tools', 'rows', 'location', 'widgets']

// False until app.start() returns: a request onOpen sees before then was
// offered before the app ran; one after, was handed over after the first
// render (step 27).
let started = false

/** The rows of the keys probe before anything is inserted. */
const KEY_ROWS = Array.from({ length: 12 }, (_, i) => `r${String(i + 1).padStart(2, '0')}`)

/** Show what a call settled with: its text, or the code or message it failed with. */
const show = call => {
  app.setState({ out: '...' })
  return call.then(
    text => app.setState({ out: text }),
    error => app.setState({ out: String(error.code || `ERR ${error.message}`).slice(0, 120) }),
  )
}

const repeats = async () => {
  const soon = new Date(Date.now() + 120_000)
  const time = { hour: soon.getHours(), minute: soon.getMinutes() }
  await Notifications.schedule({
    notifications: [
      { id: 'daily', title: 'Daily', repeat: time },
      { id: 'days', title: 'Days', repeat: { hour: 12, weekdays: ['mon', 'wed', 'fri'] } },
    ],
  })
  return `repeats at ${time.hour}:${time.minute}`
}

const pending = async () => {
  const { notifications } = await Notifications.getPending()
  const when = at => {
    const date = new Date(at)
    return `${date.getDay()} ${date.getHours()}:${date.getMinutes()}`
  }
  return notifications.map(entry => `${entry.id} ${when(entry.at)}`).join(', ') || 'nothing pending'
}

/** With 61 pending, a repeat on three weekdays fits, the same one again fits, and one on four does not. */
const places = async () => {
  const others = Array.from({ length: 61 }, (_, i) => ({
    id: `other${i}`,
    title: 'Other',
    at: Date.now() + 3_600_000,
  }))
  const on = weekdays =>
    Notifications.schedule({
      notifications: [{ id: 'days', title: 'Days', repeat: { hour: 12, weekdays } }],
    }).then(
      () => 'taken',
      error => error.code,
    )
  await Notifications.cancel({ ids: ['daily', 'days'] })
  await Notifications.schedule({ notifications: others })
  const answers = [
    await on(['mon', 'wed', 'fri']),
    await on(['mon', 'wed', 'sun']),
    await on(['mon', 'wed', 'fri', 'sun']),
  ]
  await Notifications.cancel({ ids: others.map(entry => entry.id).concat('days') })
  return `places ${answers.join(' ')}`
}

/** The listener of the location probe, from the first Start on. */
let positions

const startLocation = async () => {
  const { location, precise } = await Location.checkPermissions()
  positions?.remove()
  app.setState({ fixes: 0, accuracy: '-' })
  positions = await Location.addListener('position', position =>
    app.setState(s => ({ fixes: s.fixes + 1, accuracy: String(Math.round(position.accuracy)) })),
  )
  await Location.startUpdates({ accuracy: 'high' })
  return `${location} ${precise ? 'precise' : 'approximate'} updating`
}

/** Leaves the listener in place, so a position that still comes is counted. */
const stopLocation = async () => {
  await Location.stopUpdates()
  return 'stopped'
}

const app = defineApp({
  restore: true,
  state: {
    out: '-',
    pings: 0,
    keyRows: KEY_ROWS,
    keyTaps: {},
    glyphs: { Previous: 0, Play: 0, Next: 0 },
    openedBy: '',
    openedFrom: '',
    openedWhen: '',
    heard: 0,
    fixes: 0,
    accuracy: '-',
  },
  // How the last open request came: it opened the app, or the app ran; its
  // source; and whether it came before the first render or after it.
  onOpen: (request, { set }) =>
    set({
      openedBy: request.launch ? 'launch' : 'running',
      openedFrom: request.source,
      openedWhen: started ? 'after' : 'before',
    }),
  screens: {
    home: ({ navigate }) =>
      WScreen({
        title: 'Probe',
        body: [
          WList({
            items: PROBES.map(id => ({ id, label: `probe ${id}` })),
            onSelect: id => navigate(id),
          }),
        ],
      }),

    // Entries into the script: many awaited calls, a rejection no handler takes,
    // promise jobs that queue one another without end, and a chain of promises
    // that fills the heap.
    entries: ({ state, set }) =>
      WScreen({
        title: 'entries',
        body: [
          WText(state.out),
          WText(`pings ${state.pings}`),
          WButton({
            label: 'Many',
            onTap: async () => {
              let answered = 0
              for (let i = 0; i < 2000; i++) {
                await Storage.get({ key: 'none' })
                answered++
              }
              app.setState({ out: `many ${answered}` })
            },
          }),
          WButton({
            label: 'Reject',
            onTap: () => {
              Promise.reject(new Error('probe rejection'))
            },
          }),
          WButton({
            label: 'Chain',
            onTap: () => {
              // Never ends; the shell's deadline stops it. The callback returns
              // nothing: a chain of promises that each wait for the next one
              // would fill the heap before the deadline.
              const again = () => {
                Promise.resolve().then(again)
              }
              again()
            },
          }),
          WButton({
            label: 'Memory',
            onTap: () => {
              // Never ends either; the callback returns the promise of its own
              // next run, so each promise waits for the next one and none can
              // be collected. The heap fills before the deadline.
              const again = () => Promise.resolve().then(again)
              again()
            },
          }),
          WButton({ label: 'Ping', onTap: () => set({ pings: state.pings + 1 }) }),
        ],
      }),

    // Keyed rows: each row shows its own tap count. Insert puts a row at the
    // top; the rows below keep their keys, their handlers and their counts.
    keys: ({ set, state }) =>
      WScreen({
        title: 'keys',
        body: [
          WChip({
            key: 'insert',
            label: 'Insert',
            onTap: () => set({ keyRows: [`n${state.keyRows.length - 11}`, ...state.keyRows] }),
          }),
          WChip({
            key: 'reset',
            label: 'Reset',
            onTap: () => set({ keyRows: KEY_ROWS, keyTaps: {} }),
          }),
          ...state.keyRows.map(id =>
            WButton({
              key: id,
              label: `${id} taps ${state.keyTaps[id] || 0}`,
              onTap: () =>
                app.setState(s => ({
                  keyTaps: { ...s.keyTaps, [id]: (s.keyTaps[id] || 0) + 1 },
                })),
            }),
          ),
        ],
      }),

    // A row of buttons drawn as their glyphs, each with a count of its own.
    rows: ({ state }) => {
      const glyph = (label, icon) =>
        WButton({
          key: label,
          label,
          icon,
          iconOnly: true,
          onTap: () =>
            app.setState(s => ({ glyphs: { ...s.glyphs, [label]: s.glyphs[label] + 1 } })),
        })
      return WScreen({
        title: 'rows',
        body: [
          WText(`P${state.glyphs.Previous} M${state.glyphs.Play} N${state.glyphs.Next}`),
          WText('three glyphs'),
          WRow({
            body: [
              glyph('Previous', 'chevron-left'),
              glyph('Play', 'play'),
              glyph('Next', 'chevron-right'),
            ],
          }),
        ],
      })
    },

    // Lifecycle: a stack two screens deep, restored after the process ends.
    life: ({ navigate, set, state }) =>
      WScreen({
        title: 'life',
        body: [
          WText(`level 1 ${uptime()} n ${state.pings}`),
          WButton({ label: 'Deeper', onTap: () => navigate('life2') }),
          WButton({ label: 'Refresh', onTap: () => set({ pings: state.pings + 1 }) }),
        ],
      }),
    life2: ({ set, state }) =>
      WScreen({
        title: 'life2',
        body: [
          WText(`level 2 ${uptime()} n ${state.pings}`),
          WButton({ label: 'Refresh', onTap: () => set({ pings: state.pings + 1 }) }),
        ],
      }),

    // A notification that opens a screen (step 27), shown a few seconds
    // after it is scheduled, so the app can leave the front first.
    notify: ({ set, state }) =>
      WScreen({
        title: 'notify',
        body: [
          WText(state.out),
          WChip({
            label: 'Allow',
            onTap: () =>
              Notifications.requestPermissions().then(
                result => set({ out: `permission ${result.display}` }),
                error => set({ out: String(error.code || error) }),
              ),
          }),
          WChip({
            label: 'Schedule open',
            onTap: () =>
              Notifications.schedule({
                notifications: [
                  {
                    id: 'probeopen',
                    title: 'Probe open',
                    body: 'Open notification',
                    at: Date.now() + 8000,
                    open: { route: 'opened', params: { tag: 'tapped' } },
                    data: { n: 8 },
                  },
                ],
              }).then(
                ({ ids }) => set({ out: `scheduled ${ids.length}` }),
                error => set({ out: String(error.code || error) }),
              ),
          }),
          // Step 32: a repeat due in one to two minutes, with one
          // on three weekdays; what is pending; the places a repeat takes.
          // Buttons, since chips side by side run past the edge of the screen.
          WButton({ label: 'Repeat', onTap: () => show(repeats()) }),
          WButton({ label: 'Pending', onTap: () => show(pending()) }),
          WButton({ label: 'Places', onTap: () => show(places()) }),
          // Step 33: the buttons a push names. The categories are set before
          // the token is asked for, so a push can show them without a token.
          WButton({
            label: 'Push buttons',
            onTap: () => {
              Notifications.registerForPush({
                categories: {
                  probe: [
                    {
                      id: 'share',
                      title: 'Share',
                      open: { route: 'opened', params: { tag: 'pushshare' } },
                    },
                    { id: 'later', title: 'Later' },
                  ],
                },
              }).then(
                result => set({ out: `push ${result.platform}` }),
                error => set({ out: `push ${error.code || error}` }),
              )
              set({ out: 'push categories sent' })
            },
          }),
          WButton({
            label: 'Cancel repeats',
            onTap: () =>
              show(Notifications.cancel({ ids: ['daily', 'days'] }).then(() => 'cancelled')),
          }),
        ],
      }),

    // Plugin calls and requests that the developer tools answer and list (step 29).
    // Buttons, one to a row: chips side by side run past the edge of the screen.
    tools: ({ state }) =>
      WScreen({
        title: 'tools',
        body: [
          WText(state.out),
          WButton({
            label: 'Read',
            onTap: () => show(Storage.get({ key: 'none' }).then(({ value }) => `read ${value}`)),
          }),
          WButton({
            label: 'Check',
            onTap: () =>
              show(Notifications.checkPermissions().then(({ display }) => `check ${display}`)),
          }),
          WButton({
            label: 'Ask',
            onTap: () =>
              show(Notifications.requestPermissions().then(({ display }) => `asked ${display}`)),
          }),
          WButton({
            label: 'Allowed',
            onTap: () =>
              show(
                fetch('https://connectivitycheck.gstatic.com/generate_204').then(
                  ({ status }) => `allowed ${status}`,
                ),
              ),
          }),
          WButton({
            label: 'Blocked',
            onTap: () => show(fetch('https://example.net/').then(() => 'blocked sent')),
          }),
        ],
      }),

    // Positions (step 9): how many came and their accuracy, never where they are.
    // Buttons, one to a row: chips side by side run past the edge of the screen.
    location: ({ state }) =>
      WScreen({
        title: 'location',
        body: [
          WText(state.out),
          WText(`fixes ${state.fixes} accuracy ${state.accuracy}`),
          WButton({ label: 'Start', onTap: () => show(startLocation()) }),
          WButton({ label: 'Stop', onTap: () => show(stopLocation()) }),
          WButton({
            label: 'Here',
            onTap: () =>
              show(
                Location.getCurrentPosition({ accuracy: 'high', timeoutMs: 20_000 }).then(
                  position => `here within ${Math.round(position.accuracy)}`,
                ),
              ),
          }),
        ],
      }),

    // What the widgets show (step 38).
    widgets: ({ state }) =>
      WScreen({
        title: 'widgets',
        body: [
          WText(state.out),
          WButton({
            label: 'Publish',
            onTap: () =>
              show(widgets.cups.publish({ cups: 4, goal: 8 }).then(() => 'published 4 of 8')),
          }),
          WButton({
            label: 'Clear',
            onTap: () => show(widgets.cups.clear().then(() => 'cleared')),
          }),
        ],
      }),

    // Open requests (step 26): reached only by a request, titled with its tag
    // and whether it opened the app.
    opened: {
      render: ({ params, state }) =>
        WScreen({
          title: 'opened',
          body: [
            WText(
              `opened ${params.tag} ${state.openedBy} ${state.openedFrom} ${state.openedWhen} heard ${state.heard} ${uptime()}`,
            ),
          ],
        }),
      open: raw =>
        typeof raw.tag === 'string' && /^[a-z0-9]{1,16}$/.test(raw.tag)
          ? { tag: raw.tag }
          : undefined,
    },
  },
})

// Every choice of a notification, from the start (step 27).
// The choices heard by this process (the state is restored after the process ends).
let heardHere = 0
Notifications.addListener('action', () => app.setState({ heard: (heardHere += 1) }))
app.start()
started = true
