import { resetBridge, resetPlatform } from '@wearjs/core'
import {
  checkBehaviour,
  checkJavaScript,
  checkNativeSites,
  checkTable,
  pluginSources,
  type FailureScenario,
} from '../../../../test-support/failure-contract'
import { removeFakeHosts } from '../../../../test-support/fake-host'
import { HEALTH_FAILURES } from './failures'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})
const SCENARIOS: FailureScenario[] = []

/** Failures a watch raises that the development fallback does not simulate. */
const NOT_SIMULATED = [
  'unsupportedMethod',
  'notAvailable',
  'requestPermissionsFailed',
  'noScreen',
  'startNeedsMetric',
  'stopNeedsMetric',
  'metricNotGranted',
  'metricNotInWorkout',
  'metricNeedsWorkout',
  'startUpdatesFailed',
  'readHeartRateFailed',
  'notInFront',
  'heartRateNotGranted',
  'noHeartRateSensor',
  'dailyNeedsMetrics',
  'dailyNotGranted',
  'dailyFailed',
  'startWorkoutNeedsActivity',
  'workoutNoPermission',
  'workoutNotBegun',
  'activityNotSupported',
  'startWorkoutFailed',
  'endWorkoutFailed',
]

describe('HEALTH_FAILURES', () => {
  it('gives every failure its own message', () => {
    expect(checkTable(HEALTH_FAILURES)).toEqual([])
  })

  it('builds every failure of the JavaScript from the table or invalidArgument', () => {
    expect(checkJavaScript(__dirname)).toEqual([])
  })

  it('raises the same error in development as on a watch', async () => {
    expect(await checkBehaviour(HEALTH_FAILURES, SCENARIOS, NOT_SIMULATED)).toEqual([])
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(HEALTH_FAILURES, pluginSources('health'))).toEqual([])
  })
})
