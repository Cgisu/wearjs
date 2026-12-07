import type { WearConfig } from '../config'
import type { ConfigKeyPath } from '../config'
import type { CapabilityKey } from '../plugins/builtin'
import type { Finding } from './doctor-config'

/**
 * The store declarations a project's capabilities call for, as `wear doctor`
 * notes: one finding for each kind of declaration. The tables name, for each
 * capability, what the generated project adds that a store asks about; a spec
 * checks them against the descriptors in `packages/plugins/<name>/wear-plugin.json`.
 * The guide section the messages point to is "Store declarations" in
 * docs/guide/shipping.md.
 */

/** The watchOS purpose strings of each capability: keys under `watchos` in `wear.config.json`. */
export const PURPOSE_STRING_KEYS: Readonly<Partial<Record<CapabilityKey, readonly string[]>>> = {
  health: ['healthShareUsageDescription', 'healthUpdateUsageDescription'],
  location: ['locationUsageDescription'],
  motion: ['motionUsageDescription'],
}

/**
 * A watchOS background mode of a capability: the mode, or the key under
 * `watchos` that holds it. `whenAnyOn` names the capabilities of which at
 * least one has to be on as well for the mode to be declared.
 */
export type BackgroundModeEntry =
  { mode: string; whenAnyOn?: readonly CapabilityKey[] } | { config: string }

/** The watchOS background modes of each capability. */
export const BACKGROUND_MODES: Readonly<
  Partial<Record<CapabilityKey, readonly BackgroundModeEntry[]>>
> = {
  // A workout session that plays audio or gives haptic feedback also needs the Audio mode.
  health: [{ mode: 'workout-processing' }, { mode: 'audio', whenAnyOn: ['haptics', 'speech'] }],
  sessions: [{ config: 'sessionType' }],
}

/** The Wear OS foreground service type of each capability. */
export const FOREGROUND_SERVICE_TYPES: Readonly<Partial<Record<CapabilityKey, string>>> = {
  health: 'health',
  sessions: 'specialUse',
}

/**
 * What each capability can send off the watch, as the privacy answers of the
 * stores name it. The capabilities that only keep or show data on the watch
 * are not here.
 */
export const DATA_KINDS: Readonly<Partial<Record<CapabilityKey, string>>> = {
  health: 'health and fitness data',
  motion: 'motion and fitness data',
  location: 'the position',
  push: 'the push token',
  signIn: 'account identifiers',
  attestation: 'attestation identifiers',
}

const GUIDE = 'see "Store declarations" in docs/guide/shipping.md'

/** `a`, `a and b`, `a, b and c`. */
const list = (items: readonly string[]): string =>
  items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

/** `capabilities.a is on` or `capabilities.a and capabilities.b are on`. */
const areOn = (keys: readonly string[]): string =>
  `${list(keys.map(key => `capabilities.${key}`))} ${keys.length === 1 ? 'is' : 'are'} on`

const present = <T>(
  table: Readonly<Partial<Record<CapabilityKey, T>>>,
  on: Partial<Record<string, boolean>>,
) => (Object.keys(table) as CapabilityKey[]).filter(key => on[key] === true)

/**
 * The notes for the capabilities that are on (`resolved`, the capabilities
 * after the configuration's flags and defaults): `store-usage-strings`,
 * `store-background-modes`, `store-foreground-services`,
 * `health-store-declarations`, `location-store-declarations` and
 * `store-data-declarations`. A capability that adds nothing a store asks about
 * raises none. They depend on the configuration only, not on which platform
 * folders exist.
 */
export function reviewStoreDeclarations(
  config: WearConfig,
  resolved: Partial<Record<string, boolean>>,
): Finding[] {
  const findings: Finding[] = []
  const add = (id: string, message: string, fix: string, path: ConfigKeyPath): void => {
    findings.push({ id, level: 'note', message, fix, path })
  }

  const prompts = present(PURPOSE_STRING_KEYS, resolved)
  if (prompts.length > 0) {
    const keys = prompts.flatMap(key => PURPOSE_STRING_KEYS[key] ?? [])
    add(
      'store-usage-strings',
      `${areOn(prompts)}: the watch app's Info.plist has the purpose strings ${list(keys.map(key => `watchos.${key}`))}, which the permission prompts show and App Review compares with what the app does.`,
      `Check that each text says what the app reads or saves and why, and that it agrees with the privacy answers (${GUIDE}).`,
      ['watchos', keys[0]],
    )
  }

  const modes = present(BACKGROUND_MODES, resolved)
  if (modes.length > 0) {
    const entries = modes.flatMap(key => BACKGROUND_MODES[key] ?? [])
    const names = entries.flatMap(entry => {
      if ('mode' in entry) {
        const needed = entry.whenAnyOn
        return needed === undefined || needed.some(key => resolved[key] === true)
          ? [entry.mode]
          : []
      }
      const configured = config.watchos?.[entry.config as 'sessionType']
      return [
        typeof configured === 'string' ? configured : 'the session type of watchos.sessionType',
      ]
    })
    const audio = names.includes('audio')
      ? ' The mode audio is declared because a workout session that plays audio or gives haptic feedback needs it.'
      : ''
    add(
      'store-background-modes',
      `${areOn(modes)}: the watch app declares ${names.length === 1 ? 'the background mode' : 'the background modes'} ${list(names)}.${audio}`,
      `Describe in the App Review notes what each mode keeps running; an extended runtime session type has to follow the purpose of the app (${GUIDE}).`,
      ['capabilities', modes[0]],
    )
  }

  const services = present(FOREGROUND_SERVICE_TYPES, resolved)
  if (services.length > 0) {
    const types = services.map(key => FOREGROUND_SERVICE_TYPES[key] ?? '')
    add(
      'store-foreground-services',
      `${areOn(services)}: the Wear OS app declares ${types.length === 1 ? 'a foreground service of type' : 'foreground services of types'} ${list(types)}.`,
      `Declare ${types.length === 1 ? 'the type' : 'each type'} under Policy, App content in Play Console, with its use case and a video${resolved.sessions === true ? '; the text of wearos.sessionDescription is reviewed' : ''} (${GUIDE}).`,
      ['capabilities', services[0]],
    )
  }

  if (resolved.health === true) {
    add(
      'health-store-declarations',
      'capabilities.health is on: the watch app has the HealthKit entitlement, and the Wear OS app reads heart rate, steps and energy with Health Services.',
      `Choose the category in the health apps declaration in Play Console, keep HealthKit data out of advertising and iCloud, and link a privacy policy that says what is read and where it goes (${GUIDE}).`,
      ['capabilities', 'health'],
    )
  }

  if (resolved.location === true) {
    add(
      'location-store-declarations',
      'capabilities.location is on: the watch app asks for location while the app is in use, and the Wear OS app asks for fine and coarse location without background location.',
      `Say in watchos.locationUsageDescription why the position is read, answer the location questions of App Privacy and the Data safety form if it leaves the watch, and check the Play Console declaration for fine location (${GUIDE}).`,
      ['capabilities', 'location'],
    )
  }

  const data = present(DATA_KINDS, resolved)
  if (data.length > 0) {
    add(
      'store-data-declarations',
      `${areOn(data)}: the app handles ${list(data.map(key => DATA_KINDS[key] ?? ''))}, which App Privacy and the Data safety form ask about when it leaves the watch.`,
      `Answer App Privacy in App Store Connect and the Data safety form in Play Console for what the app sends to a server, including what the libraries it includes send (${GUIDE}).`,
      ['capabilities', data[0]],
    )
  }

  return findings
}
