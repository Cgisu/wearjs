// The probe app of the watchOS simulator check (e2e/simulator/watchos.mjs).
// Each screen exercises one part of the runtime and shows the outcome as short
// text: counts and states. The check reads the text through the accessibility
// tree and taps the chips by their labels.
import { defineApp, WScreen, WText, WList, WChip, WButton } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'

const bootedAt = Date.now()
const uptime = () => `up ${Math.floor((Date.now() - bootedAt) / 1000)}s`

const PROBES = ['entries', 'keys', 'life']

/** The rows of the keys probe before anything is inserted. */
const KEY_ROWS = Array.from({ length: 12 }, (_, i) => `r${String(i + 1).padStart(2, '0')}`)

const app = defineApp({
  restore: true,
  state: {
    out: '-',
    pings: 0,
    keyRows: KEY_ROWS,
    keyTaps: {},
    openedBy: '',
  },
  // How the last open request came: it opened the app, or the app ran.
  onOpen: (request, { set }) => set({ openedBy: request.launch ? 'launch' : 'running' }),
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

    // Open requests (step 26): reached only by a request, titled with its tag
    // and whether it opened the app.
    opened: {
      render: ({ params, state }) =>
        WScreen({
          title: 'opened',
          body: [WText(`opened ${params.tag} ${state.openedBy} ${uptime()}`)],
        }),
      open: raw =>
        typeof raw.tag === 'string' && /^[a-z0-9]{1,16}$/.test(raw.tag)
          ? { tag: raw.tag }
          : undefined,
    },
  },
})

app.start()
