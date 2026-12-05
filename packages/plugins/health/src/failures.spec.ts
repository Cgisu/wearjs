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
import { FALLBACK_FAILURES } from './fallback-failures'
import { HEALTH_FAILURES } from './failures'
import { BridgeHealth, DevHealth } from './index'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})
const SCENARIOS: FailureScenario[] = [
  {
    id: 'pauseNoWorkout',
    dev: () => new DevHealth().pauseWorkout(),
    bridge: () => new BridgeHealth().pauseWorkout(),
  },
  {
    id: 'resumeNoWorkout',
    dev: () => new DevHealth().resumeWorkout(),
    bridge: () => new BridgeHealth().resumeWorkout(),
  },
]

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
  'pauseWorkoutFailed',
  'resumeWorkoutFailed',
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

  it('gives the development fallback the entries it raises, as they are in the table', () => {
    const raisedInDevelopment = Object.keys(HEALTH_FAILURES.specs).filter(id =>
      HEALTH_FAILURES.specs[id as keyof typeof HEALTH_FAILURES.specs].sites.includes('dev'),
    )
    expect(Object.keys(FALLBACK_FAILURES.specs).sort()).toEqual(raisedInDevelopment.sort())
    for (const [id, spec] of Object.entries(FALLBACK_FAILURES.specs)) {
      expect(HEALTH_FAILURES.specs[id as keyof typeof HEALTH_FAILURES.specs]).toBe(spec)
    }
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(HEALTH_FAILURES, pluginSources('health'))).toEqual([])
  })
})
