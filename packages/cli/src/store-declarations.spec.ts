import * as fs from 'fs'
import * as path from 'path'
import type { WearConfig } from './config'
import type { When } from './plugins/descriptor'
import {
  BUILTIN_CAPABILITIES,
  BUILTIN_PLUGINS,
  pluginCapability,
  pluginSlug,
} from './plugins/builtin'
import {
  BACKGROUND_MODES,
  DATA_KINDS,
  FOREGROUND_SERVICE_TYPES,
  PURPOSE_STRING_KEYS,
  reviewStoreDeclarations,
} from './commands/store-declarations'

const ROOT = path.resolve(__dirname, '../../..')

interface Descriptor {
  watchos?: {
    infoPlist?: { key: string; value: unknown }[]
    backgroundModes?: { mode: unknown; when?: When }[]
  }
  wearos?: { components?: { foregroundServiceType?: string }[] }
}

/** Each built-in plugin's `wear-plugin.json`, by the plugin's own capability. */
const descriptors = (): [string, Descriptor][] =>
  BUILTIN_PLUGINS.map(plugin => [
    pluginCapability(plugin),
    JSON.parse(
      fs.readFileSync(
        path.join(ROOT, 'packages', 'plugins', pluginSlug(plugin), 'wear-plugin.json'),
        'utf8',
      ),
    ) as Descriptor,
  ])

const config = (watchos: WearConfig['watchos'] = {}): WearConfig => ({
  appId: 'com.example.app',
  appName: 'App',
  appDir: 'app',
  watchos,
})

const ids = (on: string[], watchos?: WearConfig['watchos']): string[] =>
  reviewStoreDeclarations(config(watchos), Object.fromEntries(on.map(key => [key, true]))).map(
    finding => finding.id,
  )

describe('the store declaration tables', () => {
  it('name real capabilities', () => {
    const keys = new Set<string>(BUILTIN_CAPABILITIES.map(capability => capability.key))
    for (const table of [
      PURPOSE_STRING_KEYS,
      BACKGROUND_MODES,
      FOREGROUND_SERVICE_TYPES,
      DATA_KINDS,
    ]) {
      expect(Object.keys(table).filter(key => !keys.has(key))).toEqual([])
    }
  })

  it('match the purpose strings the plugin descriptors add to the watchOS Info.plist', () => {
    const found = Object.fromEntries(
      descriptors().flatMap(([capability, descriptor]) => {
        const keys = (descriptor.watchos?.infoPlist ?? []).flatMap(({ key, value }) => {
          const reference = (value as { config?: string }).config
          return key.endsWith('UsageDescription') && reference?.startsWith('watchos.')
            ? [reference.slice('watchos.'.length)]
            : []
        })
        return keys.length > 0 ? [[capability, keys]] : []
      }),
    )
    expect(PURPOSE_STRING_KEYS).toEqual(found)
  })

  it('match the background modes the plugin descriptors add to the watchOS app', () => {
    const leaves = (when: When): string[] =>
      'any' in when
        ? when.any.flatMap(leaves)
        : 'platformCapability' in when
          ? [when.platformCapability]
          : []
    const found = Object.fromEntries(
      descriptors().flatMap(([capability, descriptor]) => {
        const modes = descriptor.watchos?.backgroundModes ?? []
        return modes.length === 0
          ? []
          : [
              [
                capability,
                modes.map(({ mode, when }) =>
                  typeof mode === 'string'
                    ? when === undefined
                      ? { mode }
                      : { mode, whenAnyOn: leaves(when) }
                    : { config: (mode as { config: string }).config.replace(/^watchos\./, '') },
                ),
              ],
            ]
      }),
    )
    expect(BACKGROUND_MODES).toEqual(found)
  })

  it('match the foreground service types the plugin descriptors add to the Wear OS app', () => {
    const found = Object.fromEntries(
      descriptors().flatMap(([capability, descriptor]) =>
        (descriptor.wearos?.components ?? []).flatMap(component =>
          component.foregroundServiceType === undefined
            ? []
            : [[capability, component.foregroundServiceType]],
        ),
      ),
    )
    expect(FOREGROUND_SERVICE_TYPES).toEqual(found)
  })
})

describe('reviewStoreDeclarations', () => {
  it('has no finding for capabilities that add nothing a store asks about', () => {
    expect(ids(['haptics', 'storage', 'secureStorage', 'speech', 'buttons', 'phoneLink'])).toEqual(
      [],
    )
    expect(ids([])).toEqual([])
  })

  it('raises one note for each kind a capability calls for', () => {
    expect(ids(['health'])).toEqual([
      'store-usage-strings',
      'store-background-modes',
      'store-foreground-services',
      'health-store-declarations',
      'store-data-declarations',
    ])
    expect(ids(['location'])).toEqual([
      'store-usage-strings',
      'location-store-declarations',
      'store-data-declarations',
    ])
    expect(ids(['motion'])).toEqual(['store-usage-strings', 'store-data-declarations'])
    expect(ids(['sessions'])).toEqual(['store-background-modes', 'store-foreground-services'])
    expect(ids(['push'])).toEqual(['store-data-declarations'])
    expect(ids(['signIn'])).toEqual(['store-data-declarations'])
    expect(ids(['attestation'])).toEqual(['store-data-declarations'])
  })

  it('raises each kind once, whatever the number of capabilities', () => {
    const all = BUILTIN_CAPABILITIES.map(capability => capability.key)
    const raised = ids(all)
    expect(new Set(raised).size).toBe(raised.length)
    expect([...raised].sort()).toEqual([
      'health-store-declarations',
      'location-store-declarations',
      'store-background-modes',
      'store-data-declarations',
      'store-foreground-services',
      'store-usage-strings',
    ])
  })

  it('makes only notes, each pointing at a key and at the guide', () => {
    const all = BUILTIN_CAPABILITIES.map(capability => capability.key)
    const findings = reviewStoreDeclarations(
      config({ sessionType: 'mindfulness' }),
      Object.fromEntries(all.map(key => [key, true])),
    )
    for (const finding of findings) {
      expect(finding.level).toBe('note')
      expect(finding.path).toBeDefined()
      expect(finding.fix).toContain('"Store declarations" in docs/guide/shipping.md')
      expect(finding.message).not.toContain('\n')
    }
  })

  it('names the capabilities, the strings, the modes and the types of the project', () => {
    const findings = reviewStoreDeclarations(config({ sessionType: 'mindfulness' }), {
      health: true,
      location: true,
      sessions: true,
    })
    const get = (id: string) => findings.find(finding => finding.id === id)
    expect(get('store-usage-strings')?.message).toBe(
      "capabilities.health and capabilities.location are on: the watch app's Info.plist has the purpose strings watchos.healthShareUsageDescription, watchos.healthUpdateUsageDescription and watchos.locationUsageDescription, which the permission prompts show and App Review compares with what the app does.",
    )
    expect(get('store-usage-strings')?.path).toEqual(['watchos', 'healthShareUsageDescription'])
    expect(get('store-background-modes')?.message).toBe(
      'capabilities.health and capabilities.sessions are on: the watch app declares the background modes workout-processing and mindfulness.',
    )
    expect(get('store-foreground-services')?.message).toBe(
      'capabilities.health and capabilities.sessions are on: the Wear OS app declares foreground services of types health and specialUse.',
    )
    expect(get('store-foreground-services')?.fix).toContain('wearos.sessionDescription')
    expect(get('store-data-declarations')?.message).toBe(
      'capabilities.health and capabilities.location are on: the app handles health and fitness data and the position, which App Privacy and the Data safety form ask about when it leaves the watch.',
    )
    expect(get('health-store-declarations')?.fix).toContain('Play Console')
  })

  it('adds the audio mode with health when the project can play haptics or audio', () => {
    const message = (resolved: Record<string, boolean>) =>
      reviewStoreDeclarations(config(), resolved).find(f => f.id === 'store-background-modes')
        ?.message
    const reason =
      ' The mode audio is declared because a workout session that plays audio or gives haptic feedback needs it.'
    expect(message({ health: true, haptics: true })).toBe(
      `capabilities.health is on: the watch app declares the background modes workout-processing and audio.${reason}`,
    )
    expect(message({ health: true, speech: true })).toContain('workout-processing and audio.')
    expect(message({ health: true })).toBe(
      'capabilities.health is on: the watch app declares the background mode workout-processing.',
    )
    expect(message({ haptics: true, speech: true })).toBeUndefined()
  })

  it('does not name the session type before the configuration sets it, and leaves the text of sessions out of a health-only fix', () => {
    const findings = reviewStoreDeclarations(config(), { sessions: true })
    expect(findings.find(f => f.id === 'store-background-modes')?.message).toContain(
      'the session type of watchos.sessionType',
    )
    const health = reviewStoreDeclarations(config(), { health: true })
    expect(health.find(f => f.id === 'store-foreground-services')?.fix).not.toContain(
      'sessionDescription',
    )
  })

  it('is described by the guide: its heading and the table of finding ids', () => {
    const guide = fs.readFileSync(path.join(ROOT, 'docs', 'guide', 'shipping.md'), 'utf8')
    expect(guide).toContain('\n## Store declarations\n')
    const listed = [...guide.matchAll(/^\| `([a-z-]+)`\s+\|/gm)]
      .map(match => match[1])
      .filter(id => id.endsWith('-declarations') || id.startsWith('store-'))
    const all = BUILTIN_CAPABILITIES.map(capability => capability.key)
    const raised = ids(all)
    expect(listed.sort()).toEqual([...raised].sort())
  })
})
