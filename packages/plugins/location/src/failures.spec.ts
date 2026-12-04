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
import { LOCATION_FAILURES } from './failures'
import { BridgeLocation, DevLocation } from './index'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})

const SCENARIOS: FailureScenario[] = [
  {
    id: 'noPermission',
    params: { method: 'getCurrentPosition' },
    dev: () => new DevLocation().getCurrentPosition(),
    bridge: () => new BridgeLocation().getCurrentPosition(),
  },
]

/** Failures a watch raises that the development fallback does not simulate. */
const NOT_SIMULATED = [
  'unsupportedMethod',
  'noScreen',
  'locationOff',
  'leftFront',
  'noPosition',
  'closing',
  'failed',
]

describe('LOCATION_FAILURES', () => {
  it('gives every failure its own message', () => {
    expect(checkTable(LOCATION_FAILURES)).toEqual([])
  })

  it('builds every failure of the JavaScript from the table or invalidArgument', () => {
    expect(checkJavaScript(__dirname)).toEqual([])
  })

  it('raises the same error in development as on a watch', async () => {
    expect(await checkBehaviour(LOCATION_FAILURES, SCENARIOS, NOT_SIMULATED)).toEqual([])
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(LOCATION_FAILURES, pluginSources('location'))).toEqual([])
  })
})
