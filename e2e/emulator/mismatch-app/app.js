// The app of the emulator check's mismatch step (e2e/emulator/wearos.mjs). It
// sends one render of another schema version than the shell's, then one
// plugin call, and logs what became of each. It draws nothing itself: the
// shell shows its mismatch screen.
import { getBridge } from '@wearjs/core'
import { SCHEMA_VERSION } from '@wearjs/ui'
import { Storage } from '@wearjs/plugin-storage'

const within = (promise, ms) =>
  Promise.race([
    promise.then(
      () => 'answered',
      error => `rejected ${error.code}`,
    ),
    new Promise(resolve => setTimeout(() => resolve('unanswered'), ms)),
  ])

const render = {
  version: SCHEMA_VERSION + 1,
  screen: { type: 'screen', title: 'other schema', body: [] },
  canGoBack: false,
  renderId: 1,
  depth: 0,
}

within(getBridge().call('Ui', 'render', render), 1000)
  .then(outcome => {
    console.log(`[mismatch] render ${outcome}`)
    return within(Storage.get({ key: 'after' }), 1000)
  })
  .then(outcome => console.log(`[mismatch] after ${outcome}`))
