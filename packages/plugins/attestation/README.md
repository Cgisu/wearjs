# @wearjs/plugin-attestation

App attestation for [wear.js](https://github.com/Cgisu/wearjs): evidence for your server that a
request comes from your app on a genuine device. It uses App Attest on watchOS and the Play
Integrity API on Wear OS.

## Install

```sh
npm install @wearjs/plugin-attestation@next
```

Turn the capability on in `wear.config.json`, then run `npx wear sync`:

```json
{
  "capabilities": { "attestation": true }
}
```

## Usage

```ts
import { getPlatform } from '@wearjs/core'
import { Attestation } from '@wearjs/plugin-attestation'

// `challenge` is a one-time value from your server.
if (getPlatform() === 'wearos') {
  await Attestation.prepare({ cloudProjectNumber: '123456789012' })
  const { token } = await Attestation.assert({ clientData: challenge })
} else {
  const { keyId } = await Attestation.createKey()
  const { attestation } = await Attestation.attestKey({ keyId, challenge })
  const { token } = await Attestation.assert({ clientData: challenge, keyId })
}
```

## API

| Method                  | Description                            |
| ----------------------- | -------------------------------------- |
| `getAvailability`       | Whether the watch supports attestation |
| `prepare`               | Prepare the token provider (Wear OS)   |
| `createKey` `attestKey` | Create a key and attest it (watchOS)   |
| `assert`                | A token for one request                |
| `getDeviceToken`        | A DeviceCheck token (watchOS)          |

## Platform notes

- Your server verifies the results. Nothing is verified on the watch.
- On watchOS, create and attest one key per install and store its `keyId`.
- On Wear OS, call `prepare` once, when the app starts.

[REFERENCE.md](REFERENCE.md) covers the full flow, setup, quotas, failures and the native behavior
on each platform.

## Documentation

- [Attestation in the plugin guide](../../../docs/guide/plugins.md#attestation)
- [Verifying on the server](../../../docs/guide/plugins.md#verifying-on-the-server)
- [API](../../../docs/api/plugin-attestation.md)

## License

MIT
