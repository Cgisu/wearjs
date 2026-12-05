/**
 * Swift source of the SignIn plugin on watchOS, generated into the shell only
 * when `capabilities.signIn` is on: Sign in with Apple through
 * ASAuthorizationController (only with `watchos.signInWithApple`, which also
 * adds the entitlement) and OAuth 2 with PKCE through ASWebAuthenticationSession
 * on the watch. Results carry credentials; nothing in this file prints them.
 */

import { readRepoPluginFile } from './native-files'

/**
 * The source is the same for every project: whether Sign in with Apple is on
 * (`watchos.signInWithApple`) is read from the generated constants
 * (`WearGenerated.SignIn.appleEnabled`, shell-constants.ts).
 */
export const wearSignInSwift = (): string =>
  readRepoPluginFile('sign-in', 'watchos/WearSignIn.swift')
