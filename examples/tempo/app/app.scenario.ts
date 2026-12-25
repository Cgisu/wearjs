import { scenario, ok, type TreeNode } from '@wearjs/testing'

/** The list that has a row `id`. */
const listWith =
  (id: string) =>
  (node: TreeNode): boolean =>
    (node.items as { id: string }[]).some(item => item.id === id)

// npm test runs this file with wear test: the app on Node, as the watch
// engines run it, once for each platform.
export default scenario({
  name: 'a coached run, from Today to the summary and back',
  plugins: {
    'Storage.get': ok({ value: null }),
    'Storage.set': ok(),
    'SecureStorage.get': ok({ value: null }),
    'Speech.getAvailability': ok({ speech: true, sound: true }),
    'Speech.speak': ok({ completed: true }),
    'Speech.stop': ok(),
    'Speech.playTones': ok(),
    'Sessions.getState': ok({ active: false }),
    // Wear OS only: the watchOS plugin answers the permission check itself.
    'Health.checkPermissions': ok({ heartRate: 'granted', steps: 'granted' }),
    'Health.requestPermissions': ok({ granted: ['heartRate', 'steps'], daily: [] }),
    'Health.readHeartRate': ok({
      reading: { bpm: 64, timestamp: 1767225600000, source: 'measured' },
    }),
    'Health.startWorkout': ok(),
    'Health.startUpdates': ok(),
    'Health.stopUpdates': ok(),
    'Health.endWorkout': ok(),
    'Haptics.play': ok(),
  },
  steps: [
    async t => {
      t.equal(t.screen().title, 'Tempo')
      t.equal(t.get('progressRing').label, '0%')
      await t.select(t.get('list', listWith('easy')), 'easy')
      t.equal(t.screen().title, 'Easy run')
      await t.tap(t.get('button', 'Start'))
      t.equal(t.screen().title, 'Run')
      t.equal(t.calls('Health.startWorkout')[0].args, { activity: 'running' })

      // 1500 steps at the 1 m stride, five minutes in: one lap of 1 km.
      await t.event('Health', 'sample', {
        metric: 'steps',
        value: 1500,
        timestamp: t.now() + 300000,
      })
      await t.event('Health', 'sample', { metric: 'heartRate', value: 150, timestamp: t.now() })
      t.equal(t.get('metric', 'Heart rate').value, '150')
      await t.tap(t.get('button', 'Lap'))
      await t.tap(t.get('button', 'End run'))

      t.equal(t.screen().title, 'Done')
      t.equal(t.get('metric', 'Distance').value, '1.50')
      // A run shorter than a minute is not saved to Health.
      t.equal(t.calls('Health.endWorkout')[0].args, { save: false })
      await t.back()
      t.equal(t.screen().title, 'Tempo')
      t.equal(t.get('progressRing').label, '30%')

      await t.select(t.get('list', listWith('settings')), 'settings')
      await t.select(t.get('list', listWith('privacy')), 'privacy')
      t.equal(t.screen().title, 'Privacy')
      t.equal(t.fetches(), [])
    },
  ],
})
