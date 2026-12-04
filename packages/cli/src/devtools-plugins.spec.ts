import * as path from 'path'
import { BUILTIN_PLUGINS, pluginCapability, pluginSlug } from './plugins/builtin'
import { capabilitySetting } from './platforms/shell-constants'

/**
 * The built-in plugins as the developer tools see them in a development
 * build: each describes itself with the capability the CLI gives it, so the
 * tools' DISABLED answer names the same setting as the shells' generated map,
 * and NOT_IMPLEMENTED, which a shell never answers for a built-in plugin, is
 * refused.
 */
const root = path.resolve(__dirname, '../../..')

interface AnyEvent {
  type: string
  [key: string]: any
}

describe('the built-in plugins described to the developer tools', () => {
  let events: AnyEvent[] = []
  let send: (command: object) => void = () => undefined
  let failures: Record<string, { error(id: string, params: object): Error }> = {}

  const g = globalThis as { __WEAR_DEV__?: boolean; __WEAR_DEVTOOLS__?: unknown }

  beforeAll(() => {
    // A development build: the plugins describe themselves at load, and the
    // runtime publishes events while the flag is on.
    g.__WEAR_DEV__ = true
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const core = require('@wearjs/core')
      core.setPlatform('dev')
      failures = { Ui: core.BRIDGE_FAILURES }
      for (const plugin of BUILTIN_PLUGINS) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require(path.join(root, 'packages', 'plugins', pluginSlug(plugin), 'src'))
      }
      const hook = g.__WEAR_DEVTOOLS__ as {
        subscribe(listener: (event: AnyEvent) => void): () => void
        send(command: object): void
      }
      hook.subscribe(event => events.push(event))
      send = command => hook.send(command)
    })
  })

  afterAll(() => {
    delete g.__WEAR_DEV__
    events = []
  })

  it('describe every built-in plugin with its capability', () => {
    send({ type: 'requestFailures' })
    const tables = events.find(event => event.type === 'failureTables')
    const described = Object.fromEntries(
      (tables?.tables ?? []).map((table: AnyEvent) => [table.plugin, table.capability]),
    )
    expect(described).toEqual(
      Object.fromEntries(
        BUILTIN_PLUGINS.map(plugin => [plugin.descriptor.name, pluginCapability(plugin)]),
      ),
    )
  })

  it.each(BUILTIN_PLUGINS.map(plugin => [plugin.descriptor.name] as const))(
    '%s: NOT_IMPLEMENTED is refused, since a shell has its handler',
    name => {
      send({
        type: 'setPluginAnswer',
        plugin: name,
        method: 'anything',
        answer: { kind: 'shellFailure', failure: 'notImplemented', params: { platform: 'wearos' } },
      })
      expect(events.filter(event => event.type === 'pluginAnswers').pop()?.refused).toBe(
        `${name} is a built-in plugin: a shell answers its calls with its handler or with DISABLED, never with NOT_IMPLEMENTED.`,
      )
    },
  )

  it.each(BUILTIN_PLUGINS.map(plugin => [plugin.descriptor.name, plugin] as const))(
    '%s: the DISABLED answer has the message of the shell',
    (name, plugin) => {
      send({
        type: 'setPluginAnswer',
        plugin: name,
        method: 'anything',
        answer: { kind: 'shellFailure', failure: 'disabled' },
      })
      const answers = events.filter(event => event.type === 'pluginAnswers').pop()
      expect(answers?.refused).toBeUndefined()
      expect(answers?.answers.find((rule: AnyEvent) => rule.plugin === name)?.message).toBe(
        failures.Ui.error('disabled', {
          plugin: name,
          setting: capabilitySetting(pluginCapability(plugin)),
        }).message,
      )
    },
  )
})
