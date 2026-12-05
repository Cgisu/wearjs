import { scenario, ok, fail } from '@wearjs/testing'
import { HAPTICS_FAILURES } from '@wearjs/plugin-haptics/failures'

// npm test runs this file with wear test: the app on Node, as the watch
// engines run it, once for each platform.
export default scenario({
  name: 'a finished workout is saved, also when the haptic fails',
  plugins: {
    'Storage.get': ok({ value: '["run"]' }),
    'Storage.set': ok(),
    'Haptics.play': fail(HAPTICS_FAILURES, 'unsupportedMethod'),
  },
  steps: [
    async t => {
      t.equal(t.screen().title, 'Workouts')
      t.equal(t.get('metric', 'Done').value, '1')
      await t.select(t.get('list'), 'swim')
      t.equal(t.screen().title, 'Pool Swim')
      await t.tap(t.get('button', 'Finish'))
      t.equal(t.depth(), 0)
      t.equal(t.get('metric', 'Done').value, '2')
      const saved = t.calls('Storage.set')
      t.equal(saved[saved.length - 1].args, { key: 'workouts.done', value: '["run","swim"]' })
      t.equal(t.calls('Haptics.play')[0].args, { type: 'success' })
    },
    async t => {
      // The toggle hides the details of each row.
      t.equal(t.get('list').items[0].detail !== undefined, true)
      await t.change(t.get('toggle', 'Show details'), 'false')
      t.equal(t.get('list').items[0].detail, undefined)
    },
  ],
})
