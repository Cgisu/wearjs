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
import { SESSIONS_FAILURES } from './failures'
import { BridgeSessions, DevSessions } from './index'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})

const SCENARIOS: FailureScenario[] = [
  {
    id: 'alreadyRunning',
    dev: async () => {
      const dev = new DevSessions()
      await dev.start({ title: 'Run' })
      return dev.start({ title: 'Run' })
    },
    bridge: () => new BridgeSessions().start({ title: 'Run' }),
  },
  {
    id: 'noSession',
    dev: () => new DevSessions().update({ title: 'Run' }),
    bridge: () => new BridgeSessions().update({ title: 'Run' }),
  },
]

/** Failures a watch raises that the development fallback does not simulate. */
const NOT_SIMULATED = [
  'unsupportedMethod',
  'notInFront',
  'needsTitleAndEnd',
  'startFailed',
  'updateNotValid',
]

describe('SESSIONS_FAILURES', () => {
  it('gives every failure its own message', () => {
    expect(checkTable(SESSIONS_FAILURES)).toEqual([])
  })

  it('builds every failure of the JavaScript from the table or invalidArgument', () => {
    expect(checkJavaScript(__dirname)).toEqual([])
  })

  it('raises the same error in development as on a watch', async () => {
    expect(await checkBehaviour(SESSIONS_FAILURES, SCENARIOS, NOT_SIMULATED)).toEqual([])
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(SESSIONS_FAILURES, pluginSources('sessions'))).toEqual([])
  })
})
