# Sign-in reference

The details of `@wearjs/plugin-sign-in`. The signatures are in the
[API reference](../../../docs/api/plugin-sign-in.md).

Sign-in on the watch:
[Sign in with Apple](https://developer.apple.com/documentation/authenticationservices/asauthorizationappleidprovider)
and OAuth in an
[ASWebAuthenticationSession](https://developer.apple.com/documentation/authenticationservices/aswebauthenticationsession)
on watchOS;
[Credential Manager](https://developer.android.com/identity/sign-in/credential-manager)
(Google accounts, saved passwords) and OAuth through
[RemoteAuthClient](https://developer.android.com/training/wearables/apps/auth-wear),
with the browser step on the phone, on Wear OS.

The plugin hands credentials to the script and keeps none. The app sends
them to its own server, which verifies them and answers with the app's
session; the app keeps that session in `@wearjs/plugin-secure-storage`.

## Example

```ts
import { SignIn } from '@wearjs/plugin-sign-in'
import { SecureStorage } from '@wearjs/plugin-secure-storage'

const { platform, web } = await SignIn.getAvailability()
if (platform) {
  const credential = await SignIn.signInWithPlatform({
    scopes: ['email', 'name'],
    googleServerClientId: 'SERVER_CLIENT_ID.apps.googleusercontent.com',
  })
  // The server verifies credential.idToken and returns the app's own session.
  const response = await fetch('https://api.example.com/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credential),
  })
  const { session } = await response.json()
  await SecureStorage.set({ key: 'session', value: session })
} else if (web) {
  const grant = await SignIn.signInWithWeb({
    authorizationUrl: 'https://auth.example.com/authorize',
    clientId: 'watch-app',
    scope: 'openid profile',
    callbackScheme: 'com.example.app',
  })
  // { code, codeVerifier, redirectUri, state } go to the server, which
  // exchanges the code for tokens; the watch does not.
}
```

## Methods

| Method                                                                   | Result                                                                 |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `getAvailability()`                                                      | `{ platform, password, web }`                                          |
| `signInWithPlatform({ scopes?, nonce?, googleServerClientId? })`         | `{ provider, userId, idToken, authorizationCode?, email?, name? }`     |
| `getCredentialState({ userId })`                                         | `{ state }`: `authorized`, `revoked`, `notFound` or `transferred`      |
| `signInWithPassword()`                                                   | `{ username, password }`                                               |
| `signInWithWeb({ authorizationUrl, clientId, scope?, callbackScheme? })` | `{ code, codeVerifier, redirectUri, state }`                           |
| `signOut()`                                                              | nothing                                                                |
| `addListener('revoked', listener)`                                       | a handle; `revoked` fires when the user stops using Sign in with Apple |

|                      | watchOS                                            | Wear OS                                                    |
| -------------------- | -------------------------------------------------- | ---------------------------------------------------------- |
| `signInWithPlatform` | Sign in with Apple, with `watchos.signInWithApple` | Google accounts through Credential Manager                 |
| `getCredentialState` | the Apple ID credential state                      | rejects: not available on Wear OS                          |
| `signInWithPassword` | rejects: not available on watchOS                  | saved passwords through Credential Manager                 |
| `signInWithWeb`      | the page opens on the watch                        | the page opens on the paired phone                         |
| `signOut`            | resolves; Apple has no sign-out call               | clears Credential Manager's state (`clearCredentialState`) |

### Platform sign-in

- `provider` is `apple` or `google`. `userId` is Apple's stable user
  identifier, or the `sub` claim of the Google id token, read from the token
  without verifying it. `idToken` is a JWT; `authorizationCode` comes from
  Apple only.
- `scopes` asks for `email` and `name`. Apple shares them on the first
  authorization of the app only; a later sign-in returns neither, so the
  server keeps them the first time. On Wear OS the scopes are not sent:
  `email` (the credential's `id`) and `name` (its `displayName`) come with
  every sign-in that has them.
- `nonce` goes into the id token as given; it has at most 256 characters. A server that issues one
  compares it with the token's `nonce` claim.
- `googleServerClientId` is the OAuth client id of the app's server (a web
  client id in the Google Cloud console). Wear OS needs it:
  `SignIn.signInWithPlatform needs googleServerClientId on Wear OS`.
  watchOS ignores it.
- The id token is a claim, not a proof, until the app's server verifies its
  signature, issuer, audience, expiry and nonce. Never trust `userId` or
  `email` on the watch for anything the server decides.

### Web sign-in

`signInWithWeb` runs the OAuth 2 authorization code flow with PKCE (S256).
The shell creates the code verifier, the challenge and the `state` with the
platform's secure random source, opens the provider's page, checks that the
`state` it gets back is the one it sent, and resolves with the code. The
app's server exchanges `code`, `codeVerifier` and `redirectUri` for tokens at
the provider's token endpoint; the watch makes no token request.

- `authorizationUrl` is the provider's authorization endpoint: `https`, no
  fragment, at most 2048 characters, and none of the parameters the plugin
  adds (`response_type`, `client_id`, `redirect_uri`, `code_challenge`,
  `code_challenge_method`, `state`, `scope`).
- `scope` is space-separated OAuth scopes, at most 1024 characters.
- `callbackScheme` is a custom URL scheme such as `com.example.app`, not
  `http` or `https`, at most 64 characters. watchOS needs it and redirects to
  `<callbackScheme>:/oauth`; register that redirect URI with the provider.
- On Wear OS the redirect is fixed by the platform:
  `https://wear.googleapis.com/3p_auth/<application id>` (or the
  `wear.googleapis-cn.com` host on builds for China). `callbackScheme` is not
  used there. Register that URI with the provider; `redirectUri` in the
  result is the one the request used.
- A provider that answers with an `error` parameter rejects the call with
  `SignIn.signInWithWeb failed: <error>`, for example `access_denied`.

### Keeping the session

The plugin stores nothing. Keep what the server returns in secure storage,
and remove it on sign-out:

```ts
await SecureStorage.set({ key: 'session', value: session })
// …
await SignIn.signOut()
await SecureStorage.remove({ key: 'session' })
```

On watchOS, check the Apple credential when the app starts and listen for
`revoked`; a revoked or missing credential signs the user out:

```ts
const { state } = await SignIn.getCredentialState({ userId })
if (state !== 'authorized') await SecureStorage.remove({ key: 'session' })
await SignIn.addListener('revoked', () => SecureStorage.remove({ key: 'session' }))
```

## Store rules

- App Review guideline 4.8: an app that offers a third-party or social
  login (Google, a web sign-in with another account) also offers another
  login service as an equivalent option. That service limits data collection
  to the name and email address, lets users keep the email address private,
  and does not collect interactions with the app for advertising without
  consent. Sign in with Apple is one such service. The guideline lists
  exceptions: accounts of the company itself, education or enterprise
  accounts, government ID, and clients of a specific third-party service.
- Wear OS app quality: never ask the user to type a password on the watch,
  offer at least two ways to sign in, and keep a guest mode wherever the app
  can work without an account. Credential Manager and the phone's browser
  cover the first two.
- Credential Manager on a watch needs a recent Wear OS version and Google
  Play services. Check `getAvailability()` and fall back to web sign-in.
- Sign in with Apple needs the capability on the App ID of the watch app
  (`<bundle id>.watchkitapp`) in the Apple Developer account. With automatic
  signing, signing in to Xcode with the team's account and building once
  lets Xcode add it. Without it the watch shows "Sign Up Not Completed" and
  the call rejects with the "not set up" message below.
- On watchOS, Sign in with Apple needs a passcode on the watch. Without one
  the system asks the user to create one, and the call ends as `cancelled`.

## Native handler contract

Each shell registers a `SignIn` handler. A call made while the capability is
off fails with the "disabled" message (`code` `DISABLED`) that names `capabilities.signIn`.

| Method               | Args                                                              | Result                                                                         |
| -------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `getAvailability`    | —                                                                 | `{ "platform", "password", "web" }`                                            |
| `signInWithPlatform` | `{ "scopes", "nonce"?, "googleServerClientId"? }`                 | `{ "provider", "userId", "idToken", "authorizationCode"?, "email"?, "name"? }` |
| `getCredentialState` | `{ "userId" }`                                                    | `{ "state" }`                                                                  |
| `signInWithPassword` | —                                                                 | `{ "username", "password" }`                                                   |
| `signInWithWeb`      | `{ "authorizationUrl", "clientId", "scope"?, "callbackScheme"? }` | `{ "code", "codeVerifier", "redirectUri", "state" }`                           |
| `signOut`            | —                                                                 | —                                                                              |

Event: `revoked` with `{}` (watchOS).

One sign-in of a kind runs at a time: `signInWithPlatform` and
`signInWithPassword` share one slot (the system sheet), `signInWithWeb` has
its own. A second call while one waits rejects with
`SignIn.<method> failed: a sign-in is already in progress`.

Rejections, each starting with `SignIn.<method> failed: `, with the `code`
of the `WearError` in brackets:

- `cancelled` (`CANCELLED`): the user closed the sheet or the page (watchOS
  `ASAuthorizationError` 1001 and `ASWebAuthenticationSessionError` 1;
  Wear OS `GetCredentialCancellationException`)
- `no saved credential` (`UNAVAILABLE`): Wear OS `NoCredentialException`
- `Sign in with Apple is not set up for this app (…)` (`DISABLED`): `watchos.signInWithApple`
  is off, or `ASAuthorizationError` 1000, which is what a watch app without
  the entitlement or the App ID capability gets. The message names
  `watchos.signInWithApple` and the App ID capability.
- `the phone is not reachable` (`UNAVAILABLE`): Wear OS `RemoteAuthClient.ERROR_PHONE_UNAVAILABLE`
- `the phone cannot open the sign-in page` (`UNAVAILABLE`): Wear OS `RemoteAuthClient.ERROR_UNSUPPORTED`
- `the state in the response does not match`, `the response has no code`,
  `<error>` (the provider's `error` parameter): `signInWithWeb`
- `Credential Manager is not available on this watch` (`UNAVAILABLE`): Wear OS without a
  Credential Manager provider
- `interrupted, try again`: Wear OS `GetCredentialInterruptedException`
- `not available on watchOS` (`signInWithPassword`), `not available on
Wear OS` (`getCredentialState`), both `UNAVAILABLE`
- anything else (`NATIVE_ERROR`): `error <code>` on watchOS, the
  exception's class name on Wear OS. Messages never contain a token, a code
  or a response URL.

The JavaScript side checks every argument first and rejects (`INVALID_ARGUMENT`)
with a message that names the argument, for example
`SignIn.signInWithWeb clientId must be 1 to 256 characters without spaces`.

### Credentials in the developer tools

Calls that carry credentials are made with the bridge's `redact` option: in
a development build with the developer tools attached, the inspector and the
device session see each call, its duration and its error message, and
`[redacted]` in place of its arguments and result. Neither shell prints or
logs them.

### Reload

A development reload of the script drops a sign-in that waits: its call is
settled as cancelled for the old script. The web session closes (watchOS) or
the phone request is released (Wear OS), and Credential Manager's request is
cancelled. An Apple sheet cannot be closed by the app on watchOS; what it
returns afterwards is ignored.

### watchOS (AuthenticationServices)

- `signInWithPlatform`: `ASAuthorizationAppleIDProvider().createRequest()`
  with `requestedScopes` (`email` → `.email`, `name` → `.fullName`) and
  `nonce`, performed by an `ASAuthorizationController`. `idToken` and
  `authorizationCode` are the credential's data as UTF-8 text, and `name`
  is `fullName` formatted by `PersonNameComponentsFormatter`. The
  credential's `realUserStatus` is not passed on: on watchOS it reports
  `unsupported`.
- With `watchos.signInWithApple` off (the default), no request is made:
  `getAvailability().platform` is false, and `signInWithPlatform` and
  `getCredentialState` reject with the "not set up" message. With it on (and
  `capabilities.signIn`), the watch app gets the entitlement
  `com.apple.developer.applesignin: [Default]`.
- `getCredentialState`: `getCredentialState(forUserID:)`; the state decides,
  as in Apple's sample code.
- `revoked`: `ASAuthorizationAppleIDProvider.credentialRevokedNotification`.
- `signInWithPassword`: rejects without asking. The password provider's
  request never completes on a watch.
- `signInWithWeb`: `ASWebAuthenticationSession(url:callbackURLScheme:)` on
  the watch. The verifier is 32 bytes from `SecRandomCopyBytes`, base64url
  (43 characters); the challenge is its SHA-256 (CryptoKit), base64url; the
  state is 16 random bytes. The shell appends `response_type=code`,
  `client_id`, `redirect_uri=<callbackScheme>:/oauth`, `code_challenge`,
  `code_challenge_method=S256`, `state` and `scope` to `authorizationUrl`.

### Wear OS (Credential Manager, RemoteAuthClient)

- Libraries, added with the capability: `androidx.credentials:credentials`
  and `credentials-play-services-auth` 1.6.0,
  `com.google.android.libraries.identity.googleid:googleid` 1.1.1 (1.2.x is
  built with a Kotlin version the shell's compiler cannot read), and
  `androidx.wear:wear-phone-interactions` 1.1.1.
- Credential Manager calls run in the activity's lifecycle scope and show
  their sheet from the activity.
- `signInWithPlatform`: `GetGoogleIdOption` with `setServerClientId`,
  `setFilterByAuthorizedAccounts(false)` and `setNonce`. The result comes
  from `GoogleIdTokenCredential`: `email` is its `id`, `name` its
  `displayName`.
- `signInWithPassword`: `GetPasswordOption`; `username` is the
  `PasswordCredential`'s `id`.
- `signOut`: `clearCredentialState(ClearCredentialStateRequest())`.
- `getAvailability`: `platform` and `password` are true when Credential
  Manager can be created; `web` is true.
- `signInWithWeb`: an `OAuthRequest` with `setAuthProviderUrl`,
  `setCodeChallenge` and `setClientId`, sent by `RemoteAuthClient`. The
  library adds `client_id`, `redirect_uri`, `response_type`,
  `code_challenge` and `code_challenge_method` but no `state`, so the shell
  appends `state` (and `scope`) to the provider URL and checks it in the
  response. The verifier and state come from `SecureRandom`, the challenge
  from `MessageDigest` (SHA-256), which matches the library's
  `CodeChallenge`.

## Opt-in

`"capabilities": { "signIn": true }` in `wear.config.json`, and
`"watchos": { "signInWithApple": true }` for Sign in with Apple, then
`wear sync`. Off a watch, `DevSignIn` signs in at once: `platformResult`,
`passwordResult` (null for no saved credential), `webCode` and
`credentialState` set what it returns, `nextFailure` makes the next call
reject with one of the native messages (`cancelled`, `noCredential`,
`notSetUp`, `phoneUnreachable`), and `emit('revoked')` delivers the event.

## Failure table

`SIGN_IN_FAILURES` holds every failure of the plugin, with its code and where it is raised. The
package exports it, and so does `@wearjs/plugin-sign-in/failures`, which holds the table and
nothing that registers the plugin. A scenario of `@wearjs/testing` answers a call with one of
its entries: `fail(SIGN_IN_FAILURES, id)`.
