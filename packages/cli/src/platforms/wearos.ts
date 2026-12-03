import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { ConfigError, isValidAndroidId, suggestAndroidId, type WearConfig } from '../config'
import { assetFiles } from '../assets'
import { DEV_BUNDLE_MARKER, devBundleMessage, withGeneratedMarkers } from './marker'
import type {
  CommandSpec,
  DeviceListing,
  GeneratedFile,
  PlatformContext,
  PlatformDefinition,
  RunQueryDeps,
  TargetOptions,
} from './types'
import { makeBootstrapJs } from './shell-bootstrap'
import { bitmapForegroundInset, defaultForegroundVector, resolveIcon } from './icon'
import { resolveCapabilities, type ShellCapabilities } from './capabilities'
import {
  appPluginsKt,
  keystoreCipherKt,
  mainActivityKt,
  renderModelKt,
  renderTreeScreenKt,
  renderWearIconsKt,
  secureEnvelopeKt,
  SHELL_PACKAGE,
  wearRuntimeKt,
  wearSnapshotKt,
} from './wearos-kotlin'
import {
  devChannelTestKt,
  devChannelTestPath,
  renderInteractionTestKt,
  renderTreeParseTestKt,
  secureEnvelopeTestKt,
  wearSnapshotTestKt,
  wearIconsTestKt,
} from './wearos-kotlin-tests'
import { wearLocationKt, wearLocationModelKt, wearLocationModelTestKt } from './wearos-location'
import { wearButtonsKt, wearButtonsModelKt, wearButtonsModelTestKt } from './wearos-buttons'
import { wearSpeechKt, wearSpeechModelKt, wearSpeechModelTestKt } from './wearos-speech'
import { wearSignInKt, wearSignInModelKt, wearSignInModelTestKt } from './wearos-signin'
import {
  wearAttestationKt,
  wearAttestationModelKt,
  wearAttestationModelTestKt,
} from './wearos-attestation'
import { wearMotionKt, wearMotionModelKt, wearMotionModelTestKt } from './wearos-motion'
import { wearHealthKt, wearHealthModelKt, wearHealthModelTestKt } from './wearos-health'
import {
  NOTIFICATION_BOOT_RECEIVER,
  NOTIFICATION_RECEIVER,
  notificationIconXml,
  wearNotificationsKt,
  wearNotificationsStoreKt,
  wearNotificationsStoreTestKt,
} from './wearos-notifications'
import {
  FIREBASE_BOM_VERSION,
  GOOGLE_SERVICES_PLUGIN_VERSION,
  GOOGLE_SERVICES_TARGET,
  PUSH_SERVICE,
  wearPushKt,
  wearPushModelKt,
  wearPushModelTestKt,
} from './wearos-push'
import {
  devChannelPath,
  devConfigShellCommand,
  wearDevChannelDebugKt,
  wearDevChannelReleaseKt,
} from './wearos-devchannel'
import { wearEngineTestKt, wearPolicyKt, wearPolicyTestKt } from './wearos-policy'
import {
  keepXml,
  PHONE_COMPOSE_BOM,
  PHONE_PACKAGE,
  PHONE_VERSION_CODE_BASE,
  phoneManifestXml,
  phoneMainActivityKt,
  phoneThemesXml,
  phoneWearPhoneLinkKt,
  phoneWearXml,
  WATCH_SERVICE,
  watchWearXml,
  WEARABLE_VERSION,
  wearPhoneLinkCodecKt,
  wearPhoneLinkCodecTestKt,
  wearPhoneLinkKt,
} from './wearos-phonelink'
import {
  SESSION_ALARM_RECEIVER,
  SESSION_SERVICE,
  sessionIconXml,
  wearSessionModelKt,
  wearSessionModelTestKt,
  wearSessionsKt,
} from './wearos-sessions'

/** Connected adb targets from `adb devices -l`: a header line, then "<serial> <state> …" rows. */
export const parseAdbDevices = (
  stdout: string,
): { serial: string; state: string; model: string }[] =>
  stdout
    .split('\n')
    .slice(1)
    .map(line => line.trim().split(/\s+/))
    .filter(([serial]) => serial !== undefined && serial !== '')
    .map(([serial, state, ...rest]) => ({
      serial,
      state: state ?? '',
      model: (rest.find(field => field.startsWith('model:')) ?? '').replace('model:', ''),
    }))

export type AdbDevice = ReturnType<typeof parseAdbDevices>[number]

const isEmulator = (serial: string): boolean => serial.startsWith('emulator-')

/** The first physical watch (never an emulator), optionally matched against its serial or model. */
const matchWatch = (
  attached: AdbDevice[],
  device: boolean | string | undefined,
): AdbDevice | undefined => {
  const wanted = typeof device === 'string' ? device.toLowerCase() : undefined
  return attached
    .filter(d => !isEmulator(d.serial))
    .find(d => !wanted || `${d.serial} ${d.model}`.toLowerCase().includes(wanted))
}

const noWatchError = (device: boolean | string | undefined): Error =>
  new Error(
    `No physical Wear OS watch${typeof device === 'string' && device !== '' ? ` matching "${device}"` : ''} is connected. ` +
      'Turn on Wireless debugging on the watch (Settings › Developer options) and pair it with ' +
      '"adb pair", then rerun (https://developer.android.com/training/wearables/get-started/debugging).',
  )

/** A device a development build is installed on and launched from. */
export interface WearTarget {
  serial: string
  model: string
  physical: boolean
}

/**
 * The one device `wear dev --target wearos` uses: the attached emulator
 * without `device`, a physical watch (never an emulator) with it, or exactly
 * `serial` when the caller already chose. Installing and launching name the
 * serial, because a bare `adb` command fails when two devices are attached.
 */
export function pickWearTarget(
  devices: AdbDevice[],
  device: boolean | string | undefined,
  serial?: string,
): WearTarget {
  const attached = devices.filter(d => d.state === 'device')
  const chosen =
    serial !== undefined
      ? attached.find(d => d.serial === serial)
      : device
        ? matchWatch(attached, device)
        : attached.find(d => isEmulator(d.serial))
  if (!chosen) {
    if (serial !== undefined) {
      throw new Error(
        `The device "${serial}" is no longer connected ("adb devices" does not list it).`,
      )
    }
    if (device) {
      throw noWatchError(device)
    }
    throw new Error(
      'No Wear OS emulator is running ("adb devices" lists none). Start one from Android Studio > ' +
        'Device Manager, or use --device for a connected watch.',
    )
  }
  return { serial: chosen.serial, model: chosen.model, physical: !isEmulator(chosen.serial) }
}

/** The application id of the generated app, as `adb shell am start` and `pidof` need it. */
export const wearosApplicationId = (ctx: PlatformContext): string => applicationIdFor(ctx)

/** Escape text for use inside a double-quoted XML attribute value. */
export const xmlAttr = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\r?\n/g, '&#10;')

/**
 * Gradle rejects these characters in a project name; the remaining text is
 * escaped for a single-quoted Groovy string.
 */
export const gradleProjectName = (name: string): string =>
  name.replace(/[\\/:<>"?*|\r\n]/g, '-').replace(/'/g, "\\'")

const applicationIdFor = (ctx: PlatformContext): string => {
  const configured = ctx.config.wearos?.applicationId
  if (configured !== undefined) {
    return configured
  }
  const derived = ctx.config.appId.toLowerCase()
  if (!isValidAndroidId(derived)) {
    throw new ConfigError(
      `appId "${ctx.config.appId}" is not a valid Android application id (hyphens are not allowed). ` +
        `Set "wearos": { "applicationId": "${suggestAndroidId(derived)}" } in wear.config.json.`,
    )
  }
  return derived
}

/** Fully qualified so the manifest does not depend on the application id. */
const ACTIVITY_CLASS = `${SHELL_PACKAGE}.MainActivity`

/**
 * The configuration changes MainActivity handles itself instead of being
 * recreated: size and orientation, density, font scale, night mode, locale
 * and keyboard. Compose recomposes with the new values. The runtime, and the
 * running script, then end only when the activity finishes or the system
 * reclaims it, which is when WearRuntime.shutdown clears its hooks.
 */
export const ACTIVITY_CONFIG_CHANGES = [
  'orientation',
  'screenSize',
  'smallestScreenSize',
  'screenLayout',
  'density',
  'fontScale',
  'uiMode',
  'locale',
  'layoutDirection',
  'keyboard',
  'keyboardHidden',
  'navigation',
].join('|')

/** Backup rules of the SecureStorage values file, set by the manifest when the capability is on. */
const SECURE_STORAGE_PREFS_FILE = 'wear_secure_storage.xml'
const BACKUP_RULES = 'wear_backup_rules'
const EXTRACTION_RULES = 'wear_data_extraction_rules'

/**
 * Excludes only the secure-storage preferences file, so every other file keeps
 * the default backup behaviour (an <include> would switch the default off).
 * The values are sealed with a keystore key that is not backed up, so a
 * restored copy could never be read: developer.android.com/identity/data/autobackup
 */
const backupRulesXml = `<?xml version="1.0" encoding="utf-8"?>
<!-- Android 11 and lower (android:fullBackupContent). -->
<full-backup-content>
  <exclude domain="sharedpref" path="${SECURE_STORAGE_PREFS_FILE}" />
</full-backup-content>
`

/** Android 12 and higher (android:dataExtractionRules), for cloud backup and device transfer alike. */
const dataExtractionRulesXml = `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup>
    <exclude domain="sharedpref" path="${SECURE_STORAGE_PREFS_FILE}" />
  </cloud-backup>
  <device-transfer>
    <exclude domain="sharedpref" path="${SECURE_STORAGE_PREFS_FILE}" />
  </device-transfer>
</data-extraction-rules>
`

/**
 * Health Services client library. The 1.1 line is built with Kotlin 2.1, the
 * version of the shell's Kotlin compiler (KOTLIN_VERSION).
 */
export const HEALTH_SERVICES_VERSION = '1.1.0'

/**
 * Fused location provider of the Location plugin (play-services-location).
 * 21.4.0 carries Kotlin 2.3 metadata, which the shell's Kotlin 2.1 compiler
 * rejects; 21.3.0 compiles.
 */
export const PLAY_SERVICES_LOCATION_VERSION = '21.3.0'

/** Button information of the Buttons plugin (WearableButtons). */
export const WEAR_INPUT_VERSION = '1.2.0'

/** Ongoing activity library of the Sessions plugin. */
export const WEAR_ONGOING_VERSION = '1.1.0'

/** Credential Manager of the SignIn plugin, with its Google Play services provider. */
export const CREDENTIALS_VERSION = '1.6.0'

/**
 * Sign in with Google for Credential Manager (GetGoogleIdOption). 1.2.x
 * carries Kotlin 2.4 metadata, which the shell's Kotlin 2.1 compiler
 * rejects; 1.1.1 compiles.
 */
export const GOOGLE_ID_VERSION = '1.1.1'

/** RemoteAuthClient of the SignIn plugin: OAuth with the browser step on the phone. */
export const WEAR_PHONE_INTERACTIONS_VERSION = '1.1.1'

/** Play Integrity library of the Attestation plugin: standard requests. */
export const PLAY_INTEGRITY_VERSION = '1.6.0'

/** Fragment over the old release Google Play services libraries bring along. */
const FRAGMENT_VERSION = '1.8.5'

/**
 * Kotlin Gradle plugin and Compose compiler plugin version. Kotlin 2.1.x is
 * supported by Android Gradle Plugin 8.6 and Gradle 8.7
 * (kotlinlang.org/docs/gradle-configure-project.html#apply-the-plugin).
 */
export const KOTLIN_VERSION = '2.1.21'
/**
 * Health Services returns Guava's ListenableFuture and brings Guava at run
 * time; this is the same version, declared so the type is on the compile
 * classpath as well.
 */
export const GUAVA_VERSION = '31.1-android'

/** The service that owns a workout (a foreground service of the health type). */
export const WORKOUT_SERVICE = `${SHELL_PACKAGE}.WearWorkoutService`

/**
 * The manifest entries of the health capability for a target API level:
 * BODY_SENSORS up to API 35 and READ_HEART_RATE from API 36, ACTIVITY_RECOGNITION
 * for steps and energy, and the foreground service permissions a workout needs.
 */
export const healthManifestPermissions = (
  targetSdk: number,
): { name: string; maxSdkVersion?: number }[] => [
  { name: 'android.permission.FOREGROUND_SERVICE' },
  { name: 'android.permission.FOREGROUND_SERVICE_HEALTH' },
  { name: 'android.permission.ACTIVITY_RECOGNITION' },
  ...(targetSdk >= 36
    ? [
        { name: 'android.permission.BODY_SENSORS', maxSdkVersion: 35 },
        { name: 'android.permission.health.READ_HEART_RATE' },
      ]
    : [{ name: 'android.permission.BODY_SENSORS' }]),
]

/**
 * The special-use subtype text of the session service, which Google Play
 * reviews. Required with `capabilities.sessions`.
 */
const sessionSubtype = (config: WearConfig): string => {
  const description = config.wearos?.sessionDescription
  if (description === undefined || description.trim() === '') {
    throw new ConfigError(
      'capabilities.sessions needs wearos.sessionDescription: a sentence that says what the session is for. ' +
        'Google Play reviews this text (the special-use foreground service declaration), so set ' +
        '"wearos": { "sessionDescription": "<text>" } in wear.config.json.',
    )
  }
  return description
}

const androidManifest = (
  appName: string,
  caps: ShellCapabilities,
  targetSdk: number,
  sessionDescription?: string,
): string => `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

  <uses-permission android:name="android.permission.INTERNET" />
${caps.haptics ? '  <uses-permission android:name="android.permission.VIBRATE" />\n' : ''}${
  caps.health
    ? healthManifestPermissions(targetSdk)
        .map(
          ({ name, maxSdkVersion }) =>
            `  <uses-permission android:name="${name}"${maxSdkVersion === undefined ? '' : ` android:maxSdkVersion="${maxSdkVersion}"`} />\n`,
        )
        .join('')
    : ''
}${
  caps.motion && !caps.health
    ? '  <uses-permission android:name="android.permission.ACTIVITY_RECOGNITION" />\n'
    : ''
}${
  caps.location
    ? '  <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />\n  <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />\n'
    : ''
}${
  caps.notifications || caps.sessions
    ? '  <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n'
    : ''
}${
  caps.notifications
    ? '  <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />\n'
    : ''
}${
  caps.sessions
    ? `  <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />\n${
        caps.health
          ? ''
          : '  <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />\n'
      }`
    : ''
}  <uses-feature android:name="android.hardware.type.watch" />
${
  caps.location
    ? '  <uses-feature android:name="android.hardware.location.gps" android:required="false" />\n  <uses-feature android:name="android.hardware.location.network" android:required="false" />\n'
    : ''
}${
  caps.speech
    ? '\n  <!-- Speech plugin: lets the app find the text-to-speech engine (package visibility). -->\n  <queries>\n    <intent>\n      <action android:name="android.intent.action.TTS_SERVICE" />\n    </intent>\n  </queries>\n'
    : ''
}

  <application
      android:label="${xmlAttr(appName)}"
      android:icon="@mipmap/ic_launcher"
      android:roundIcon="@mipmap/ic_launcher_round"
${caps.secureStorage ? `      android:dataExtractionRules="@xml/${EXTRACTION_RULES}"\n      android:fullBackupContent="@xml/${BACKUP_RULES}"\n` : ''}      android:usesCleartextTraffic="\${usesCleartextTraffic}"
      android:theme="@style/Theme.App">

    <!-- Watch apps must declare standalone for the Play Store
         (developer.android.com/training/wearables/packaging). -->
    <meta-data android:name="com.google.android.wearable.standalone" android:value="true" />

    <!-- The UI is Compose only, which recomposes with the new configuration, so
         these changes do not recreate the activity: the script engine lives as
         long as the activity (developer.android.com/guide/topics/resources/runtime-changes). -->
    <activity
        android:name="${ACTIVITY_CLASS}"
        android:exported="true"
        android:configChanges="${ACTIVITY_CONFIG_CHANGES}"
        android:theme="@style/Theme.App.Starting">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
${
  caps.health
    ? `
    <!-- Owns a workout: Health Services needs a foreground service of the
         health type for an exercise to run with the screen off. -->
    <service
        android:name="${WORKOUT_SERVICE}"
        android:exported="false"
        android:foregroundServiceType="health" />
`
    : ''
}${
  caps.sessions
    ? `
    <!-- Keeps a session running with the wrist down. Google Play reviews the
         subtype text (the special-use foreground service declaration). -->
    <service
        android:name="${SESSION_SERVICE}"
        android:exported="false"
        android:foregroundServiceType="specialUse">
      <property
          android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
          android:value="${xmlAttr(sessionDescription ?? '')}" />
    </service>

    <!-- Ends a countdown at its time when the watch was asleep. -->
    <receiver
        android:name="${SESSION_ALARM_RECEIVER}"
        android:exported="false" />
`
    : ''
}${
  caps.phoneLink
    ? `
    <!-- Stores the phone's queued messages while the app is not running;
         the Data Layer starts the service for them. -->
    <service
        android:name="${WATCH_SERVICE}"
        android:exported="true">
      <intent-filter>
        <action android:name="com.google.android.gms.wearable.DATA_CHANGED" />
        <data android:scheme="wear" android:host="*" android:pathPrefix="/wearjs/queue/phone" />
      </intent-filter>
    </service>
`
    : ''
}${
  caps.notifications
    ? `
    <!-- Posts a scheduled notification when its alarm fires. -->
    <receiver
        android:name="${NOTIFICATION_RECEIVER}"
        android:exported="false" />

    <!-- Alarms are cleared by a restart: arms the stored notifications again.
         The system sends BOOT_COMPLETED, so the receiver is not exported. -->
    <receiver
        android:name="${NOTIFICATION_BOOT_RECEIVER}"
        android:exported="false">
      <intent-filter>
        <action android:name="android.intent.action.BOOT_COMPLETED" />
      </intent-filter>
    </receiver>
`
    : ''
}${
  caps.push
    ? `
    <!-- Firebase Cloud Messaging delivers the push data messages here. Only
         the system sends MESSAGING_EVENT, so the service is not exported. -->
    <service
        android:name="${PUSH_SERVICE}"
        android:exported="false">
      <intent-filter>
        <action android:name="com.google.firebase.MESSAGING_EVENT" />
      </intent-filter>
    </service>
`
    : ''
}  </application>
</manifest>
`

const GRADLE_VERSION = '8.7'

/**
 * SHA-256 of gradle-8.7-bin.zip as gradle.org publishes it
 * (services.gradle.org/distributions/gradle-8.7-bin.zip.sha256). The wrapper
 * refuses a downloaded distribution with another checksum
 * (docs.gradle.org/current/userguide/gradle_wrapper.html). Changes with GRADLE_VERSION.
 */
const GRADLE_DISTRIBUTION_SHA256 =
  '544c35d6bd849ae8a5ed0bcea39ba677dc40f49df7d1835561582da2009b961d'

const GRADLE_WRAPPER_PROPERTIES = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip
distributionSha256Sum=${GRADLE_DISTRIBUTION_SHA256}
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`

const iconBackgroundXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <color name="ic_launcher_background">#000000</color>
</resources>
`

const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@color/ic_launcher_background" />
  <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`

/**
 * Splash image: the launcher icon at 48dp, centered
 * (developer.android.com/training/wearables/apps/splash-screen).
 */
const splashScreenXml = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
  <item
    android:width="48dp"
    android:height="48dp"
    android:drawable="@mipmap/ic_launcher"
    android:gravity="center" />
</layer-list>
`

/**
 * Splash theme: the app icon on black, then the regular app theme
 * (developer.android.com/training/wearables/apps/splash-screen).
 */
const themesXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <style name="Theme.App" parent="@android:style/Theme.DeviceDefault" />

  <style name="Theme.App.Starting" parent="Theme.SplashScreen">
    <item name="windowSplashScreenBackground">@android:color/black</item>
    <item name="windowSplashScreenAnimatedIcon">@drawable/splash_screen</item>
    <item name="postSplashScreenTheme">@style/Theme.App</item>
  </style>
</resources>
`

/**
 * The wrapper script "gradle wrapper" created in the project, or the system
 * Gradle. On Windows the wrapper is gradlew.bat, which the CLI starts through
 * cmd.exe with checked arguments (exec.ts).
 */
export const gradleCommand = (
  ctx: PlatformContext,
  host: NodeJS.Platform = process.platform,
): string => {
  const wrapper = host === 'win32' ? 'gradlew.bat' : 'gradlew'
  return fs.existsSync(path.join(ctx.platformDir, wrapper)) ? `./${wrapper}` : 'gradle'
}

/** Keys of `keystore.properties`, as in the signing setup at developer.android.com/studio/publish/app-signing. */
export const KEYSTORE_KEYS = ['storePassword', 'keyPassword', 'keyAlias', 'storeFile'] as const

export const KEYSTORE_PROPERTIES = 'keystore.properties'

/** The signed bundle `bundleRelease` writes (developer.android.com/build/building-cmdline). */
export const RELEASE_BUNDLE = 'app/build/outputs/bundle/release/app-release.aab'

/** The phone app's signed bundle, built next to the watch's when the PhoneLink capability is on. */
export const PHONE_RELEASE_BUNDLE = 'phone/build/outputs/bundle/release/phone-release.aab'

/** The debug APK of the watch module, as `wear run` installs it. */
export const APP_DEBUG_APK = 'app/build/outputs/apk/debug/app-debug.apk'

/** The debug APK of the phone module, installed on a connected phone by `wear run`. */
export const PHONE_DEBUG_APK = 'phone/build/outputs/apk/debug/phone-debug.apk'

/** Keys with a value in a Java properties file; only names are ever reported. */
const propertyKeys = (text: string): Set<string> => {
  const keys = new Set<string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#') || line.startsWith('!')) {
      continue
    }
    const match = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(line)
    if (match && match[2].trim() !== '') {
      keys.add(match[1])
    }
  }
  return keys
}

const keystoreHelp = (): string =>
  'Create an upload key once, keep it outside source control, and describe it in ' +
  `platforms/wearos/${KEYSTORE_PROPERTIES}:\n\n` +
  '  keytool -genkey -v -keystore my-release-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias my-alias\n\n' +
  `  ${KEYSTORE_PROPERTIES}:\n` +
  '    storePassword=<keystore password>\n' +
  '    keyPassword=<key password>\n' +
  '    keyAlias=my-alias\n' +
  '    storeFile=<path to my-release-key.jks, absolute or relative to platforms/wearos>\n\n' +
  'Google Play signs the apps it distributes with its own key (Play App Signing); this one is the upload key. ' +
  'See https://developer.android.com/studio/publish/app-signing'

/**
 * Fail before Gradle when the release signing settings are absent or
 * incomplete. The CLI never creates the keystore or the file and never
 * prints a value from it.
 */
const requireKeystoreProperties = (ctx: PlatformContext): void => {
  const file = path.join(ctx.platformDir, KEYSTORE_PROPERTIES)
  if (!fs.existsSync(file)) {
    throw new Error(
      `A release build is signed, and platforms/wearos/${KEYSTORE_PROPERTIES} was not found.\n${keystoreHelp()}`,
    )
  }
  const present = propertyKeys(fs.readFileSync(file, 'utf8'))
  const missing = KEYSTORE_KEYS.filter(key => !present.has(key))
  if (missing.length > 0) {
    throw new Error(
      `platforms/wearos/${KEYSTORE_PROPERTIES} has no value for: ${missing.join(', ')}.\n${keystoreHelp()}`,
    )
  }
}

/**
 * The release signing setup both Gradle modules share: the same key signs the
 * watch app and the phone app, so the Data Layer links them.
 */
const SIGNING_PREAMBLE = `// Release signing comes from keystore.properties next to settings.gradle,
// which stays out of source control (developer.android.com/studio/publish/app-signing).
// Without a complete file the project still configures and debug builds work.
def keystorePropertiesFile = rootProject.file('${KEYSTORE_PROPERTIES}')
def keystoreProperties = new Properties()
if (keystorePropertiesFile.exists()) {
  keystorePropertiesFile.withInputStream { keystoreProperties.load(it) }
}
def hasReleaseSigning = keystorePropertiesFile.exists() &&
    [${KEYSTORE_KEYS.map(k => `'${k}'`).join(', ')}].every { keystoreProperties[it] }`

const SIGNING_CONFIGS = `  signingConfigs {
    if (hasReleaseSigning) {
      release {
        storeFile rootProject.file(keystoreProperties['storeFile'])
        storePassword keystoreProperties['storePassword']
        keyAlias keystoreProperties['keyAlias']
        keyPassword keystoreProperties['keyPassword']
      }
    }
  }`

/** A configured path: `~` or `~/…` from the home folder, anything else from the project. */
export const resolveConfigPath = (
  projectDir: string,
  configured: string,
  home: string = os.homedir(),
): string =>
  path.resolve(
    projectDir,
    configured === '~'
      ? home
      : configured.startsWith('~/')
        ? path.join(home, configured.slice(2))
        : configured,
  )

/**
 * The google-services.json the config names, checked to belong to this
 * application id. Never prints its contents (they carry an API key).
 */
const googleServicesContent = (ctx: PlatformContext): string => {
  const applicationId = applicationIdFor(ctx)
  const configured = ctx.config.wearos?.googleServicesFile
  if (configured === undefined) {
    throw new ConfigError(
      'capabilities.push needs wearos.googleServicesFile: download google-services.json from the Firebase console ' +
        `for the Android app with application id "${applicationId}" and set "wearos": { "googleServicesFile": "<path>" } in wear.config.json.`,
    )
  }
  const file = resolveConfigPath(ctx.projectDir, configured)
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    throw new ConfigError(`wearos.googleServicesFile "${configured}" cannot be read (${file}).`)
  }
  let packages: string[]
  try {
    const clients = (JSON.parse(text) as { client?: unknown }).client
    packages = (Array.isArray(clients) ? clients : []).flatMap(client => {
      const name = (
        client as { client_info?: { android_client_info?: { package_name?: unknown } } }
      )?.client_info?.android_client_info?.package_name
      return typeof name === 'string' ? [name] : []
    })
  } catch {
    throw new ConfigError(
      `wearos.googleServicesFile "${configured}" is not a google-services.json: it is not valid JSON.`,
    )
  }
  if (!packages.includes(applicationId)) {
    throw new ConfigError(
      `wearos.googleServicesFile "${configured}" has no Android app for application id "${applicationId}" ` +
        `(it lists: ${packages.length > 0 ? packages.join(', ') : 'none'}). ` +
        'Download the google-services.json of that app from the Firebase console.',
    )
  }
  return text
}

const appBuildGradle = (ctx: PlatformContext): string => {
  const caps = resolveCapabilities(ctx.config)
  const applicationId = applicationIdFor(ctx)
  const minSdk = ctx.config.wearos?.minSdkVersion ?? 30
  // Google Play requires Wear OS apps to target API 35 or higher:
  // developer.android.com/google/play/requirements/target-sdk
  const targetSdk = ctx.config.wearos?.targetSdkVersion ?? 35
  const versionCode = ctx.config.build ?? 1
  const versionName = ctx.config.version ?? '1.0.0'
  return `plugins {
  id 'com.android.application'
  id 'org.jetbrains.kotlin.android'
  id 'org.jetbrains.kotlin.plugin.compose'
${caps.push ? "  id 'com.google.gms.google-services'\n" : ''}}

${SIGNING_PREAMBLE}

android {
  namespace '${applicationId}'
  compileSdk ${targetSdk}

  defaultConfig {
    applicationId '${applicationId}'
    minSdk ${minSdk}
    targetSdk ${targetSdk}
    versionCode ${versionCode}
    versionName '${versionName}'
    testInstrumentationRunner 'androidx.test.runner.AndroidJUnitRunner'
  }

${SIGNING_CONFIGS}

  buildTypes {
    // Cleartext HTTP is for a local development server only.
    debug {
      manifestPlaceholders = [usesCleartextTraffic: 'true']
    }
    release {
      manifestPlaceholders = [usesCleartextTraffic: 'false']
      // Google recommends R8 shrinking for release builds but nothing
      // requires it (developer.android.com/build/shrink-code), and no keep
      // rules for the Rhino engine have been verified, so it stays off.
      minifyEnabled false
      if (hasReleaseSigning) {
        signingConfig signingConfigs.release
      }
    }
  }

  buildFeatures {
    compose true
  }
  compileOptions {
    sourceCompatibility JavaVersion.VERSION_17
    targetCompatibility JavaVersion.VERSION_17
  }
  kotlinOptions {
    jvmTarget = '17'
  }
}

dependencies {
  implementation 'androidx.activity:activity-compose:1.9.3'
  // Splash screen showing the app icon on black (Wear OS quality WO-V15):
  // developer.android.com/training/wearables/apps/splash-screen
  implementation 'androidx.core:core-splashscreen:1.2.0'
  implementation 'androidx.wear.compose:compose-material:1.4.0'
  implementation 'androidx.wear.compose:compose-foundation:1.4.0'
  // The glyphs of icon nodes. compose-material 1.4.0 pulls this artifact (1.7.0)
  // as a runtime-only dependency, so its Icons.* references do not compile
  // without this line. The core set only (about 0.8 MB as an aar, all of which
  // ships, because release builds are not shrunk); never the extended set:
  // developer.android.com/jetpack/androidx/releases/compose-material
  implementation 'androidx.compose.material:material-icons-core:1.7.0'
  // JS engine: pure-JVM Rhino — no NDK, one dependency line. The runtime
  // isolates it behind WearRuntime so a QuickJS/Hermes NDK build can
  // replace it without touching app code. 1.7.15.1 is the patch release of
  // the 1.7.15 line that fixes GHSA-3w8q-xq97-5j7x (slow number formatting):
  // github.com/mozilla/rhino/security/advisories/GHSA-3w8q-xq97-5j7x
  implementation 'org.mozilla:rhino:1.7.15.1'

${
  caps.health
    ? `  // Health plugin: Health Services for workouts and heart-rate readings. Its
  // calls return Guava's ListenableFuture; Guava is declared at the version
  // the library brings at run time, so the type compiles.
  implementation 'androidx.health:health-services-client:${HEALTH_SERVICES_VERSION}'
  implementation 'com.google.guava:guava:${GUAVA_VERSION}'

`
    : ''
}${
    caps.location
      ? `  // Location plugin: the fused location provider, which may take the position from the phone.
  implementation 'com.google.android.gms:play-services-location:${PLAY_SERVICES_LOCATION_VERSION}'
  // play-services-base brings Fragment 1.1.0, which release lint rejects next
  // to Activity 1.9 (InvalidFragmentVersionForActivityResult).
  implementation 'androidx.fragment:fragment:${FRAGMENT_VERSION}'

`
      : ''
  }${
    caps.phoneLink
      ? `  // PhoneLink plugin: the Wearable Data Layer client (messages, context items,
  // capabilities) shared with the phone module.
  implementation 'com.google.android.gms:play-services-wearable:${WEARABLE_VERSION}'
  // play-services-base brings Fragment 1.1.0, which release lint rejects next
  // to Activity 1.9 (InvalidFragmentVersionForActivityResult).
  implementation 'androidx.fragment:fragment:${FRAGMENT_VERSION}'

`
      : ''
  }${
    caps.buttons
      ? `  // Buttons plugin: which multifunction buttons the watch has, and where.
  implementation 'androidx.wear:wear-input:${WEAR_INPUT_VERSION}'

`
      : ''
  }${
    caps.sessions
      ? `  // Sessions plugin: the ongoing activity of the session on the watch face and in Recents.
  implementation 'androidx.wear:wear-ongoing:${WEAR_ONGOING_VERSION}'

`
      : ''
  }${
    caps.signIn
      ? `  // SignIn plugin: Credential Manager with its Google Play services provider,
  // Sign in with Google, and RemoteAuthClient for OAuth on the phone. googleid
  // stays at 1.1.1: 1.2.x carries Kotlin 2.4 metadata, which Kotlin 2.1 rejects.
  implementation 'androidx.credentials:credentials:${CREDENTIALS_VERSION}'
  implementation 'androidx.credentials:credentials-play-services-auth:${CREDENTIALS_VERSION}'
  implementation 'com.google.android.libraries.identity.googleid:googleid:${GOOGLE_ID_VERSION}'
  implementation 'androidx.wear:wear-phone-interactions:${WEAR_PHONE_INTERACTIONS_VERSION}'

`
      : ''
  }${
    caps.attestation
      ? `  // Attestation plugin: Play Integrity standard requests (a token provider,
  // then one token for each request the app's server protects).
  implementation 'com.google.android.play:integrity:${PLAY_INTEGRITY_VERSION}'
  // play-services-basement brings Fragment 1.1.0, which release lint rejects next
  // to Activity 1.9 (InvalidFragmentVersionForActivityResult).
  implementation 'androidx.fragment:fragment:${FRAGMENT_VERSION}'

`
      : ''
  }${
    caps.push
      ? `  // Push: Firebase Cloud Messaging. The BoM picks the version of firebase-messaging;
  // the google-services plugin reads app/google-services.json.
  implementation platform('com.google.firebase:firebase-bom:${FIREBASE_BOM_VERSION}')
  implementation 'com.google.firebase:firebase-messaging'
${
  caps.phoneLink
    ? ''
    : `  // play-services-base brings Fragment 1.1.0, which release lint rejects next
  // to Activity 1.9 (InvalidFragmentVersionForActivityResult).
  implementation 'androidx.fragment:fragment:${FRAGMENT_VERSION}'
`
}
`
      : ''
  }  // Local JVM tests for the render-tree parser (no emulator needed).
  // org.json overrides the android.jar stub so JSONObject works off-device.
  testImplementation 'junit:junit:4.13.2'
  testImplementation 'org.json:json:20240303'

  // On-device interaction test (gradle connectedDebugAndroidTest): drives a
  // real tap through Compose → bridge → Rhino → JS and back.
  androidTestImplementation 'androidx.test.ext:junit:1.2.1'
  androidTestImplementation 'androidx.compose.ui:ui-test-junit4:1.7.5'
  debugImplementation 'androidx.compose.ui:ui-test-manifest:1.7.5'
}

${releaseBundleCheckGradle}
${appIncludesGradle}`
}

/**
 * Fails a release build of the app module whose bundled script is a
 * development bundle. The check is a task whose output is a (generated,
 * empty) assets folder of the release variant, so it runs before the assets
 * are merged (developer.android.com/build/extend-agp: inputs are wired
 * through the Variant API, not through AGP's task names).
 */
const releaseBundleCheckGradle = `// A release build must not ship a development bundle (one written by "wear sync --dev").
abstract class WearReleaseBundleCheck extends DefaultTask {
  @InputFiles
  abstract ConfigurableFileCollection getBundle()

  @OutputDirectory
  abstract DirectoryProperty getOutputDir()

  @TaskAction
  void check() {
    def file = bundle.singleFile
    if (!file.exists()) {
      throw new GradleException('app/src/main/assets/app/app.js is missing. Run "wear sync wearos" or "wear build wearos --release" first.')
    }
    def head = new byte[${DEV_BUNDLE_MARKER.length}]
    def read = file.withInputStream { it.read(head) }
    if (read == head.length && new String(head, 'UTF-8') == '${DEV_BUNDLE_MARKER}') {
      throw new GradleException('${devBundleMessage('app/src/main/assets/app/app.js', 'wearos')}')
    }
  }
}

def wearReleaseBundleCheck = tasks.register('wearReleaseBundleCheck', WearReleaseBundleCheck) {
  bundle.from(layout.projectDirectory.file('src/main/assets/app/app.js'))
  outputDir = layout.buildDirectory.dir('generated/wear/releaseBundleCheck')
}

androidComponents {
  onVariants(selector().withBuildType('release')) { variant ->
    variant.sources.assets?.addGeneratedSourceDirectory(wearReleaseBundleCheck) { it.outputDir }
  }
}
`

/** File names of the app-owned Gradle script and manifest, in platforms/wearos/app. */
export const APP_GRADLE = 'app.gradle'
export const APP_MANIFEST = 'app-manifest.xml'

/**
 * The app's own additions, in files the CLI never writes: a Gradle script
 * applied after this one, and a manifest added to every variant with
 * ManifestFiles.addStaticManifestFile (AGP 8.3.1 and later), which the
 * manifest merger gives the highest priority.
 */
const appIncludesGradle = `// App-owned additions ("wear sync" never writes these files): a Gradle script
// applied here, and a manifest merged into every variant with the highest priority.
if (file('${APP_GRADLE}').exists()) {
  apply from: '${APP_GRADLE}'
}
androidComponents {
  onVariants(selector().all()) { variant ->
    if (file('${APP_MANIFEST}').exists()) {
      variant.sources.manifests.addStaticManifestFile('${APP_MANIFEST}')
    }
  }
}
`

/**
 * Version code of the phone app. Play needs a watch APK's version code to be
 * unique across form factors, so the phone's starts at a base far above the
 * watch's build number and both can grow without meeting.
 */
export const phoneVersionCode = (build: number): number => PHONE_VERSION_CODE_BASE + build

const phoneBuildGradle = (ctx: PlatformContext): string => {
  const applicationId = applicationIdFor(ctx)
  const targetSdk = ctx.config.wearos?.targetSdkVersion ?? 35
  const versionName = ctx.config.version ?? '1.0.0'
  return `plugins {
  id 'com.android.application'
  id 'org.jetbrains.kotlin.android'
  id 'org.jetbrains.kotlin.plugin.compose'
}

${SIGNING_PREAMBLE}

android {
  // The application id is the watch app's: Play serves both under one
  // listing, and the Data Layer links the two apps by it.
  namespace '${applicationId}.phone'
  compileSdk ${targetSdk}

  defaultConfig {
    applicationId '${applicationId}'
    minSdk 26
    targetSdk ${targetSdk}
    // Distinct from the watch app's version code (Play requires it to be
    // unique across form factors): the build number above a fixed base.
    versionCode ${phoneVersionCode(ctx.config.build ?? 1)}
    versionName '${versionName}'
  }

${SIGNING_CONFIGS}

  buildTypes {
    release {
      minifyEnabled false
      if (hasReleaseSigning) {
        signingConfig signingConfigs.release
      }
    }
  }

  buildFeatures {
    compose true
  }
  compileOptions {
    sourceCompatibility JavaVersion.VERSION_17
    targetCompatibility JavaVersion.VERSION_17
  }
  kotlinOptions {
    jvmTarget = '17'
  }
}

dependencies {
  implementation platform('androidx.compose:compose-bom:${PHONE_COMPOSE_BOM}')
  implementation 'androidx.activity:activity-compose:1.9.3'
  implementation 'androidx.compose.material3:material3'
  implementation 'com.google.android.gms:play-services-wearable:${WEARABLE_VERSION}'
  // See the watch module: play-services-base brings an old Fragment.
  implementation 'androidx.fragment:fragment:${FRAGMENT_VERSION}'

  // Local JVM tests of the codec (org.json overrides the android.jar stub).
  testImplementation 'junit:junit:4.13.2'
  testImplementation 'org.json:json:20240303'
}
`
}

/** Every file of the phone module, which is generated only with the PhoneLink capability. */
const phoneModuleFiles = (
  ctx: PlatformContext,
  icon: ReturnType<typeof resolveIcon>,
): GeneratedFile[] => {
  const packagePath = PHONE_PACKAGE.replace(/\./g, '/')
  const sourceDir = `phone/src/main/java/${packagePath}`
  const testDir = `phone/src/test/java/${packagePath}`
  const resDir = 'phone/src/main/res'
  return [
    { path: 'phone/build.gradle', content: phoneBuildGradle(ctx) },
    {
      path: 'phone/src/main/AndroidManifest.xml',
      content: phoneManifestXml(xmlAttr(ctx.config.appName)),
    },
    { path: `${sourceDir}/WearPhoneLinkCodec.kt`, content: wearPhoneLinkCodecKt(PHONE_PACKAGE) },
    { path: `${sourceDir}/WearPhoneLink.kt`, content: phoneWearPhoneLinkKt() },
    // The launcher screen is the app's own: generated once, never overwritten.
    { path: `${sourceDir}/MainActivity.kt`, content: phoneMainActivityKt(), scaffold: true },
    {
      path: `${testDir}/WearPhoneLinkCodecTest.kt`,
      content: wearPhoneLinkCodecTestKt(PHONE_PACKAGE),
    },
    { path: `${resDir}/values/wear.xml`, content: phoneWearXml },
    { path: `${resDir}/raw/keep.xml`, content: keepXml },
    { path: `${resDir}/values/themes.xml`, content: phoneThemesXml },
    // The launcher icon is the watch app's.
    { path: `${resDir}/values/ic_launcher_background.xml`, content: iconBackgroundXml },
    { path: `${resDir}/mipmap-anydpi-v26/ic_launcher.xml`, content: adaptiveIconXml },
    { path: `${resDir}/mipmap-anydpi-v26/ic_launcher_round.xml`, content: adaptiveIconXml },
    {
      path: `${resDir}/drawable/ic_launcher_foreground.xml`,
      content: icon.configured ? bitmapForegroundInset : defaultForegroundVector,
    },
    ...(icon.configured
      ? [{ path: `${resDir}/drawable-nodpi/ic_launcher_art.png`, content: icon.png }]
      : []),
  ]
}

/** Whether an attached adb device is a phone: its build characteristics do not name a watch. */
const isPhoneDevice = async (deps: RunQueryDeps, serial: string): Promise<boolean> => {
  const result = await deps.capture('adb', [
    '-s',
    serial,
    'shell',
    'getprop',
    'ro.build.characteristics',
  ])
  const characteristics = result.stdout.trim()
  return result.code === 0 && characteristics !== '' && !characteristics.includes('watch')
}

/** Printed after a run with the PhoneLink capability when no phone is attached. */
export const NO_PHONE_NOTE =
  'The phone app was not installed: no Android phone is connected. ' +
  'Connect a phone with USB debugging on, run "gradle :phone:assembleDebug" in platforms/wearos, ' +
  `then "adb -s <phone serial> install -r ${PHONE_DEBUG_APK}" ("adb devices -l" lists the serial).`

/**
 * With the PhoneLink capability, installing the phone app is part of a run:
 * on each attached phone, or a note on the last step saying how to when there
 * is none.
 */
const withPhoneSteps = (plan: CommandSpec[], phones: AdbDevice[]): CommandSpec[] =>
  phones.length > 0
    ? [
        ...plan,
        ...phones.map(phone => ({
          command: 'adb',
          args: ['-s', phone.serial, 'install', '-r', PHONE_DEBUG_APK],
        })),
      ]
    : plan.map((spec, index) =>
        index === plan.length - 1 ? { ...spec, note: NO_PHONE_NOTE } : spec,
      )

export const wearosPlatform: PlatformDefinition = {
  name: 'wearos',
  displayName: 'Google Wear OS',
  docsUrl: 'https://developer.android.com/training/wearables/get-started/creating',
  appAssetDir: 'app/src/main/assets/app',
  generate: ctx => {
    const caps = resolveCapabilities(ctx.config)
    const packagePath = SHELL_PACKAGE.replace(/\./g, '/')
    const sourceDir = `app/src/main/java/${packagePath}`
    const testDir = `app/src/test/java/${packagePath}`
    const androidTestDir = `app/src/androidTest/java/${packagePath}`
    const resDir = 'app/src/main/res'
    const icon = resolveIcon(ctx)
    return withGeneratedMarkers([
      {
        path: 'settings.gradle',
        content: `pluginManagement {
  repositories {
    google()
    mavenCentral()
    gradlePluginPortal()
  }
}
dependencyResolutionManagement {
  repositories {
    google()
    mavenCentral()
  }
}
rootProject.name = '${gradleProjectName(ctx.config.appName)}'
include ':app'
${caps.phoneLink ? "include ':phone'\n" : ''}`,
      },
      {
        path: 'build.gradle',
        content: `plugins {
  id 'com.android.application' version '8.6.0' apply false
  id 'org.jetbrains.kotlin.android' version '${KOTLIN_VERSION}' apply false
  id 'org.jetbrains.kotlin.plugin.compose' version '${KOTLIN_VERSION}' apply false
${caps.push ? `  id 'com.google.gms.google-services' version '${GOOGLE_SERVICES_PLUGIN_VERSION}' apply false\n` : ''}}
`,
      },
      // The heap the Android Studio project template gives the Gradle daemon;
      // the default 512 MB runs out while dexing the health libraries.
      {
        path: 'gradle.properties',
        content: 'org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\nandroid.useAndroidX=true\n',
      },
      // compileSdk 35 needs Android Gradle Plugin 8.6.0+ and Gradle 8.7+:
      // developer.android.com/build/releases/about-agp. The wrapper JAR and
      // scripts come from "gradle wrapper" (docs.gradle.org/current/userguide/gradle_wrapper.html).
      {
        // "gradle wrapper" rewrites it when the wrapper scripts are created.
        path: 'gradle/wrapper/gradle-wrapper.properties',
        content: GRADLE_WRAPPER_PROPERTIES,
        toolRewrites: true,
      },
      { path: 'app/build.gradle', content: appBuildGradle(ctx) },
      { path: `${resDir}/values/themes.xml`, content: themesXml },
      { path: `${resDir}/drawable/splash_screen.xml`, content: splashScreenXml },
      { path: `${resDir}/values/ic_launcher_background.xml`, content: iconBackgroundXml },
      { path: `${resDir}/mipmap-anydpi-v26/ic_launcher.xml`, content: adaptiveIconXml },
      { path: `${resDir}/mipmap-anydpi-v26/ic_launcher_round.xml`, content: adaptiveIconXml },
      {
        path: `${resDir}/drawable/ic_launcher_foreground.xml`,
        content: icon.configured ? bitmapForegroundInset : defaultForegroundVector,
      },
      ...(icon.configured
        ? [{ path: `${resDir}/drawable-nodpi/ic_launcher_art.png`, content: icon.png }]
        : []),
      {
        path: 'app/src/main/AndroidManifest.xml',
        content: androidManifest(
          ctx.config.appName,
          caps,
          ctx.config.wearos?.targetSdkVersion ?? 35,
          caps.sessions ? sessionSubtype(ctx.config) : undefined,
        ),
      },
      { path: `${sourceDir}/MainActivity.kt`, content: mainActivityKt(SHELL_PACKAGE, caps) },
      {
        path: `${sourceDir}/WearRuntime.kt`,
        content: wearRuntimeKt(SHELL_PACKAGE, caps, ctx.config.network?.allow ?? []),
      },
      { path: `${sourceDir}/RenderModel.kt`, content: renderModelKt() },
      { path: `${sourceDir}/WearSnapshot.kt`, content: wearSnapshotKt() },
      { path: `${sourceDir}/WearPolicy.kt`, content: wearPolicyKt() },
      { path: `${sourceDir}/RenderTreeScreen.kt`, content: renderTreeScreenKt() },
      { path: `${sourceDir}/WearIcons.kt`, content: renderWearIconsKt() },
      { path: `${testDir}/RenderTreeParseTest.kt`, content: renderTreeParseTestKt() },
      { path: `${testDir}/WearIconsTest.kt`, content: wearIconsTestKt() },
      { path: `${testDir}/WearSnapshotTest.kt`, content: wearSnapshotTestKt() },
      { path: `${testDir}/WearPolicyTest.kt`, content: wearPolicyTestKt() },
      { path: `${testDir}/WearEngineTest.kt`, content: wearEngineTestKt() },
      // The SecureStorage sources exist only with the capability on; `wear sync`
      // deletes them when it is turned off again.
      ...(caps.secureStorage
        ? [
            { path: `${sourceDir}/SecureEnvelope.kt`, content: secureEnvelopeKt() },
            { path: `${sourceDir}/KeystoreCipher.kt`, content: keystoreCipherKt() },
            { path: `${testDir}/SecureEnvelopeTest.kt`, content: secureEnvelopeTestKt() },
            { path: `${resDir}/xml/${BACKUP_RULES}.xml`, content: backupRulesXml },
            { path: `${resDir}/xml/${EXTRACTION_RULES}.xml`, content: dataExtractionRulesXml },
          ]
        : []),
      // The Health sources exist only with the capability on; `wear sync` deletes
      // them when it is turned off again.
      ...(caps.health
        ? [
            { path: `${sourceDir}/WearHealthModel.kt`, content: wearHealthModelKt() },
            { path: `${sourceDir}/WearHealth.kt`, content: wearHealthKt() },
            { path: `${testDir}/WearHealthModelTest.kt`, content: wearHealthModelTestKt() },
          ]
        : []),
      // The Motion sources exist only with the capability on; `wear sync` deletes
      // them when it is turned off again.
      ...(caps.motion
        ? [
            { path: `${sourceDir}/WearMotionModel.kt`, content: wearMotionModelKt() },
            { path: `${sourceDir}/WearMotion.kt`, content: wearMotionKt() },
            { path: `${testDir}/WearMotionModelTest.kt`, content: wearMotionModelTestKt() },
          ]
        : []),
      // The Location sources exist only with the capability on; `wear sync` deletes
      // them when it is turned off again.
      ...(caps.location
        ? [
            { path: `${sourceDir}/WearLocationModel.kt`, content: wearLocationModelKt() },
            { path: `${sourceDir}/WearLocationSource.kt`, content: wearLocationKt() },
            { path: `${testDir}/WearLocationModelTest.kt`, content: wearLocationModelTestKt() },
          ]
        : []),
      // The Buttons sources exist only with the capability on; `wear sync` deletes
      // them when it is turned off again.
      ...(caps.buttons
        ? [
            { path: `${sourceDir}/WearButtonsModel.kt`, content: wearButtonsModelKt() },
            { path: `${sourceDir}/WearButtonsSource.kt`, content: wearButtonsKt() },
            { path: `${testDir}/WearButtonsModelTest.kt`, content: wearButtonsModelTestKt() },
          ]
        : []),
      // The Speech sources exist only with the capability on; `wear sync` deletes
      // them when it is turned off again.
      ...(caps.speech
        ? [
            { path: `${sourceDir}/WearSpeechModel.kt`, content: wearSpeechModelKt() },
            { path: `${sourceDir}/WearSpeechSource.kt`, content: wearSpeechKt() },
            { path: `${testDir}/WearSpeechModelTest.kt`, content: wearSpeechModelTestKt() },
          ]
        : []),
      // The SignIn sources exist only with the capability on; `wear sync` deletes
      // them when it is turned off again.
      ...(caps.signIn
        ? [
            { path: `${sourceDir}/WearSignInModel.kt`, content: wearSignInModelKt() },
            { path: `${sourceDir}/WearSignInSource.kt`, content: wearSignInKt() },
            { path: `${testDir}/WearSignInModelTest.kt`, content: wearSignInModelTestKt() },
          ]
        : []),
      // The Attestation sources exist only with the capability on; `wear sync`
      // deletes them when it is turned off again.
      ...(caps.attestation
        ? [
            { path: `${sourceDir}/WearAttestationModel.kt`, content: wearAttestationModelKt() },
            { path: `${sourceDir}/WearAttestationSource.kt`, content: wearAttestationKt() },
            {
              path: `${testDir}/WearAttestationModelTest.kt`,
              content: wearAttestationModelTestKt(),
            },
          ]
        : []),
      // The Notifications sources exist only with the capability on; `wear sync`
      // deletes them when it is turned off again.
      ...(caps.notifications
        ? [
            { path: `${sourceDir}/WearNotificationsStore.kt`, content: wearNotificationsStoreKt() },
            {
              path: `${sourceDir}/WearNotifications.kt`,
              content: wearNotificationsKt(applicationIdFor(ctx), SHELL_PACKAGE, caps.push),
            },
            {
              path: `${testDir}/WearNotificationsStoreTest.kt`,
              content: wearNotificationsStoreTestKt(),
            },
            { path: `${resDir}/drawable/wearjs_notification.xml`, content: notificationIconXml },
          ]
        : []),
      // The Sessions sources and icon exist only with the capability on; `wear sync`
      // deletes them when it is turned off again.
      ...(caps.sessions
        ? [
            { path: `${sourceDir}/WearSessionModel.kt`, content: wearSessionModelKt() },
            {
              path: `${sourceDir}/WearSessions.kt`,
              content: wearSessionsKt(applicationIdFor(ctx), SHELL_PACKAGE),
            },
            { path: `${testDir}/WearSessionModelTest.kt`, content: wearSessionModelTestKt() },
            { path: `${resDir}/drawable/wearjs_session.xml`, content: sessionIconXml },
          ]
        : []),
      // The push sources and the Firebase client configuration exist only with
      // the capability on; `wear sync` deletes them when it is turned off again.
      ...(caps.push
        ? [
            { path: `${sourceDir}/WearPushModel.kt`, content: wearPushModelKt() },
            { path: `${sourceDir}/WearPush.kt`, content: wearPushKt(applicationIdFor(ctx)) },
            { path: `${testDir}/WearPushModelTest.kt`, content: wearPushModelTestKt() },
            { path: GOOGLE_SERVICES_TARGET, content: googleServicesContent(ctx) },
          ]
        : []),
      // The PhoneLink sources exist only with the capability on: the watch side
      // with its capability declaration, and the phone module that is the other
      // end of the wire format. `wear sync` deletes the managed ones when it is
      // turned off again; the phone's MainActivity is yours and stays.
      ...(caps.phoneLink
        ? [
            { path: `${sourceDir}/WearPhoneLinkCodec.kt`, content: wearPhoneLinkCodecKt() },
            { path: `${sourceDir}/WearPhoneLink.kt`, content: wearPhoneLinkKt() },
            { path: `${testDir}/WearPhoneLinkCodecTest.kt`, content: wearPhoneLinkCodecTestKt() },
            { path: `${resDir}/values/wear.xml`, content: watchWearXml },
            { path: `${resDir}/raw/keep.xml`, content: keepXml },
            ...phoneModuleFiles(ctx, icon),
          ]
        : []),
      // The development channel is a source set: the debug variant has the
      // channel, the release variant a stand-in that does nothing.
      { path: devChannelPath('debug', packagePath), content: wearDevChannelDebugKt(SHELL_PACKAGE) },
      {
        path: devChannelPath('release', packagePath),
        content: wearDevChannelReleaseKt(SHELL_PACKAGE),
      },
      { path: devChannelTestPath(packagePath), content: devChannelTestKt() },
      {
        // It drives the starter screen, so it is the app's to change: created
        // once, never overwritten.
        path: `${androidTestDir}/RenderInteractionTest.kt`,
        content: renderInteractionTestKt(),
        scaffold: true,
      },
      {
        path: 'app/src/main/java/wearjs/app/AppPlugins.kt',
        content: appPluginsKt,
        scaffold: true,
      },
      { path: 'app/src/main/assets/bootstrap.js', content: makeBootstrapJs('wearos') },
      // The images of image nodes, next to the bundle: AssetManager opens
      // them as app/assets/<name>.
      ...assetFiles(ctx, 'app/src/main/assets/app'),
      {
        path: '.gitignore',
        // The signing settings and keys must never be committed. "wear sync"
        // copies google-services.json in from wearos.googleServicesFile.
        content: `.gradle/\nbuild/\napp/build/\nlocal.properties\n${KEYSTORE_PROPERTIES}\n*.jks\n*.keystore\n${GOOGLE_SERVICES_TARGET}\n.wear/orig/\n`,
      },
    ])
  },
  buildCommands: (ctx, options: TargetOptions = {}) => {
    if (options.release) {
      if (options.device) {
        throw new Error(
          '--release builds the Play Store bundle and cannot be combined with --device.',
        )
      }
      requireKeystoreProperties(ctx)
      return [{ command: gradleCommand(ctx), args: ['bundleRelease'] }]
    }
    return [{ command: gradleCommand(ctx), args: ['assembleDebug'] }]
  },
  releaseSummary: ctx =>
    resolveCapabilities(ctx.config).phoneLink
      ? [
          `Signed watch app bundle: platforms/wearos/${RELEASE_BUNDLE}`,
          `Signed phone app bundle: platforms/wearos/${PHONE_RELEASE_BUNDLE}`,
          'Upload each to a release of its form factor in the Play Console (same application id, different version codes); see https://developer.android.com/studio/publish/upload-bundle',
        ]
      : [
          `Signed app bundle: platforms/wearos/${RELEASE_BUNDLE}`,
          'Upload it to a release in the Play Console; see https://developer.android.com/studio/publish/upload-bundle',
        ],
  runCommands: async (ctx, deps, options: TargetOptions = {}) => {
    const devices = await deps.capture('adb', ['devices', '-l'])
    const connected = parseAdbDevices(devices.stdout).filter(d => d.state === 'device')
    const applicationId = applicationIdFor(ctx)
    // With PhoneLink, a connected phone is not a watch: it gets the phone app, and
    // the watch is chosen among the rest. A development launch keeps its one target.
    const phoneLink = resolveCapabilities(ctx.config).phoneLink && !options.launch
    const phones: AdbDevice[] = []
    const watches: AdbDevice[] = []
    for (const d of connected) {
      ;(phoneLink && (await isPhoneDevice(deps, d.serial)) ? phones : watches).push(d)
    }
    const attached = watches
    if (options.launch) {
      // A development launch: a debug build on exactly one device. The channel
      // settings go into a file in the app's private storage, written as the app
      // with `run-as` (debuggable builds only), which the app reads once and
      // deletes when it starts; `-S` stops a running copy first. Intent extras
      // would come from any app that can start the exported activity.
      const target = pickWearTarget(attached, options.device, options.deviceId)
      const { devChannel, reversePort } = options.launch
      const adb = ['-s', target.serial]
      return [
        { command: gradleCommand(ctx), args: ['assembleDebug'] },
        {
          command: 'adb',
          args: [...adb, 'install', '-r', 'app/build/outputs/apk/debug/app-debug.apk'],
        },
        // A physical watch reaches the host's port only through this rule
        // (developer.android.com/tools/adb, port forwarding); an emulator uses 10.0.2.2.
        ...(target.physical && reversePort !== undefined
          ? [
              {
                command: 'adb',
                args: [...adb, 'reverse', `tcp:${reversePort}`, `tcp:${reversePort}`],
                launch: true,
              },
            ]
          : []),
        ...(devChannel !== undefined
          ? [
              {
                command: 'adb',
                args: [...adb, 'shell', devConfigShellCommand(applicationId, devChannel)],
                launch: true,
              },
            ]
          : []),
        {
          command: 'adb',
          args: [...adb, 'shell', 'am', 'start', '-S', '-n', `${applicationId}/${ACTIVITY_CLASS}`],
          launch: true,
        },
      ]
    }
    if (!options.device) {
      if (attached.length === 0) {
        throw new Error(
          'No Wear OS device or emulator connected ("adb devices" lists none). ' +
            'Start one from Android Studio > Device Manager, then rerun.',
        )
      }
      if (phoneLink) {
        // Phones and watches are both attached, so each step names its device.
        const watch = attached[0]
        return withPhoneSteps(
          [
            {
              command: gradleCommand(ctx),
              args: phones.length > 0 ? ['assembleDebug'] : [':app:assembleDebug'],
            },
            { command: 'adb', args: ['-s', watch.serial, 'install', '-r', APP_DEBUG_APK] },
            {
              command: 'adb',
              args: [
                '-s',
                watch.serial,
                'shell',
                'am',
                'start',
                '-n',
                `${applicationId}/${ACTIVITY_CLASS}`,
              ],
            },
          ],
          phones,
        )
      }
      // One device, named in every step: "gradle installDebug" installs on every
      // attached device, and a bare adb command fails when more than one is
      // attached. An emulator comes first, as for "wear dev --target wearos".
      const target = attached.find(d => isEmulator(d.serial)) ?? attached[0]
      return [
        { command: gradleCommand(ctx), args: ['assembleDebug'] },
        { command: 'adb', args: ['-s', target.serial, 'install', '-r', APP_DEBUG_APK] },
        {
          command: 'adb',
          args: [
            '-s',
            target.serial,
            'shell',
            'am',
            'start',
            '-n',
            `${applicationId}/${ACTIVITY_CLASS}`,
          ],
        },
      ]
    }
    const watch = matchWatch(attached, options.device)
    if (!watch) {
      throw noWatchError(options.device)
    }
    // ANDROID_SERIAL is not available here, so install with adb directly to
    // reach exactly this watch rather than every connected device.
    const plan: CommandSpec[] = [
      {
        command: gradleCommand(ctx),
        args: phoneLink && phones.length === 0 ? [':app:assembleDebug'] : ['assembleDebug'],
      },
      {
        command: 'adb',
        args: ['-s', watch.serial, 'install', '-r', APP_DEBUG_APK],
      },
      {
        command: 'adb',
        args: [
          '-s',
          watch.serial,
          'shell',
          'am',
          'start',
          '-n',
          `${applicationId}/${ACTIVITY_CLASS}`,
        ],
      },
    ]
    return phoneLink ? withPhoneSteps(plan, phones) : plan
  },
  listDevices: async deps => {
    const devices = await deps.capture('adb', ['devices', '-l'])
    if (devices.code !== 0) {
      return []
    }
    return parseAdbDevices(devices.stdout).map((d): DeviceListing => ({
      platform: 'wearos',
      name: d.model || d.serial,
      kind: isEmulator(d.serial) ? 'simulator' : 'physical',
      state: d.state === 'device' ? 'ready' : d.state,
      id: d.serial,
    }))
  },
  tools: [
    { command: 'gradle', hint: 'Gradle — https://gradle.org/install (or use Android Studio)' },
    { command: 'adb', hint: 'Android SDK platform-tools — https://developer.android.com/studio' },
  ],
  notes: [
    'Wear OS has no WebView, so the shell runs your bundled app in Rhino and renders with Compose for Wear OS. Samsung Galaxy Watch 4+ runs Wear OS.',
    `The project pins Gradle ${GRADLE_VERSION} in gradle/wrapper/gradle-wrapper.properties and "wear sync" keeps that pin. The wrapper scripts and JAR are not generated: run "gradle wrapper --gradle-version ${GRADLE_VERSION}" in platforms/wearos once (without the version, the wrapper task writes the system Gradle with the pinned checksum, which the download then fails) and commit gradlew, gradlew.bat and gradle/wrapper/gradle-wrapper.jar. "wear build" and "wear run" use ./gradlew when it exists.`,
    'Set "icon" in wear.config.json to a 1024x1024 opaque PNG to replace the default launcher icon and splash image. "wear build wearos --release" produces a signed app bundle for Google Play once platforms/wearos/keystore.properties describes your upload key; the command prints how when it is missing.',
  ],
}
