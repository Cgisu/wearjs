import { getPlatformDefinition } from '../platforms'
import type { PlatformName } from '../platforms'
import { declaredShellFingerprint } from '../platforms/shell-fingerprint'
import { platformContext } from './add'

/**
 * The shell fingerprint a development build of the project would carry now:
 * the generator runs (it writes nothing) and the value of its fingerprint
 * file is returned. Throws when the project cannot be generated for the
 * platform, which `wear sync` would refuse too.
 */
export function projectShellFingerprint(projectDir: string, platform: string): string {
  const definition = getPlatformDefinition(platform)
  const files = definition.generate(platformContext(projectDir, definition))
  const value = declaredShellFingerprint(files, definition.name as PlatformName)
  if (value === undefined) {
    throw new Error(`the ${definition.name} project has no shell fingerprint`)
  }
  return value
}

/** What `wear dev` prints, and sends as an `error` event, instead of reloading an app built from another native project. */
export const shellMismatchMessage = (device: string, platform: string): string =>
  `The app on ${device} was built from an older native project than this one ` +
  '(wear.config.json, a plugin or the CLI changed since). ' +
  `Run "wear run ${platform}" to rebuild and install it; the running script was left as it is.`
