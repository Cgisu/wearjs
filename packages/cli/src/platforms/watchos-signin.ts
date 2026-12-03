/**
 * Swift source of the SignIn plugin on watchOS, generated into the shell only
 * when `capabilities.signIn` is on: Sign in with Apple through
 * ASAuthorizationController (only with `watchos.signInWithApple`, which also
 * adds the entitlement) and OAuth 2 with PKCE through ASWebAuthenticationSession
 * on the watch. Results carry credentials; nothing in this file prints them.
 */

import { renderNativeFile } from './native-files'

export const wearSignInSwift = (signInWithApple: boolean): string =>
  renderNativeFile('plugins/sign-in/watchos/WearSignIn.swift', {
    tokens: { APPLE_ENABLED: signInWithApple ? 'true' : 'false' },
  })
