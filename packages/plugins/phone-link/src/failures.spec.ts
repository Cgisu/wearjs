import * as fs from 'fs'
import * as path from 'path'
import { BRIDGE_ERROR_CODES, resetBridge, resetPlatform } from '@wearjs/core'
import {
  checkBehaviour,
  checkJavaScript,
  checkNativeSites,
  checkTable,
  pluginSources,
  type FailureScenario,
} from '../../../../test-support/failure-contract'
import { removeFakeHosts } from '../../../../test-support/fake-host'
import { PHONE_LINK_FAILURES } from './failures'
import { BridgePhoneLink, DevPhoneLink } from './index'

afterEach(() => {
  resetBridge()
  resetPlatform()
  removeFakeHosts()
})

const SCENARIOS: FailureScenario[] = [
  {
    id: 'unreachable',
    dev: () => new DevPhoneLink().send({ message: { kind: 'ping' } }),
    bridge: () => new BridgePhoneLink().send({ message: { kind: 'ping' } }),
  },
]

/** Failures a watch raises that the development fallback does not simulate. */
const NOT_SIMULATED = [
  'unsupportedMethod',
  'notAvailable',
  'notAnObject',
  'tooLarge',
  'sendFailed',
  'updateContextFailed',
  'transferFailed',
]

describe('PHONE_LINK_FAILURES', () => {
  it('gives every failure its own message', () => {
    expect(checkTable(PHONE_LINK_FAILURES)).toEqual([])
  })

  it('builds every failure of the JavaScript from the table or invalidArgument', () => {
    expect(checkJavaScript(__dirname)).toEqual([])
  })

  it('raises the same error in development as on a watch', async () => {
    expect(await checkBehaviour(PHONE_LINK_FAILURES, SCENARIOS, NOT_SIMULATED)).toEqual([])
  })

  it('matches the failure sites of the native sources', () => {
    expect(checkNativeSites(PHONE_LINK_FAILURES, pluginSources('phone-link'))).toEqual([])
  })

  it('has phone sides whose codes are bridge codes', () => {
    const native = path.join(__dirname, '..', 'native')
    const swift = fs.readFileSync(path.join(native, 'ios', 'WearPhoneLink.swift'), 'utf8')
    const cases = [...swift.matchAll(/^ {4}case (\w+) = "([A-Z_]+)"$/gm)]
    expect(cases.length).toBeGreaterThan(0)
    for (const [, name, code] of cases) {
      expect(BRIDGE_ERROR_CODES).toContain(code)
      expect(name).toBe(
        code.toLowerCase().replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()),
      )
    }
    const kotlin = fs.readFileSync(path.join(native, 'android', 'WearPhoneLinkRules.kt'), 'utf8')
    const names =
      /^enum class WearErrorCode \{ ([A-Z_, ]+) \}$/m.exec(kotlin)?.[1].split(', ') ?? []
    expect(names.length).toBeGreaterThan(0)
    for (const name of names) expect(BRIDGE_ERROR_CODES).toContain(name)
  })
})
