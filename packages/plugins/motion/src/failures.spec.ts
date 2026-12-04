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
import { MOTION_FAILURES } from './failures'
import { BridgeMotion, DevMotion } from './index'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})

const SCENARIOS: FailureScenario[] = [
  {
    id: 'noSensor',
    params: { sensor: 'altitude' },
    dev: () => {
      const dev = new DevMotion()
      dev.available.altitude = false
      return dev.startUpdates({ sensor: 'altitude' })
    },
    bridge: () => new BridgeMotion().startUpdates({ sensor: 'altitude' }),
  },
]

/** Failures a watch raises that the development fallback does not simulate. */
const NOT_SIMULATED = [
  'unsupportedMethod',
  'noScreen',
  'noPermission',
  'startUnknownSensor',
  'startNeedsSensor',
  'stopUnknownSensor',
  'stopNeedsSensor',
  'closing',
]

describe('MOTION_FAILURES', () => {
  it('gives every failure its own message', () => {
    expect(checkTable(MOTION_FAILURES)).toEqual([])
  })

  it('builds every failure of the JavaScript from the table or invalidArgument', () => {
    expect(checkJavaScript(__dirname)).toEqual([])
  })

  it('raises the same error in development as on a watch', async () => {
    expect(await checkBehaviour(MOTION_FAILURES, SCENARIOS, NOT_SIMULATED)).toEqual([])
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(MOTION_FAILURES, pluginSources('motion'))).toEqual([])
  })
})
