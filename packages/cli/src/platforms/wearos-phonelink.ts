/**
 * Sources of the PhoneLink plugin on Wear OS, generated only when
 * `capabilities.phoneLink` is on: the watch side on the Wearable Data Layer
 * (messages, a context item per side, capability-based reachability), the
 * phone application module that is the other end of the same wire format,
 * the pure codec both sides share and its JVM tests.
 */

import { SHELL_PACKAGE } from './wearos-kotlin'
import { readNativeFile, renderNativeFile, withKotlinPackage } from './native-files'

/** Package of the sources of the phone module; independent of the application id. */
export const PHONE_PACKAGE = 'wearjs.phone'

/** The Data Layer client library; the version that compiles with the shell's Kotlin 1.9. */
export const WEARABLE_VERSION = '20.0.1'

/** Compose BOM of the phone module (Compose 1.7 line, built with Kotlin 1.9). */
export const PHONE_COMPOSE_BOM = '2024.10.01'

/** The service the phone manifest declares, so a message reaches a phone app that is not running. */
export const PHONE_SERVICE = `${PHONE_PACKAGE}.WearPhoneLinkService`

/** The service the watch manifest declares, so a queued message reaches a watch app that is not running. */
export const WATCH_SERVICE = `${SHELL_PACKAGE}.WearPhoneLinkWatchService`

/** The phone module's launcher activity. */
export const PHONE_ACTIVITY = `${PHONE_PACKAGE}.MainActivity`

/** Version codes of the phone app start here, far above the watch app's build number. */
export const PHONE_VERSION_CODE_BASE = 1_000_000_000

/**
 * The codec both sides compile: paths, capability names, the UTF-8 JSON
 * encoding, the payload check (the same limit and texts as the JS plugin),
 * node choice and the reachability value. Pure: org.json only.
 */
export const wearPhoneLinkCodecKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('plugins/phone-link/wearos/WearPhoneLinkCodec.kt'), packageName)

/** JVM tests of the codec. */
export const wearPhoneLinkCodecTestKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(
    readNativeFile('plugins/phone-link/wearos/tests/WearPhoneLinkCodecTest.kt'),
    packageName,
  )

/** The watch side: the bridge methods and live listeners on the Data Layer. */
export const wearPhoneLinkKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('plugins/phone-link/wearos/WearPhoneLink.kt'), packageName)

/** The watch's capability declaration, so the phone app can find it. */
export const watchWearXml = readNativeFile('plugins/phone-link/wearos/res/values/wear.xml')

/** The phone's capability declaration, so the watch can find it. */
export const phoneWearXml = readNativeFile('wearos/phone/res/values/wear.xml')

/** Resource shrinking ignores tools:keep in values files; a raw resource file keeps the array. */
export const keepXml = readNativeFile('plugins/phone-link/wearos/res/raw/keep.xml')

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
export const phoneWearPhoneLinkKt = (): string => readNativeFile('wearos/phone/WearPhoneLink.kt')

/** The sample screen of the phone app; app-owned, generated once. */
export const phoneMainActivityKt = (): string => readNativeFile('wearos/phone/MainActivity.kt')
