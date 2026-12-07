import { scenario, ok, fail } from '@wearjs/testing'
import { HEALTH_FAILURES } from '@wearjs/plugin-health/failures'

// Wear OS reads the sensor only while the app is in front; the shell answers
// with this entry of the plugin's failure table otherwise. Today then shows
// no reading and says when one comes.
export default scenario({
  name: 'Today without a heart-rate reading',
  platforms: ['wearos'],
  plugins: {
    'Storage.get': ok({ value: null }),
    'SecureStorage.get': ok({ value: null }),
    'Speech.getAvailability': ok({ speech: true, sound: true }),
    'Sessions.getState': ok({ active: false }),
    'Health.checkPermissions': ok({ heartRate: 'granted', steps: 'granted' }),
    'Health.readHeartRate': fail(HEALTH_FAILURES, 'notInFront'),
  },
  steps: [
    async t => {
      t.equal(t.get('metric', 'Heart rate').value, '--')
      t.expect(
        t.text().indexOf('Heart rate shows after your first run.') >= 0,
        'the note under the heart rate',
      )
    },
    async t => {
      // The wrist goes down: the reading is drawn as a placeholder, and back in
      // front Today reads it again.
      t.equal(t.get('metric', 'Heart rate').dimmed, 'placeholder')
      await t.phase('active')
      await t.dim()
      await t.wake()
      t.equal(t.calls('Health.readHeartRate').length, 2)
    },
  ],
})
