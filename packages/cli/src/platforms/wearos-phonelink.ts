/**
 * Sources of the PhoneLink plugin on Wear OS, generated only when
 * `capabilities.phoneLink` is on: the watch side on the Wearable Data Layer
 * (messages, a context item per side, capability-based reachability), the
 * phone application module that is the other end of the same wire format,
 * the pure codec both sides share and its JVM tests.
 *
 * The watch side, the phone side, the codec and its tests are files of the
 * plugin; the CLI (the phoneModule host feature) writes the phone module
 * around them. The codec keeps its package (`wearjs.shell`) on the phone as
 * well, where the phone sources import it, so that the module and a phone
 * library built from the plugin's files compile the one file as it is.
 */

import { readPluginFile, type ResolvedPlugin } from '../plugins/resolved'
import { SHELL_PACKAGE } from './wearos-kotlin'
import { readNativeFile, renderNativeFile, withKotlinPackage } from './native-files'

/** Package of the sources of the phone module; independent of the application id. */
export const PHONE_PACKAGE = 'wearjs.phone'

/** The Data Layer client library, which the phone-link plugin's descriptor declares. */
const WEARABLE = 'com.google.android.gms:play-services-wearable'

/**
 * The version of the Data Layer client library the plugin's descriptor
 * declares for the watch app; the phone module builds with the same one.
 */
export const wearableVersion = (plugin: Pick<ResolvedPlugin, 'descriptor' | 'package'>): string => {
  const notation = plugin.descriptor.wearos?.dependencies?.find(dependency =>
    dependency.notation.startsWith(`${WEARABLE}:`),
  )?.notation
  if (notation === undefined) {
    throw new Error(`${plugin.package} declares no ${WEARABLE} dependency for the phone module`)
  }
  return notation.slice(WEARABLE.length + 1)
}

/** Compose BOM of the phone module (Compose 1.7 line, built with Kotlin 1.9). */
export const PHONE_COMPOSE_BOM = '2024.10.01'

/** The service the phone manifest declares, so a message reaches a phone app that is not running. */
export const PHONE_SERVICE = `${PHONE_PACKAGE}.WearPhoneLinkService`

/** The phone module's launcher activity. */
export const PHONE_ACTIVITY = `${PHONE_PACKAGE}.MainActivity`

/** Version codes of the phone app start here, far above the watch app's build number. */
export const PHONE_VERSION_CODE_BASE = 1_000_000_000

/**
 * The codec both sides compile: paths, capability names, the UTF-8 JSON
 * encoding, the payload check (the same limit and texts as the JS plugin),
 * node choice and the reachability value. Pure: org.json only.
 */
export const wearPhoneLinkCodecKt = (
  plugin: ResolvedPlugin,
  packageName: string = SHELL_PACKAGE,
): string =>
  withKotlinPackage(
    readPluginFile(plugin, 'native/wearos/codec/WearPhoneLinkCodec.kt'),
    packageName,
  )

/** JVM tests of the codec. */
export const wearPhoneLinkCodecTestKt = (
  plugin: ResolvedPlugin,
  packageName: string = SHELL_PACKAGE,
): string =>
  withKotlinPackage(
    readPluginFile(plugin, 'native/wearos/tests/WearPhoneLinkCodecTest.kt'),
    packageName,
  )

/** The watch side: the bridge methods and live listeners on the Data Layer. */
export const wearPhoneLinkKt = (
  plugin: ResolvedPlugin,
  packageName: string = SHELL_PACKAGE,
): string =>
  withKotlinPackage(readPluginFile(plugin, 'native/wearos/WearPhoneLink.kt'), packageName)

/** The phone's capability declaration, so the watch can find it. */
export const phoneWearXml = (plugin: ResolvedPlugin): string =>
  readPluginFile(plugin, 'native/android/res/values/wear.xml')

/**
 * Resource shrinking ignores tools:keep in values files; a raw resource file
 * keeps the array. The phone side's copy, next to its wear.xml.
 */
export const keepXml = (plugin: ResolvedPlugin): string =>
  readPluginFile(plugin, 'native/android/res/raw/keep.xml')

/** The phone theme: a plain platform theme, no extra library. */
export const phoneThemesXml = readNativeFile('wearos/phone/res/values/themes.xml')

/** The manifest of the phone module; \`label\` is already escaped for an XML attribute. */
export const phoneManifestXml = (label: string): string =>
  renderNativeFile('wearos/phone/AndroidManifest.xml', {
    tokens: {
      LABEL: String(label),
      PHONE_ACTIVITY: PHONE_ACTIVITY,
      PHONE_SERVICE: PHONE_SERVICE,
    },
  })

/** The phone side of the wire format, and the service that receives while the app is closed. */
export const phoneWearPhoneLinkKt = (plugin: ResolvedPlugin): string =>
  readPluginFile(plugin, 'native/android/WearPhoneLink.kt')

/** The phone side's failures, its queued messages and its payload check: pure, org.json only. */
export const phoneRulesKt = (plugin: ResolvedPlugin): string =>
  readPluginFile(plugin, 'native/android/WearPhoneLinkRules.kt')

/** JVM tests of the phone side's rules. */
export const phoneRulesTestKt = (plugin: ResolvedPlugin): string =>
  readPluginFile(plugin, 'native/android/tests/WearPhoneLinkRulesTest.kt')

/** The sample screen of the phone app; app-owned, generated once. */
export const phoneMainActivityKt = (): string => readNativeFile('wearos/phone/MainActivity.kt')
