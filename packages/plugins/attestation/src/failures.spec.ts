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
import { ATTESTATION_FAILURES } from './failures'
import { BridgeAttestation, DevAttestation, type AttestationFailure } from './index'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})

const prepare = (failure: AttestationFailure): FailureScenario => ({
  id: failure,
  params: { method: 'prepare' },
  dev: () => {
    const dev = new DevAttestation()
    dev.nextFailure = failure
    return dev.prepare({ cloudProjectNumber: '123' })
  },
  bridge: () => new BridgeAttestation().prepare({ cloudProjectNumber: '123' }),
})

const SCENARIOS: FailureScenario[] = [
  ...(
    [
      'notSupported',
      'invalidKey',
      'unreachable',
      'tooManyRequests',
      'playStore',
      'playServices',
      'projectNumber',
      'appNotRecognized',
      'invalidArguments',
      'cancelled',
    ] as const
  ).map(prepare),
  {
    id: 'notOnWearos',
    params: { method: 'createKey' },
    dev: () => {
      const dev = new DevAttestation()
      dev.platform = 'google'
      return dev.createKey()
    },
    bridge: () => new BridgeAttestation().createKey(),
  },
  {
    id: 'notPrepared',
    dev: () => {
      const dev = new DevAttestation()
      dev.platform = 'google'
      return dev.assert({ clientData: 'x' })
    },
    bridge: () => new BridgeAttestation().assert({ clientData: 'x' }),
  },
]

/** Failures a watch raises that the development fallback does not simulate. */
const NOT_SIMULATED = ['unsupportedMethod', 'closing', 'errorCode', 'unknownError']

describe('ATTESTATION_FAILURES', () => {
  it('gives every failure its own message', () => {
    expect(checkTable(ATTESTATION_FAILURES)).toEqual([])
  })

  it('builds every failure of the JavaScript from the table or invalidArgument', () => {
    expect(checkJavaScript(__dirname)).toEqual([])
  })

  it('raises the same error in development as on a watch', async () => {
    expect(await checkBehaviour(ATTESTATION_FAILURES, SCENARIOS, NOT_SIMULATED)).toEqual([])
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(ATTESTATION_FAILURES, pluginSources('attestation'))).toEqual([])
  })
})
