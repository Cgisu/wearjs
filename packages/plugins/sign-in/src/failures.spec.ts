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
import { SIGN_IN_FAILURES } from './failures'
import { BridgeSignIn, DevSignIn } from './index'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})

const WEB = {
  authorizationUrl: 'https://auth.example.com/authorize',
  clientId: 'watch-app',
  callbackScheme: 'com.example.app',
}

const SCENARIOS: FailureScenario[] = [
  {
    id: 'cancelled',
    params: { method: 'signInWithWeb' },
    dev: () => {
      const dev = new DevSignIn()
      dev.nextFailure = 'cancelled'
      return dev.signInWithWeb(WEB)
    },
    bridge: () => new BridgeSignIn().signInWithWeb(WEB),
  },
  {
    id: 'noCredential',
    params: { method: 'signInWithPassword' },
    dev: () => {
      const dev = new DevSignIn()
      dev.passwordResult = null
      return dev.signInWithPassword()
    },
    bridge: () => new BridgeSignIn().signInWithPassword(),
  },
  {
    id: 'notSetUp',
    params: { method: 'signInWithPlatform' },
    dev: () => {
      const dev = new DevSignIn()
      dev.nextFailure = 'notSetUp'
      return dev.signInWithPlatform()
    },
    bridge: () => new BridgeSignIn().signInWithPlatform(),
  },
  {
    id: 'phoneUnreachable',
    params: { method: 'signInWithWeb' },
    dev: () => {
      const dev = new DevSignIn()
      dev.nextFailure = 'phoneUnreachable'
      return dev.signInWithWeb(WEB)
    },
    bridge: () => new BridgeSignIn().signInWithWeb(WEB),
  },
]

/** Failures a watch raises that the development fallback does not simulate. */
const NOT_SIMULATED = [
  'unsupportedMethod',
  'inProgress',
  'invalidArguments',
  'errorCode',
  'noProvider',
  'interrupted',
  'unexpectedCredential',
  'closing',
  'failed',
  'needsGoogleServerClientId',
  'needsCallbackScheme',
  'passwordNotOnWatchos',
  'credentialStateNotOnWearos',
  'noIdentityToken',
  'noSubject',
  'webError',
  'stateMismatch',
  'noCode',
  'pageNotOpened',
  'noRandom',
  'phoneUnsupported',
  'urlNotAllowed',
  'hostNotAllowed',
]

describe('SIGN_IN_FAILURES', () => {
  it('gives every failure its own message', () => {
    expect(checkTable(SIGN_IN_FAILURES)).toEqual([])
  })

  it('builds every failure of the JavaScript from the table or invalidArgument', () => {
    expect(checkJavaScript(__dirname)).toEqual([])
  })

  it('raises the same error in development as on a watch', async () => {
    expect(await checkBehaviour(SIGN_IN_FAILURES, SCENARIOS, NOT_SIMULATED)).toEqual([])
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(SIGN_IN_FAILURES, pluginSources('sign-in'))).toEqual([])
  })
})
