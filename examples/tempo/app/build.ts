// What this build of the app is, read from wear.config.json when it is
// bundled: its name and version, and whether it has accounts.
import { appName, capabilities, version } from '../wear.config.json'

export const APP_LABEL = `${appName} ${version}`

/**
 * Without `capabilities.signIn` the app has no account: no Account section in
 * Settings, no route to a sign-in, and nothing is sent to a server.
 */
export const HAS_ACCOUNTS = (capabilities as { signIn?: boolean }).signIn === true
