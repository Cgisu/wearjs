// The probe app of the Wear OS emulator check (e2e/emulator/wearos.mjs). Each
// screen exercises one part of the runtime or one plugin and shows the outcome
// as short text: states, counts, lengths and error codes. It never shows
// coordinates, identifiers or tokens. The check reads the text with
// `uiautomator dump` and taps the chips by their labels.
import { getBridgeInfo } from '@wearjs/core'
import engineFacts from './engine-facts.json'
import { defineApp, WScreen, WText, WList, WChip, WButton, WRow, WProgressRing } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'
import { SecureStorage } from '@wearjs/plugin-secure-storage'
import { PhoneLink } from '@wearjs/plugin-phone-link'
import { Buttons } from '@wearjs/plugin-buttons'
import { Location } from '@wearjs/plugin-location'
import { Health } from '@wearjs/plugin-health'
import { Motion } from '@wearjs/plugin-motion'
import { Notifications } from '@wearjs/plugin-notifications'
import { Sessions } from '@wearjs/plugin-sessions'
import { Speech } from '@wearjs/plugin-speech'
import { SignIn } from '@wearjs/plugin-sign-in'
import { Attestation } from '@wearjs/plugin-attestation'
import { widgets } from './widgets.js'

const bootedAt = Date.now()
const uptime = () => `up ${Math.floor((Date.now() - bootedAt) / 1000)}s`

/** The code of a rejected call; without one (fetch), the error's name and the start of its message. */
const codeOf = error =>
  error && error.code
    ? error.code
    : `ERR ${(error && error.name) || typeof error}: ${String((error && error.message) || '').slice(0, 90)}`

const PROBES = [
  'tick',
  'ring',
  'limits',
  'codes',
  'engine',
  'entries',
  'storage',
  'fetch',
  'buttons',
  'location',
  'health',
  'motion',
  'notify',
  'session',
  'speech',
  'signin',
  'life',
  'keys',
  'workout',
  'readings',
  'rows',
  'widgets',
]

/** The rows of the keys probe before anything is inserted. */
const KEY_ROWS = Array.from({ length: 12 }, (_, i) => `r${String(i + 1).padStart(2, '0')}`)

// Subscriptions and timers that outlive one call; at most one of each.
const held = {}
const release = name => {
  if (held[name]) {
    held[name].remove()
    held[name] = undefined
  }
}

const app = defineApp({
  restore: true,
  state: {
    out: {},
    ticks: 0,
    taps: 0,
    mark: '',
    pings: 0,
    presses: 0,
    primary: 0,
    glyphs: { Previous: 0, Play: 0, Next: 0 },
    ringFull: false,
    fixes: 0,
    samples: {},
    batches: 0,
    actions: 0,
    events: '',
    keyRows: KEY_ROWS,
    keyTaps: {},
    workoutSeq: '',
    totals: '',
    totalEvents: 0,
    openedBy: '',
    openedFrom: '',
    heard: 0,
  },
  // How the last open request came: it opened the app, or the app ran, and
  // its source.
  onOpen: (request, { set }) =>
    set({
      openedBy: request.launch ? 'launch' : 'running',
      openedFrom: [request.source, request.detail.widget].filter(Boolean).join(' '),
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

    // Renders that no tap causes: a timer writes the state every 1.5 s.
    tick: {
      onEnter: () => {
        clearInterval(held.tick)
        held.tick = setInterval(() => app.setState(s => ({ ticks: s.ticks + 1 })), 1500)
      },
      onLeave: () => clearInterval(held.tick),
      render: ({ state, set }) =>
        WScreen({
          title: 'tick',
          body: [
            WText(`ticks ${state.ticks}`),
            WText(`taps ${state.taps} mark ${state.mark || '-'}`),
            WChip({ label: 'Tap', onTap: () => set({ taps: state.taps + 1 }) }),
            WChip({
              label: 'Same',
              // Ten timers that write the same value: nine renders send nothing new.
              onTap: () => {
                for (let i = 1; i <= 10; i++) {
                  setTimeout(() => app.setState({ mark: 'same' }), i * 50)
                }
              },
            }),
          ],
        }),
    },

    // Engine limits: recursion, nesting and a loop that never ends.
    limits: ({ state, set }) =>
      WScreen({
        title: 'limits',
        body: [
          WText(state.out.limits || '-'),
          WText(`pings ${state.pings}`),
          WChip({
            label: 'Recurse',
            onTap: () => {
              const down = n => down(n + 1) + 1
              try {
                down(0)
                show('limits', 'recurse returned')
              } catch (error) {
                show('limits', `recurse caught ${error.name}`)
              }
            },
          }),
          WChip({
            label: 'Nest',
            onTap: () => {
              const depth = 200000
              const text = new Array(depth + 1).join('[') + new Array(depth + 1).join(']')
              try {
                JSON.parse(text)
                show('limits', 'nest parsed')
              } catch (error) {
                show('limits', `nest caught ${error.name}`)
              }
            },
          }),
          WChip({
            label: 'Loop',
            onTap: () => {
              for (;;) {
                // never ends; the shell's deadline stops it
              }
            },
          }),
          WChip({ label: 'Ping', onTap: () => set({ pings: state.pings + 1 }) }),
        ],
      }),

    // Error codes from the shell, and the bridge version it declares.
    codes: {
      onEnter: async () => {
        const parts = [`shell ${getBridgeInfo().shellVersion}`]
        try {
          await PhoneLink.isReachable()
          parts.push('phone ok')
        } catch (error) {
          parts.push(`phone ${codeOf(error)}`)
        }
        try {
          await Storage.set({ key: 'k', value: 5 })
          parts.push('arg ok')
        } catch (error) {
          parts.push(`arg ${codeOf(error)}`)
        }
        // The engine's scope: no host-language objects in the global scope.
        parts.push(`java ${typeof globalThis['java']} packages ${typeof globalThis['Packages']}`)
        show('codes', parts.join(' '))
      },
      render: ({ state }) => WScreen({ title: 'codes', body: [WText(state.out.codes || '-')] }),
    },

    // The script engine's standard library: the typeof facts of the conformance
    // set, and values that the engine computes (regular expressions, typed arrays).
    engine: {
      onEnter: () => show('engine', engineLine()),
      render: ({ state }) => WScreen({ title: 'engine', body: [WText(state.out.engine || '-')] }),
    },

    // Entries into the script: many awaited calls, a rejection no handler
    // takes, promise jobs that queue one another without end, and a chain of
    // promises that fills the heap.
    entries: ({ state, set }) =>
      WScreen({
        title: 'entries',
        body: [
          WText(state.out.entries || '-'),
          WText(`pings ${state.pings}`),
          WChip({
            label: 'Many',
            onTap: () =>
              run('entries', async () => {
                let answered = 0
                for (let i = 0; i < 2000; i++) {
                  await Storage.get({ key: 'none' })
                  answered++
                }
                return `many ${answered}`
              }),
          }),
          WChip({
            label: 'Reject',
            onTap: () => {
              Promise.reject(new Error('probe rejection'))
            },
          }),
          WChip({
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
          WChip({
            label: 'Memory',
            onTap: () => {
              // Never ends either; the callback returns the promise of its own
              // next run, so each promise waits for the next one and none can
              // be collected. The heap fills before the deadline, and the
              // shell's heap budget stops the entry.
              const again = () => Promise.resolve().then(again)
              again()
            },
          }),
          WChip({ label: 'Ping', onTap: () => set({ pings: state.pings + 1 }) }),
        ],
      }),

    // Storage and secure storage across a restart of the app.
    storage: ({ state }) =>
      WScreen({
        title: 'storage',
        body: [
          WText(state.out.storage || '-'),
          WChip({
            label: 'Write',
            onTap: () =>
              run('storage', async () => {
                await Storage.set({ key: 'k1', value: 'v1' })
                await Storage.set({ key: 'k2', value: 'v2' })
                await SecureStorage.set({ key: 's1', value: 'sealed' })
                return 'written'
              }),
          }),
          WChip({
            label: 'Read',
            onTap: () =>
              run('storage', async () => {
                const k1 = (await Storage.get({ key: 'k1' })).value
                const k2 = (await Storage.get({ key: 'k2' })).value
                const s1 = (await SecureStorage.get({ key: 's1' })).value
                const keys = (await SecureStorage.keys()).keys.length
                return `k1 ${k1} k2 ${k2} s1 ${s1 === null ? 'null' : s1.length} keys ${keys}`
              }),
          }),
          WChip({
            label: 'Remove',
            onTap: () =>
              run('storage', async () => {
                await Storage.remove({ key: 'k1' })
                await SecureStorage.remove({ key: 's1' })
                return 'removed'
              }),
          }),
          WChip({
            label: 'Clear',
            onTap: () =>
              run('storage', async () => {
                await Storage.clear()
                await SecureStorage.clear()
                return 'cleared'
              }),
          }),
        ],
      }),

    // fetch under network.allow; google.com answers with a redirect to a host the list leaves out.
    fetch: ({ state }) =>
      WScreen({
        title: 'fetch',
        body: [
          WText(state.out.fetch || '-'),
          WChip({
            label: 'Allowed',
            onTap: () =>
              run('fetch', async () => {
                const response = await fetch('https://connectivitycheck.gstatic.com/generate_204')
                return `allowed ${response.status}`
              }),
          }),
          WChip({
            label: 'Blocked',
            onTap: () =>
              run('fetch', async () => {
                await fetch('https://example.net/')
                return 'blocked sent'
              }),
          }),
          WChip({
            label: 'Redirect',
            onTap: () =>
              run('fetch', async () => {
                const response = await fetch('https://google.com/')
                return `redirect ${response.status}`
              }),
          }),
        ],
      }),

    // Hardware buttons: a listener takes the presses, otherwise stem1 runs the primary action.
    buttons: ({ state }) =>
      WScreen({
        title: 'buttons',
        body: [
          WText(state.out.buttons || '-'),
          WText(`presses ${state.presses} primary ${state.primary}`),
          WChip({
            label: 'Listen',
            onTap: () =>
              run('buttons', async () => {
                release('buttons')
                const listed = (await Buttons.getButtons()).buttons.length
                held.buttons = await Buttons.addListener('press', () =>
                  app.setState(s => ({ presses: s.presses + 1 })),
                )
                return `listening ${listed}`
              }),
          }),
          WChip({
            label: 'Unlisten',
            onTap: () => {
              release('buttons')
              show('buttons', 'not listening')
            },
          }),
          WButton({
            label: 'Primary',
            primaryAction: true,
            onTap: () => app.setState(s => ({ primary: s.primary + 1 })),
          }),
        ],
      }),

    location: ({ state }) =>
      WScreen({
        title: 'location',
        body: [
          WText(state.out.location || '-'),
          WText(`fixes ${state.fixes}`),
          WChip({
            label: 'Start',
            onTap: () =>
              run('location', async () => {
                const permission = (await Location.checkPermissions()).location
                release('location')
                held.location = await Location.addListener('position', position =>
                  app.setState(s => ({
                    fixes: s.fixes + 1,
                    out: { ...s.out, location: `fix accuracy ${Math.round(position.accuracy)}` },
                  })),
                )
                await Location.startUpdates({ accuracy: 'high' })
                return `${permission} updating`
              }),
          }),
          WChip({
            label: 'Stop',
            onTap: () =>
              run('location', async () => {
                await Location.stopUpdates()
                release('location')
                return 'stopped'
              }),
          }),
        ],
      }),

    health: ({ state }) =>
      WScreen({
        title: 'health',
        body: [
          WText(state.out.health || '-'),
          WText(
            `hr ${state.samples.heartRate || 0} steps ${state.samples.steps || 0} kcal ${state.samples.activeEnergy || 0}`,
          ),
          WChip({
            label: 'Perms',
            onTap: () =>
              run('health', async () => {
                const status = await Health.checkPermissions()
                return `hr ${status.heartRate} steps ${status.steps}`
              }),
          }),
          WChip({
            label: 'Ask',
            onTap: () =>
              run('health', async () => {
                const status = await Health.requestPermissions({ read: ['heartRate'] })
                return `asked ${status.heartRate}`
              }),
          }),
          WChip({
            label: 'Start',
            onTap: () =>
              run('health', async () => {
                release('health')
                held.health = await Health.addListener('sample', sample =>
                  app.setState(s => ({
                    samples: { ...s.samples, [sample.metric]: (s.samples[sample.metric] || 0) + 1 },
                  })),
                )
                await Health.startWorkout({ activity: 'walking' })
                // Samples are delivered for the metrics the script streams.
                await Health.startUpdates({ metric: 'heartRate' })
                await Health.startUpdates({ metric: 'steps' })
                return 'workout'
              }),
          }),
          WChip({
            label: 'End',
            onTap: () =>
              run('health', async () => {
                await Health.stopUpdates({ metric: 'heartRate' })
                await Health.stopUpdates({ metric: 'steps' })
                await Health.endWorkout({ save: false })
                release('health')
                return 'ended'
              }),
          }),
        ],
      }),

    // Pause, resume and the current workout: the workout events, the answers
    // of the calls and what getWorkout reports, in the order they arrive.
    workout: ({ state }) =>
      WScreen({
        title: 'workout',
        body: [
          WText(state.out.workout || '-'),
          WText(`seq ${state.workoutSeq || '-'}`),
          WChip({
            label: 'Begin',
            onTap: () =>
              run('workout', async () => {
                release('workout')
                app.setState({ workoutSeq: '' })
                held.workout = await Health.addListener('workout', workout =>
                  note(workoutWord(workout)),
                )
                note(`get:${workoutWord(await Health.getWorkout())}`)
                await Health.startWorkout({ activity: 'walking' })
                note('ok:start')
                return 'done begin'
              }),
          }),
          WChip({
            label: 'Pause',
            onTap: () =>
              run('workout', async () => {
                await Health.pauseWorkout()
                note('ok:pause')
                // A pause of a paused workout changes nothing and resolves at once.
                const asked = Date.now()
                await Health.pauseWorkout()
                note(Date.now() - asked < 1000 ? 'ok:pause2' : 'slow:pause2')
                note(`get:${workoutWord(await Health.getWorkout())}`)
                return 'done pause'
              }),
          }),
          WChip({
            label: 'Resume',
            onTap: () =>
              run('workout', async () => {
                await Health.resumeWorkout()
                note('ok:resume')
                note(`get:${workoutWord(await Health.getWorkout())}`)
                return 'done resume'
              }),
          }),
          WChip({
            label: 'Finish',
            onTap: () =>
              run('workout', async () => {
                await Health.endWorkout({ save: false })
                note('ok:end')
                note(`get:${workoutWord(await Health.getWorkout())}`)
                release('workout')
                return 'done finish'
              }),
          }),
        ],
      }),

    // One heart-rate reading, and today's totals with the events that bring them.
    readings: ({ state }) =>
      WScreen({
        title: 'readings',
        body: [
          WText(state.out.readings || '-'),
          WText(`events ${state.totalEvents} ${state.totals}`),
          WChip({
            label: 'Rate',
            onTap: () =>
              run('readings', async () => {
                // Calls made while a reading is under way share it.
                const [one, two] = await Promise.all([
                  Health.readHeartRate(),
                  Health.readHeartRate(),
                ])
                if (!one || !two) return 'rate none'
                const age = Math.round((Date.now() - one.timestamp) / 1000)
                const shared = one.timestamp === two.timestamp && one.bpm === two.bpm
                return `rate ${one.bpm} ${one.source} age ${age} ${shared ? 'shared' : 'apart'}`
              }),
          }),
          WChip({
            label: 'Totals',
            onTap: () =>
              run('readings', async () => {
                if (!held.totals) {
                  held.totals = await Health.addListener('dailyTotals', totals =>
                    app.setState(s => ({
                      totalEvents: s.totalEvents + 1,
                      totals: totalsWord(totals),
                    })),
                  )
                }
                return `day ${totalsWord(
                  await Health.getDailyTotals({ metrics: ['steps', 'distance', 'energy'] }),
                )}`
              }),
          }),
        ],
      }),

    // A row of buttons drawn as their glyphs, each with a count of its own. The
    // lines above it put the row in the lower part of a small round screen.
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

    // A ring and nothing wider: a timer moves its value between two far ends.
    ring: {
      onEnter: () => {
        clearInterval(held.ring)
        held.ring = setInterval(() => app.setState(s => ({ ringFull: !s.ringFull })), 3000)
      },
      onLeave: () => clearInterval(held.ring),
      render: ({ state }) =>
        WScreen({ body: [WProgressRing({ value: state.ringFull ? 0.9 : 0.1, label: 'ring' })] }),
    },

    motion: ({ state }) =>
      WScreen({
        title: 'motion',
        body: [
          WText(state.out.motion || '-'),
          WText(`batches ${state.batches}`),
          WChip({
            label: 'Start',
            onTap: () =>
              run('motion', async () => {
                const available = await Motion.getAvailability()
                release('motion')
                held.motion = await Motion.addListener('accelerometer', batch =>
                  app.setState(s => ({ batches: s.batches + (batch.samples.length > 0 ? 1 : 0) })),
                )
                await Motion.startUpdates({ sensor: 'accelerometer', hz: 10 })
                return `acc ${available.accelerometer} steps ${available.steps}`
              }),
          }),
          WChip({
            label: 'Stop',
            onTap: () =>
              run('motion', async () => {
                await Motion.stopUpdates({ sensor: 'accelerometer' })
                release('motion')
                return 'stopped'
              }),
          }),
        ],
      }),

    notify: {
      onEnter: () =>
        run('notify', async () => {
          release('notify')
          held.notify = await Notifications.addListener('action', event =>
            app.setState(s => ({
              actions: s.actions + 1,
              out: { ...s.out, notify: `action ${event.actionId} ${event.data.n}` },
            })),
          )
          return `permission ${(await Notifications.checkPermissions()).display}`
        }),
      render: ({ state }) =>
        WScreen({
          title: 'notify',
          body: [
            WText(state.out.notify || '-'),
            WText(`actions ${state.actions}`),
            WChip({
              label: 'Schedule',
              onTap: () =>
                run('notify', async () => {
                  const { ids } = await Notifications.schedule({
                    notifications: [
                      {
                        id: 'probe',
                        title: 'Probe',
                        body: 'Probe notification',
                        actions: [{ id: 'ack', title: 'Ack' }],
                        data: { n: 7 },
                      },
                    ],
                  })
                  return `scheduled ${ids.length}`
                }),
            }),
            // Step 32: a repeat due within 90 seconds, with one on three
            // weekdays, and what is pending.
            WChip({
              label: 'Repeat',
              onTap: () =>
                run('notify', async () => {
                  const soon = new Date(Date.now() + 90_000)
                  const time = { hour: soon.getHours(), minute: soon.getMinutes() }
                  await Notifications.schedule({
                    notifications: [
                      { id: 'daily', title: 'Daily', repeat: time },
                      {
                        id: 'days',
                        title: 'Days',
                        repeat: { hour: 12, weekdays: ['mon', 'wed', 'fri'] },
                      },
                    ],
                  })
                  return `repeats at ${time.hour}:${time.minute}`
                }),
            }),
            WChip({
              label: 'Pending',
              onTap: () =>
                run('notify', async () => {
                  const { notifications } = await Notifications.getPending()
                  const when = at => {
                    const date = new Date(at)
                    return `${date.getDay()} ${date.getHours()}:${date.getMinutes()}`
                  }
                  return (
                    notifications.map(entry => `${entry.id} ${when(entry.at)}`).join(', ') ||
                    'nothing pending'
                  )
                }),
            }),
            WChip({
              label: 'Cancel repeats',
              onTap: () =>
                run('notify', async () => {
                  await Notifications.cancel({ ids: ['daily', 'days'] })
                  return 'cancelled'
                }),
            }),
            // Step 27: a notification that opens a screen, with a button
            // that opens another and one that opens the notification's.
            WChip({
              label: 'Schedule open',
              onTap: () =>
                run('notify', async () => {
                  const { ids } = await Notifications.schedule({
                    notifications: [
                      {
                        id: 'probeopen',
                        title: 'Probe open',
                        body: 'Open notification',
                        open: { route: 'opened', params: { tag: 'tapped' } },
                        actions: [
                          {
                            id: 'go',
                            title: 'Go',
                            open: { route: 'opened', params: { tag: 'button' } },
                          },
                          { id: 'later', title: 'Later' },
                        ],
                        data: { n: 8 },
                      },
                    ],
                  })
                  return `scheduled ${ids.length}`
                }),
            }),
          ],
        }),
    },

    session: {
      onEnter: () =>
        run('session', async () => {
          release('sessionExpiring')
          release('sessionEnded')
          held.sessionExpiring = await Sessions.addListener('expiring', () =>
            app.setState(s => ({ events: `${s.events} expiring` })),
          )
          held.sessionEnded = await Sessions.addListener('ended', ended =>
            app.setState(s => ({ events: `${s.events} ended:${ended.reason}` })),
          )
          return `active ${(await Sessions.getState()).active}`
        }),
      render: ({ state }) =>
        WScreen({
          title: 'session',
          body: [
            WText(state.out.session || '-'),
            WText(`events${state.events || ' none'}`),
            WChip({
              label: 'Start',
              onTap: () =>
                run('session', async () => {
                  const started = await Sessions.start({
                    title: 'Probe',
                    endsAt: Date.now() + 20000,
                  })
                  return `active ${started.active}`
                }),
            }),
            WChip({
              label: 'End',
              onTap: () =>
                run('session', async () => {
                  await Sessions.end()
                  return `active ${(await Sessions.getState()).active}`
                }),
            }),
          ],
        }),
    },

    speech: ({ state }) =>
      WScreen({
        title: 'speech',
        body: [
          WText(state.out.speech || '-'),
          WChip({
            label: 'Avail',
            onTap: () =>
              run('speech', async () => {
                const available = await Speech.getAvailability()
                return `speech ${available.speech} sound ${available.sound}`
              }),
          }),
          WChip({
            label: 'Speak',
            onTap: () =>
              run('speech', async () => {
                const result = await Speech.speak({ text: 'Probe' })
                return `spoke ${result.completed}`
              }),
          }),
          WChip({
            label: 'Cue',
            onTap: () =>
              run('speech', async () => {
                await Speech.playCue({ cue: 'done' })
                return 'cue done'
              }),
          }),
          WChip({
            label: 'Interrupt',
            onTap: () =>
              run('speech', async () => {
                const speaking = Speech.speak({
                  text: 'This sentence is long enough to be stopped before its end by the probe.',
                })
                setTimeout(() => Speech.stop(), 700)
                const result = await speaking
                return `stopped ${!result.completed}`
              }),
          }),
        ],
      }),

    signin: ({ state }) =>
      WScreen({
        title: 'signin',
        body: [
          WText(state.out.signin || '-'),
          WChip({
            label: 'Avail',
            onTap: () =>
              run('signin', async () => {
                const a = await SignIn.getAvailability()
                const b = await Attestation.getAvailability()
                return `platform ${a.platform} password ${a.password} web ${a.web} attest ${b.supported}`
              }),
          }),
          WChip({
            label: 'Web',
            onTap: () =>
              run('signin', async () => {
                await SignIn.signInWithWeb({
                  authorizationUrl: 'https://google.com/o/oauth2/auth',
                  clientId: 'probe',
                })
                return 'web signed in'
              }),
          }),
          WChip({
            label: 'Assert',
            onTap: () =>
              run('signin', async () => {
                await Attestation.assert({ clientData: 'probe-client-data' })
                return 'asserted'
              }),
          }),
          WChip({
            label: 'Prepare',
            onTap: () =>
              run('signin', async () => {
                await Attestation.prepare({ cloudProjectNumber: '123456789012' })
                return 'prepared'
              }),
          }),
        ],
      }),

    // Lifecycle: a stack two screens deep, restored after the process ends.
    life: ({ navigate, set, state }) =>
      WScreen({
        title: 'life',
        body: [
          WText(`level 1 ${uptime()} n ${state.pings}`),
          WChip({ label: 'Deeper', onTap: () => navigate('life2') }),
          WChip({ label: 'Refresh', onTap: () => set({ pings: state.pings + 1 }) }),
        ],
      }),
    life2: ({ set, state }) =>
      WScreen({
        title: 'life2',
        body: [
          WText(`level 2 ${uptime()} n ${state.pings}`),
          WChip({ label: 'Refresh', onTap: () => set({ pings: state.pings + 1 }) }),
        ],
      }),

    // Step 38: what the widgets show, a place a widget opens, and a countdown
    // that ends while the app is closed.
    widgets: {
      render: ({ state }) =>
        WScreen({
          title: 'widgets',
          body: [
            WText(state.out.widgets || '-'),
            WChip({
              label: 'Publish',
              onTap: () =>
                run('widgets', async () => {
                  await widgets.cups.publish({ cups: 4, goal: 8 })
                  return 'published 4 of 8'
                }),
            }),
            WChip({
              label: 'Count down',
              onTap: () =>
                run('widgets', async () => {
                  await widgets.timer.publish({ endsAt: Date.now() + 45_000 })
                  return 'counting'
                }),
            }),
            WChip({
              label: 'Clear',
              onTap: () =>
                run('widgets', async () => {
                  await widgets.cups.clear()
                  await widgets.timer.clear()
                  return 'cleared'
                }),
            }),
          ],
        }),
    },

    // Open requests (step 26): reached only by a request, titled with its tag,
    // whether it opened the app, and the uptime that tells a new process.
    opened: {
      render: ({ params, state }) =>
        WScreen({
          title: 'opened',
          body: [
            WText(
              `opened ${params.tag} ${state.openedBy} ${state.openedFrom} heard ${state.heard} ${uptime()}`,
            ),
          ],
        }),
      open: raw =>
        typeof raw.tag === 'string' && /^[a-z0-9]{1,16}$/.test(raw.tag)
          ? { tag: raw.tag }
          : undefined,
    },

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
  },
})

/** Daily totals as text, with whether they count from the local midnight of the script's clock. */
function totalsWord(totals) {
  const value = metric => (totals[metric] === undefined ? '-' : totals[metric])
  const midnight = totals.from === new Date().setHours(0, 0, 0, 0) ? 'midnight' : 'off'
  return `steps ${value('steps')} distance ${value('distance')} energy ${value('energy')} from ${midnight}`
}

/** A workout state as one word: off, run or paused. */
function workoutWord(workout) {
  if (!workout.active) return 'off'
  return workout.paused ? 'paused' : 'run'
}

/** Add one word to the workout sequence. */
function note(word) {
  app.setState(s => ({ workoutSeq: s.workoutSeq ? `${s.workoutSeq},${word}` : word }))
}

/** The value at a dotted path from the global object, as `typeof` reads it. */
function typeAt(name) {
  try {
    let value = globalThis
    for (const part of name.split('.')) {
      if (value === undefined || value === null) return 'undefined'
      value = value[part]
    }
    return typeof value
  } catch (error) {
    return `throws ${(error && error.name) || 'a value'}`
  }
}

/** The checks of the engine probe: [name, outcome, expected]. */
function engineChecks() {
  const checks = []
  const check = (name, make, expected) => {
    let outcome
    try {
      outcome = String(make())
    } catch (error) {
      outcome = `throws ${(error && error.name) || 'a value'}`
    }
    checks.push([name, outcome, expected])
  }
  check('re.replace', () => '2026-12-06'.replace(/(\d+)-(\d+)-(\d+)/, '$3.$2.$1'), '06.12.2026')
  check('re.global', () => 'a1b22c333'.match(/\d+/g).join('|'), '1|22|333')
  check('re.split', () => 'a, b;c'.split(/[,;]\s*/).join('|'), 'a|b|c')
  check('re.ctor', () => new RegExp('^(?:ab)+$', 'i').test('ABab'), 'true')
  check('re.sticky', () => /a/y.test('ba'), 'false')
  check('re.groups', () => /(a)(b)?/.exec('ac').length, '3')
  check('re.search', () => 'hello'.search(/l+/), '2')
  check(
    're.lastIndex',
    () => {
      const re = /o/g
      re.test('foo')
      return re.lastIndex
    },
    '2',
  )
  const typed = [
    'Int8Array',
    'Uint8Array',
    'Uint8ClampedArray',
    'Int16Array',
    'Uint16Array',
    'Int32Array',
    'Uint32Array',
    'Float32Array',
    'Float64Array',
  ]
  check(
    'ta.types',
    () => typed.map(name => typeof globalThis[name]).join(','),
    typed.map(() => 'function').join(','),
  )
  check('ta.wrap', () => new Uint8Array([1, 2, 300])[2], '44')
  check(
    'ta.clamp',
    () => new Uint8ClampedArray([300, -5])[0] + new Uint8ClampedArray([300, -5])[1],
    '255',
  )
  check('ta.int16', () => new Int16Array([40000])[0], '-25536')
  check('ta.float32', () => new Float32Array([1.5])[0], '1.5')
  check('ta.float64', () => new Float64Array(2).length, '2')
  check('ta.buffer', () => new ArrayBuffer(8).byteLength, '8')
  check(
    'ta.view',
    () => {
      const view = new DataView(new ArrayBuffer(4))
      view.setInt16(0, -2)
      return view.getInt16(0) + ':' + view.getUint8(1)
    },
    '-2:254',
  )
  check(
    'ta.shared',
    () => {
      const buffer = new ArrayBuffer(4)
      new Uint8Array(buffer)[0] = 7
      return new Uint32Array(buffer)[0] > 0
    },
    'true',
  )
  check(
    'ta.set',
    () => {
      const target = new Uint8Array(4)
      target.set([1, 2], 1)
      return Array.prototype.join.call(target.subarray(1, 3), '')
    },
    '12',
  )
  check('num.fixed', () => (1234.5678).toFixed(2), '1234.57')
  check('num.hex', () => (255).toString(16), 'ff')
  check('json', () => JSON.stringify(JSON.parse('{"a":[1,{"b":null}]}')), '{"a":[1,{"b":null}]}')
  check('date', () => new Date(Date.UTC(2026, 11, 6)).toISOString(), '2026-12-06T00:00:00.000Z')
  check('map', () => new Map([[1, 'a']]).get(1) + new Set([1, 1, 2]).size, 'a2')
  check('symbol', () => typeof Symbol.iterator, 'symbol')
  check('array', () => [1, [2, [3]]].flat(2).includes(3), 'true')
  check('string', () => 'ab'.padStart(4, '-') + 'x'.repeat(2), '--abxx')
  check(
    'error',
    () => {
      try {
        null.x
      } catch (error) {
        return error instanceof TypeError
      }
      return false
    },
    'true',
  )
  check(
    'stack',
    () => {
      const stack = new Error('x').stack
      return typeof stack === 'string' && /:\d+/.test(stack)
    },
    'true',
  )
  check(
    'message',
    () => {
      try {
        // eslint-disable-next-line no-undef
        undefinedName
      } catch (error) {
        return error.name
      }
      return ''
    },
    'ReferenceError',
  )
  return checks
}

/** The one line the engine probe shows: how many facts and checks differ, and which. */
function engineLine() {
  const library = engineFacts[0].library
  const typeDiffs = Object.keys(library).filter(name => typeAt(name) !== library[name])
  const bad = engineChecks().filter(([, outcome, expected]) => outcome !== expected)
  return (
    `engine facts ${Object.keys(library).length} differ ${typeDiffs.length} ${typeDiffs.slice(0, 4).join(',')}; ` +
    `checks differ ${bad.length} ${bad
      .map(([name, outcome]) => `${name}=${outcome}`)
      .slice(0, 4)
      .join(',')}`
  )
}

/** Put one line of outcome on a screen. */
function show(id, text) {
  app.setState(s => ({ out: { ...s.out, [id]: text } }))
}

/** Run an async probe and show its outcome, or the code it failed with. */
function run(id, probe) {
  show(id, '...')
  return probe().then(
    text => show(id, text),
    error => {
      // The message reaches logcat (tag "wear js") in a debug build, beside the code on screen.
      console.log(`[probe] ${id}: ${codeOf(error)} ${(error && error.message) || ''}`)
      show(id, `${codeOf(error)}`)
    },
  )
}

// Every choice of a notification, from the start: a tap that launched the
// app is held until this listener is added (step 27).
// The choices heard by this process (the state is restored after the process ends).
let heardHere = 0
Notifications.addListener('action', () => app.setState({ heard: (heardHere += 1) }))
app.start()
