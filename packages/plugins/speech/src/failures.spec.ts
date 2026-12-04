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
import { SPEECH_FAILURES } from './failures'
import { BridgeSpeech, DevSpeech } from './index'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})

const SCENARIOS: FailureScenario[] = [
  {
    id: 'noEngine',
    dev: () => {
      const dev = new DevSpeech()
      dev.availability = { speech: false, sound: true }
      return dev.speak({ text: 'Go' })
    },
    bridge: () => new BridgeSpeech().speak({ text: 'Go' }),
  },
  {
    id: 'noOutput',
    dev: () => {
      const dev = new DevSpeech()
      dev.availability = { speech: true, sound: false }
      return dev.speak({ text: 'Go' })
    },
    bridge: () => new BridgeSpeech().speak({ text: 'Go' }),
  },
  {
    // A cue is played as tones: the bridge method is playTones.
    id: 'cueNoOutput',
    params: { method: 'playTones' },
    dev: () => {
      const dev = new DevSpeech()
      dev.availability = { speech: true, sound: false }
      return dev.playCue({ cue: 'start' })
    },
    bridge: () => new BridgeSpeech().playCue({ cue: 'start' }),
  },
]

/** Failures a watch raises that the development fallback does not simulate. */
const NOT_SIMULATED = ['unsupportedMethod', 'noVoice', 'notReady', 'badText', 'badTones', 'closing']

describe('SPEECH_FAILURES', () => {
  it('gives every failure its own message', () => {
    expect(checkTable(SPEECH_FAILURES)).toEqual([])
  })

  it('builds every failure of the JavaScript from the table or invalidArgument', () => {
    expect(checkJavaScript(__dirname)).toEqual([])
  })

  it('raises the same error in development as on a watch', async () => {
    expect(await checkBehaviour(SPEECH_FAILURES, SCENARIOS, NOT_SIMULATED)).toEqual([])
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(SPEECH_FAILURES, pluginSources('speech'))).toEqual([])
  })
})
