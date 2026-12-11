/**
 * The development channel of the Wear OS shell: how an app started by
 * `wear dev --target wearos` reaches the dev server's device sessions.
 *
 * The channel is a source set, not a flag: `app/src/debug` holds the real
 * class and `app/src/release` a stand-in with the same entry points that does
 * nothing and has no network code, so `main` compiles for both variants and a
 * release APK contains no channel.
 *
 * Constraints that shape it:
 * - An Android emulator reaches the host's loopback interface as 10.0.2.2
 *   (developer.android.com/studio/run/emulator-networking). A physical watch
 *   reaches a host port after `adb reverse tcp:<port> tcp:<port>`, as
 *   127.0.0.1:<port> (developer.android.com/tools/adb, port forwarding). The
 *   CLI chooses the base URL.
 * - The settings (server, token, client id) are a file in the app's private
 *   storage, not extras of the launching intent: the exported launcher
 *   activity takes intents from any app on the watch, while only the app
 *   itself, and `adb shell run-as` for a debuggable build, can write that
 *   file. The app reads it and deletes it when it starts, and keeps the
 *   settings for the rest of the process.
 * - Cleartext HTTP is allowed in debug builds only, by the manifest
 *   placeholder in app/build.gradle (usesCleartextTraffic).
 * - Rhino contexts are bound to one thread, so network work runs on its own
 *   threads and commands are handed to the engine thread through the runtime.
 *
 * Reload: the server sends an instruction, {"channel":"reload","bundle":"<id>"},
 * in the same array as the protocol commands. The channel recognises it by its
 * channel key and does not hand it to JavaScript. The script comes from one
 * place only, the bundle route of the dev server, at most 8 MB, and only when
 * the build id in the response header is the one the instruction names. The
 * restart itself is an extension of WearRuntime in this source set, so the
 * release variant contains no way to replace the script.
 */
import { devTransportScript } from './dev-transport-script'
import { readNativeFile, renderNativeFile, withKotlinPackage } from './native-files'

/**
 * The channel file: `key=value` lines in the app's no-backup directory
 * (Context.noBackupFilesDir, `no_backup/` under the app's data directory,
 * where `run-as` starts).
 */
export const DEV_CONFIG = {
  directory: 'no_backup',
  file: 'wear-dev-channel.properties',
  keys: { server: 'server', token: 'token', client: 'client' },
} as const

/** The largest channel file the app reads. */
export const MAX_DEV_CONFIG_BYTES = 4096

/** Characters a value may have: it is one line of the channel file, read as Java properties. */
const SAFE_DEV_VALUE = /^[A-Za-z0-9:/._-]+$/
const APPLICATION_ID = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/

/**
 * The `adb shell` command that writes the channel file as the app from its
 * standard input ({@link devConfigInput}), so the token is not part of any
 * command line on the computer or on the watch. `run-as` works for a
 * debuggable build only (developer.android.com/tools/adb), and runs in the
 * app's data directory. The application id is checked first, so nothing in
 * the line is interpreted by a shell.
 */
export const devConfigShellCommand = (applicationId: string): string => {
  if (!APPLICATION_ID.test(applicationId)) {
    throw new Error(`"${applicationId}" is not an Android application id`)
  }
  const target = `${DEV_CONFIG.directory}/${DEV_CONFIG.file}`
  return `run-as ${applicationId} sh -c 'umask 077; mkdir -p ${DEV_CONFIG.directory} && cat > ${target}'`
}

/**
 * The text of the channel file, one `key=value` line per setting, that
 * {@link devConfigShellCommand} reads from its standard input. A value with
 * another character, a line break among them, would change the file's lines.
 */
export const devConfigInput = (values: { server: string; token: string; client: string }): string =>
  (Object.keys(DEV_CONFIG.keys) as (keyof typeof DEV_CONFIG.keys)[])
    .map(key => {
      const value = values[key]
      if (!SAFE_DEV_VALUE.test(value)) {
        throw new Error(
          `the development channel ${key} "${value}" has characters the channel file cannot hold`,
        )
      }
      return `${DEV_CONFIG.keys[key]}=${value}\n`
    })
    .join('')

/** Route of the dev server that serves the current device bundle. */
export const BUNDLE_ROUTE = '/__wear/device/bundle'
/** Response header of that route: the id of the build the body is. */
export const BUNDLE_ID_HEADER = 'X-Wear-Bundle-Id'
/** A development build refuses a script larger than this; a device bundle is a few hundred kB. */
export const MAX_BUNDLE_BYTES = 8 * 1024 * 1024

/** Relative path of the channel in a source set (`debug`, `release` or `measure`). */
export const devChannelPath = (
  variant: 'debug' | 'release' | 'measure',
  packagePath: string,
): string => `app/src/${variant}/java/${packagePath}/WearDevChannel.kt`

/** The debug variant: configuration, protocol helpers, HTTP seam and the channel. */
export const wearDevChannelDebugKt = (packageName: string): string =>
  withKotlinPackage(
    renderNativeFile('wearos/debug/WearDevChannel.kt', {
      tokens: {
        DEV_CONFIG_FILE: DEV_CONFIG.file,
        MAX_DEV_CONFIG_BYTES: String(MAX_DEV_CONFIG_BYTES),
        DEV_CONFIG_KEY_SERVER: DEV_CONFIG.keys.server,
        DEV_CONFIG_KEY_TOKEN: DEV_CONFIG.keys.token,
        DEV_CONFIG_KEY_CLIENT: DEV_CONFIG.keys.client,
        BUNDLE_ROUTE: BUNDLE_ROUTE,
        BUNDLE_ID_HEADER: BUNDLE_ID_HEADER,
        MAX_BUNDLE_BYTES: String(MAX_BUNDLE_BYTES),
        DEV_TRANSPORT_SCRIPT: devTransportScript,
      },
    }),
    packageName,
  )

/** The release variant: the same entry points, no behaviour and no network code. */
export const wearDevChannelReleaseKt = (packageName: string): string =>
  withKotlinPackage(readNativeFile('wearos/release/WearDevChannel.kt'), packageName)
