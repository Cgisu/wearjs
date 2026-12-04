import type { WearPluginDescriptor } from '../descriptor'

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

export const SIGN_IN = {
  descriptor: 1,
  name: 'SignIn',
  capabilities: [
    {
      key: 'signIn',
      description:
        'Sign-in through @wearjs/plugin-sign-in. On watchOS Sign in with Apple (its entitlement only with `watchos.signInWithApple`) and OAuth in a web session on the watch; on Wear OS Credential Manager with Google accounts and saved passwords, and OAuth with the browser step on the phone (androidx.credentials, googleid and wear-phone-interactions).',
    },
  ],
  config: [
    {
      path: 'watchos.signInWithApple',
      type: 'boolean',
      default: false,
      description:
        'With `capabilities.signIn`, adds the Sign in with Apple entitlement (`com.apple.developer.applesignin`) to the watch app. The App ID needs the Sign in with Apple capability in the developer account first, or builds for a real watch fail. Off, `SignIn.signInWithPlatform` rejects on watchOS and web sign-in still works.',
      example: true,
    },
  ],
  js: { api: 'SignIn', dev: 'DevSignIn' },
  watchos: {
    plugin: 'WearSignInPlugin',
    sources: [
      { from: 'native/watchos/WearSignInPlugin.swift' },
      { from: 'native/watchos/WearSignIn.swift' },
    ],
    // Only when asked for: a build for a real watch fails unless the App ID
    // has the capability, and web sign-in does not need it.
    entitlements: [
      {
        key: 'com.apple.developer.applesignin',
        value: ['Default'],
        when: { config: 'watchos.signInWithApple', equals: true },
      },
    ],
  },
  wearos: {
    plugin: 'wearjs.shell.WearSignInPlugin',
    sources: [
      { from: 'native/wearos/WearSignInPlugin.kt' },
      { from: 'native/wearos/WearSignInModel.kt' },
      { from: 'native/wearos/WearSignInSource.kt' },
    ],
    tests: [{ from: 'native/wearos/tests/WearSignInModelTest.kt' }],
    dependencies: [
      {
        notation: `androidx.credentials:credentials:${CREDENTIALS_VERSION}`,
        comment:
          'SignIn plugin: Credential Manager with its Google Play services provider,\nSign in with Google, and RemoteAuthClient for OAuth on the phone. googleid\nstays at 1.1.1: 1.2.x carries Kotlin 2.4 metadata, which Kotlin 2.1 rejects.',
      },
      { notation: `androidx.credentials:credentials-play-services-auth:${CREDENTIALS_VERSION}` },
      {
        notation: `com.google.android.libraries.identity.googleid:googleid:${GOOGLE_ID_VERSION}`,
      },
      { notation: `androidx.wear:wear-phone-interactions:${WEAR_PHONE_INTERACTIONS_VERSION}` },
    ],
  },
} as const satisfies WearPluginDescriptor
