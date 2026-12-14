# @wearjs/plugin-sign-in

Sign-in for [wear.js](https://github.com/cgisu/wearjs): Sign in with Apple on watchOS, Credential
Manager on Wear OS, and OAuth on each.

## Install

```sh
npm install @wearjs/plugin-sign-in@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "signIn": true },
  "watchos": { "signInWithApple": true }
}
```

## Usage

```ts
import { SignIn } from '@wearjs/plugin-sign-in'

const { platform } = await SignIn.getAvailability()

if (platform) {
  const { idToken } = await SignIn.signInWithPlatform({
    scopes: ['email', 'name'],
    googleServerClientId: 'SERVER_CLIENT_ID.apps.googleusercontent.com',
  })
  // Send idToken to your server, which verifies it.
}
```

## API

| Method               | Description                             |
| -------------------- | --------------------------------------- |
| `getAvailability`    | The sign-in methods of this watch       |
| `signInWithPlatform` | Sign in with Apple, or a Google account |
| `signInWithWeb`      | OAuth authorization code flow with PKCE |
| `signInWithPassword` | A saved password (Wear OS)              |
| `getCredentialState` | State of the Apple credential (watchOS) |
| `signOut`            | Clear the sign-in state                 |
| `addListener`        | `revoked` (watchOS)                     |

## Platform notes

- The plugin stores nothing. Keep your server's session in
  [`@wearjs/plugin-secure-storage`](../secure-storage/README.md).
- Sign in with Apple returns the email and the name on the first sign-in only.
- On Wear OS, web sign-in opens on the paired phone.

[REFERENCE.md](REFERENCE.md) covers web sign-in, store rules, failures and the native behavior on
each platform.

## Documentation

- [Sign-in in the plugin guide](../../../docs/guide/plugins.md#sign-in)
- [Verifying a sign-in on the server](../../../docs/guide/plugins.md#verifying-a-sign-in-on-the-server)
- [API](../../../docs/api/plugin-sign-in.md)

## License

MIT
