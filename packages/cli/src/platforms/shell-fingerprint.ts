/**
 * The shell fingerprint: one value that changes whenever a managed file of a
 * generated project changes (a capability, a plugin, an image, the
 * configuration the constants file holds, the CLI's own sources). A
 * development build carries it, the development channel sends it in its
 * hello, and `wear dev` reloads a script only into an app whose fingerprint
 * equals the one it computes from the project, so a new script never runs
 * against native handlers or resources the installed app does not have.
 *
 * The value is the SHA-256 of the sorted lines `<path>\0<SHA-256 of the
 * content>` of every managed file the generator returns except the
 * fingerprint file itself, first 16 hex digits. The bundle is not a
 * generated file, so a reload does not change it.
 */
import { createHash } from 'crypto'
import { withGeneratedMarker } from './marker'
import type { GeneratedFile, PlatformName } from './types'

/** What a fingerprint looks like: 16 lowercase hex digits. */
export const SHELL_FINGERPRINT = /^[0-9a-f]{16}$/

/**
 * Where each platform keeps the value. On Wear OS the file is in the debug
 * source set only, as the development channel is.
 */
export const SHELL_FINGERPRINT_PATH: Readonly<Record<PlatformName, string>> = {
  watchos: 'Sources/WearShellFingerprint.swift',
  wearos: 'app/src/debug/java/wearjs/shell/WearShellFingerprint.kt',
}

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

/** The fingerprint of a generated project: its managed files, the fingerprint file left out. */
export const shellFingerprint = (files: readonly GeneratedFile[], platform: PlatformName): string =>
  sha256(
    files
      .filter(file => !file.scaffold && file.path !== SHELL_FINGERPRINT_PATH[platform])
      .map(file => `${file.path}\0${sha256(file.content)}`)
      .sort()
      .join('\n'),
  ).slice(0, 16)

const fingerprintSource = (platform: PlatformName, value: string): string =>
  platform === 'watchos'
    ? `#if DEBUG
/// The fingerprint of the native project this development build was made
/// from. The development channel sends it in its hello; \`wear dev\` reloads a
/// script only into an app whose fingerprint matches the project.
let wearShellFingerprint = "${value}"
#endif
`
    : `package wearjs.shell

/**
 * The fingerprint of the native project this development build was made
 * from. The development channel sends it in its hello; \`wear dev\` reloads a
 * script only into an app whose fingerprint matches the project.
 */
internal const val WEAR_SHELL_FINGERPRINT = "${value}"
`

/** The files of a generated project followed by its fingerprint file. */
export const withShellFingerprint = (
  platform: PlatformName,
  files: GeneratedFile[],
): GeneratedFile[] => {
  // Two plugins, or a plugin and the shell, that would write one path.
  const seen = new Set<string>()
  for (const file of files) {
    if (seen.has(file.path)) {
      throw new Error(
        `Two parts of the ${platform} project write ${file.path}; rename one of them.`,
      )
    }
    seen.add(file.path)
  }
  return [
    ...files,
    withGeneratedMarker({
      path: SHELL_FINGERPRINT_PATH[platform],
      content: fingerprintSource(platform, shellFingerprint(files, platform)),
    }),
  ]
}

/** The fingerprint a generated project's file list declares, or `undefined` when it has none. */
export const declaredShellFingerprint = (
  files: readonly GeneratedFile[],
  platform: PlatformName,
): string | undefined => {
  const file = files.find(item => item.path === SHELL_FINGERPRINT_PATH[platform])
  const match = file && /"([0-9a-f]{16})"/.exec(file.content.toString())
  return match ? match[1] : undefined
}
