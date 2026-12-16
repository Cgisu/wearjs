// The app of step 36 of the Wear OS emulator check, built with
// `wearos.targetSdkVersion` 35 and `capabilities.health`: the heart-rate
// permission's state (Perms), a request for it (Ask) and one reading (Rate),
// each shown as the first line, as the probe app's health screen does.
import { defineApp, WChip, WScreen, WText } from '@wearjs/ui'
import { Health } from '@wearjs/plugin-health'

const codeOf = error => (error && error.code) || `ERR ${(error && error.message) || error}`

/** Shows `...`, then the text `probe` resolves or the code it failed with. */
const run = probe => {
  app.setState({ out: '...' })
  probe().then(
    text => app.setState({ out: text }),
    error => {
      console.log(`[heart] ${codeOf(error)} ${(error && error.message) || ''}`)
      app.setState({ out: codeOf(error) })
    },
  )
}

const app = defineApp({
  state: { out: '-' },
  screens: {
    home: ({ state }) =>
      WScreen({
        title: 'Pulse',
        body: [
          WText(state.out, { key: 'out' }),
          WChip({
            label: 'Perms',
            onTap: () => run(async () => `hr ${(await Health.checkPermissions()).heartRate}`),
          }),
          WChip({
            label: 'Ask',
            onTap: () =>
              run(async () => {
                const status = await Health.requestPermissions({ read: ['heartRate'] })
                return `asked ${status.heartRate}`
              }),
          }),
          WChip({
            label: 'Rate',
            onTap: () =>
              run(async () => {
                const reading = await Health.readHeartRate()
                return reading ? `rate ${reading.bpm} ${reading.source}` : 'rate none'
              }),
          }),
        ],
      }),
  },
})

app.start()
