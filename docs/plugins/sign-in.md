# Sign-in

`@wearjs/plugin-sign-in` signs the user in on the watch and hands the credential to the script. It keeps nothing: the app sends the credential to its own server, which verifies it and answers with the app's session, and the app keeps that session in [secure storage](secure-storage.md).

## Install

```sh
npm install @wearjs/plugin-sign-in@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json wear.config.json fragment
{
  "capabilities": { "signIn": true },
  "watchos": { "signInWithApple": true }
}
```

## Calls

| Call                                                                     | What it does                                                                                                                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getAvailability()`                                                      | `{ platform, password, web }`: which ways to sign in this watch offers.                                                                                                   |
| `signInWithPlatform({ scopes?, nonce?, googleServerClientId? })`         | Signs in with the watch's own account system. Resolves with `provider`, `userId` and `idToken`, and `authorizationCode`, `email` and `name` when the platform gives them. |
| `getCredentialState({ userId })`                                         | `{ state }`: `authorized`, `revoked`, `notFound` or `transferred` (watchOS).                                                                                              |
| `signInWithPassword()`                                                   | `{ username, password }`, a saved password the user chose (Wear OS).                                                                                                      |
| `signInWithWeb({ authorizationUrl, clientId, scope?, callbackScheme? })` | Opens the provider's page (OAuth 2 with PKCE); watchOS needs the `callbackScheme`. Resolves with `{ code, codeVerifier, redirectUri, state }`.                            |
| `signOut()`                                                              | Forgets the platform's sign-in state on Wear OS; watchOS keeps none. The app removes its own stored session.                                                              |

## Events

| Event     | What it carries                                                            |
| --------- | -------------------------------------------------------------------------- |
| `revoked` | Nothing. The user stopped using Sign in with Apple with the app (watchOS). |

`addListener(event, callback)` resolves with a handle; its `remove()` stops the events.

## What each platform offers

|                      | watchOS                                             | Wear OS                                      |
| -------------------- | --------------------------------------------------- | -------------------------------------------- |
| `signInWithPlatform` | Sign in with Apple, with `watchos.signInWithApple`  | Google accounts through Credential Manager   |
| `signInWithPassword` | not available                                       | saved passwords through Credential Manager   |
| `signInWithWeb`      | OAuth with PKCE, the page opens on the watch        | OAuth with PKCE, the page opens on the phone |
| `getCredentialState` | the Apple ID credential state, and `revoked` events | not available                                |

## Example

```ts
import { SignIn } from '@wearjs/plugin-sign-in'
import { SecureStorage } from '@wearjs/plugin-secure-storage'

const grant = await SignIn.signInWithWeb({
  authorizationUrl: 'https://auth.example.com/authorize',
  clientId: 'watch-app',
  scope: 'openid profile',
  callbackScheme: 'com.example.app',
})
// The server exchanges grant.code with grant.codeVerifier and grant.redirectUri.
const response = await fetch('https://api.example.com/session', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(grant),
})
const { session } = await response.json()
await SecureStorage.set({ key: 'session', value: session })
```

## Things to know

- The id token of `signInWithPlatform` proves nothing until the app's server verifies its signature, issuer, audience, expiry and nonce. `userId` is Apple's user identifier, or the `sub` claim of the Google token read without checking it.
- Apple shares `email` and `name` on the first authorization only, when the scopes ask for them; the server keeps them then. On Wear OS they come with every Google sign-in that has them. A user who stops using Sign in with Apple with the app fires `revoked`, and `getCredentialState` answers `revoked` from then on.
- With `network.allow` set, `signInWithWeb` refuses an `authorizationUrl` whose host the list does not allow, matched as `fetch` matches it ([Network policy](../guide/configuration.md#network-policy)); list the provider's sign-in host.
- `signInWithWeb` returns the authorization code, not tokens. The shell creates the PKCE verifier and the `state` with the platform's secure random source and checks the `state` on return; the app's server exchanges the code at the provider's token endpoint. On watchOS the redirect is `<callbackScheme>:/oauth`; on Wear OS the platform fixes it to `https://wear.googleapis.com/3p_auth/<application id>`, and the result's `redirectUri` is the one used.
- Sign in with Apple needs `watchos.signInWithApple`, which adds its entitlement, and the Sign in with Apple capability on the App ID of the watch app in the Apple Developer account. Without them `signInWithPlatform` and `getCredentialState` reject:

```text message
SignIn.<method> failed: Sign in with Apple is not set up for this app (set "watchos.signInWithApple": true in wear.config.json, run wear sync, and give the App ID the Sign in with Apple capability)
```

- The App ID capability can be added in the Apple Developer account; with automatic signing, signing in to Xcode with the team's account and building once lets Xcode add it.
- Sign in with Apple on watchOS needs a passcode on the watch. Without one the system asks the user to create one, and the call ends as `cancelled`.
- Wear OS needs the server's OAuth client id for Google accounts: `SignIn.signInWithPlatform needs googleServerClientId on Wear OS`. Credential Manager needs a recent Wear OS version and Google Play services on the watch; check `getAvailability()` and fall back to web sign-in.
- App Review guideline 4.8 asks an app that offers a third-party or social login to offer another login service as an equivalent option: one that limits data collection to the name and email address, lets users keep the email address private, and does not collect interactions with the app for advertising without consent. Sign in with Apple is one such service. The guideline lists exceptions: accounts of the company itself, education or enterprise accounts, government ID, and clients of a specific third-party service. The Wear OS app quality guidelines ask that the user never types a password on the watch, that the app offers at least two ways to sign in, and that it keeps a guest mode where it can work without an account.
- One sign-in runs at a time; a second call rejects with `SignIn.<method> failed: a sign-in is already in progress`. Closing the sheet or the page rejects with `SignIn.<method> failed: cancelled`.
- In a development build with the developer tools attached, the inspector shows the sign-in calls with `[redacted]` in place of their arguments and results.

## Verifying a sign-in on the server

The server checks every credential before it creates the app's session, and it keeps its own keys and secrets; nothing below runs on the watch.

**A Sign in with Apple identity token** (`idToken` of `signInWithPlatform` on watchOS). It is a JSON Web Token signed by Apple.

- Fetch Apple's public keys from `https://appleid.apple.com/auth/keys` and verify the signature with the key whose `kid` the token's header names.
- `iss` must be `https://appleid.apple.com`, `exp` in the future, and `nonce` the value the app passed, when it passed one.
- `aud` must be the bundle id of the app that asked: for a watch app, its own bundle id, `watchos.bundleId` followed by `.watchkitapp`, not the id of the iPhone container. Accept only the ids the server expects.
- `sub` is the user identifier, the same as `userId`; key the account on it, not on the email.

**The Apple authorization code** (`authorizationCode`). Exchange it right away; it gives the server a refresh token, which it needs to revoke access later.

- `POST https://appleid.apple.com/auth/token`, form-encoded, with `client_id` (the same bundle id as `aud`, the watch app's for a watch app), `client_secret`, `code` and `grant_type=authorization_code`. A native app sends no `redirect_uri`.
- The answer holds `access_token`, `refresh_token` and `id_token`. Validating the refresh token about once a day is allowed; more often can be throttled.
- `client_secret` is a JSON Web Token the server signs with ES256 and the private key from the Apple Developer account, with `kid` (the key id) in the header and the claims `iss` (the team id), `iat`, `exp` (at most six months later), `aud` (`https://appleid.apple.com`) and `sub` (the client id).

**Account deletion.** An app that creates accounts offers their deletion in the app, and an app with Sign in with Apple revokes the user's tokens when the account is deleted: `POST https://appleid.apple.com/auth/revoke` with `client_id`, `client_secret`, `token` and `token_type_hint` (`refresh_token` or `access_token`). It answers 200, also for a token that was already invalid.

**Changes Apple reports.** Apple sends signed server-to-server notifications to one URL registered on the primary App ID (Identifiers, Sign in with Apple, Configure), with the event types `consent-revoked`, `account-deleted`, `email-disabled` and `email-enabled`. On the watch, an account deletion does not fire `revoked`; `getCredentialState` reports it.

**A Google ID token** (`idToken` of `signInWithPlatform` on Wear OS). Verify it with a Google API client library, the way Google recommends, or with the keys at `https://www.googleapis.com/oauth2/v3/certs`.

- `aud` must be the server's web client id, the one passed as `googleServerClientId`; `iss` must be `accounts.google.com` or `https://accounts.google.com`; `exp` in the future; and the nonce the one the app passed, when it passed one.
- `email_verified` must be true before the server trusts `email`; `hd` names the organization of a Workspace account.
- `sub` is the user identifier and is never reused; key the account on it. Credential Manager returns an ID token only: access to Google APIs needs a separate authorization on the phone or the server.

**A web sign-in code** (`signInWithWeb`). The server sends the token request to the provider with `grant_type=authorization_code`, `code`, `redirect_uri` (the one in the result), `client_id` and `code_verifier`, and treats the answer as that provider documents.

## Reference

- [What the package exports](../api/plugin-sign-in.md), with every type
- [Methods, results and failures of the native handler](../../packages/plugins/sign-in/REFERENCE.md)
