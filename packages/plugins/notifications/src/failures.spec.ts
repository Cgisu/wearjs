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
import { NOTIFICATIONS_FAILURES } from './failures'
import { BridgeNotifications, DevNotifications, MAX_PENDING } from './index'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})

const many = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `n${from + i}`, title: 't', at: 10 }))

const SCENARIOS: FailureScenario[] = [
  {
    id: 'pendingLimit',
    dev: async () => {
      const dev = new DevNotifications(() => 0)
      await dev.schedule({ notifications: many(0, MAX_PENDING) })
      return dev.schedule({ notifications: many(MAX_PENDING, 1) })
    },
    bridge: () => new BridgeNotifications().schedule({ notifications: many(MAX_PENDING, 1) }),
  },
]

/** Failures a watch raises that the development fallback does not simulate. */
const NOT_SIMULATED = [
  'unsupportedMethod',
  'pushDisabled',
  'requestPermissionsFailed',
  'noScreen',
  'needsIdAndTitle',
  'scheduleFailed',
  'pushFailed',
  'pushTimeout',
  'failed',
]

describe('NOTIFICATIONS_FAILURES', () => {
  it('gives every failure its own message', () => {
    expect(checkTable(NOTIFICATIONS_FAILURES)).toEqual([])
  })

  it('builds every failure of the JavaScript from the table or invalidArgument', () => {
    expect(checkJavaScript(__dirname)).toEqual([])
  })

  it('raises the same error in development as on a watch', async () => {
    expect(await checkBehaviour(NOTIFICATIONS_FAILURES, SCENARIOS, NOT_SIMULATED)).toEqual([])
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(NOTIFICATIONS_FAILURES, pluginSources('notifications'))).toEqual([])
  })
})
