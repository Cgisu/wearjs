// The always-on steps' app (steps 25 and 35 of the emulator check, step 25 of
// the simulator check): the hooks print what they receive, the screen says
// whether it is dimmed and how often onDim said it is drawn, and three nodes
// carry the dimmed hints the renderers apply. While dimmed a timer counts the
// seconds into the state, so a step can tell a render drawn at once from one
// held until the system's next update of the dimmed screen.
import { defineApp, WButton, WCard, WMetric, WScreen, WText } from '@wearjs/ui'

let counting

const app = defineApp({
  state: { dimmed: false, updates: '', dims: 0, wakes: 0, ticks: 0 },
  onDim: ({ state, set, phase }, details) => {
    console.log(
      `[dim] onDim ${details.updates} burnIn=${details.burnIn} lowBit=${details.lowBit} phase=${phase}`,
    )
    set({ dimmed: true, updates: details.updates, dims: state.dims + 1, ticks: 0 })
    clearInterval(counting)
    counting = setInterval(() => app.setState(s => ({ ticks: s.ticks + 1 })), 1000)
  },
  onWake: ({ state, set, phase }) => {
    clearInterval(counting)
    console.log(`[dim] onWake phase=${phase} ticks=${state.ticks}`)
    set({ dimmed: false, wakes: state.wakes + 1 })
  },
  onPause: ({ phase }) => console.log(`[dim] onPause phase=${phase}`),
  onResume: ({ phase }) => console.log(`[dim] onResume phase=${phase}`),
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Dim',
        body: [
          WText(
            state.dimmed ? `Screen dimmed ${state.updates} ticks ${state.ticks}` : 'Screen on',
            { key: 'state' },
          ),
          WMetric({
            label: 'Pace',
            value: '5:12',
            unit: '/km',
            dimmed: 'placeholder',
            key: 'pace',
          }),
          WText('Balance 1200', { dimmed: 'hide', key: 'balance' }),
          WCard({ body: [WText(`dims ${state.dims} wakes ${state.wakes}`)] }),
          WButton({ label: 'Stop', role: 'primary', onTap: () => undefined }),
        ],
      }),
  },
})

app.start()
