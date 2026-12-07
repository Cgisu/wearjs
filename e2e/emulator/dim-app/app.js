// The always-on step's app (step 25 of the emulator and the simulator checks):
// the hooks print what they receive, the screen says whether it is dimmed and
// how often onDim said it is drawn, and three nodes carry the dimmed hints the
// renderers apply.
import { defineApp, WButton, WCard, WMetric, WScreen, WText } from '@wearjs/ui'

const app = defineApp({
  state: { dimmed: false, updates: '', dims: 0, wakes: 0 },
  onDim: ({ state, set, phase }, details) => {
    console.log(
      `[dim] onDim ${details.updates} burnIn=${details.burnIn} lowBit=${details.lowBit} phase=${phase}`,
    )
    set({ dimmed: true, updates: details.updates, dims: state.dims + 1 })
  },
  onWake: ({ state, set, phase }) => {
    console.log(`[dim] onWake phase=${phase}`)
    set({ dimmed: false, wakes: state.wakes + 1 })
  },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Dim',
        body: [
          WText(state.dimmed ? `Screen dimmed ${state.updates}` : 'Screen on', { key: 'state' }),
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
