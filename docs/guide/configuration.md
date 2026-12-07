# Configuration

A project is configured by `wear.config.json` at its root. `wear init` writes the three required keys; everything else has a default. The CLI reads the file on every command, validates it, and writes values into the generated native projects, so a change takes effect with the next `wear sync`.

The full list of keys, with types, defaults, and descriptions, is the generated reference in the [CLI README](../../packages/cli/README.md#wearconfigjson). This page covers the keys that matter in practice.

```json wear.config.json
{
  "$schema": "./node_modules/@wearjs/cli/schema/wear.config.schema.json",
  "appId": "com.example.workouts",
  "appName": "Workouts",
  "appDir": "app",
  "version": "1.2.0",
  "build": 7,
  "icon": "assets/icon.png",
  "watchos": {
    "teamId": "ABCDE12345",
    "bundleId": "com.example.workouts",
    "deploymentTarget": "10.0",
    "usesNonExemptEncryption": false
  },
  "wearos": {
    "applicationId": "com.example.workouts",
    "minSdkVersion": 30,
    "targetSdkVersion": 35
  },
  "capabilities": { "haptics": true, "storage": true, "health": false, "secureStorage": false },
  "network": { "allow": ["api.example.com", "*.example.org"] }
}
```

## Keys

| Key                                    | What it does                                                                                                                                                                                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appId`                                | Reverse-DNS id, for example `com.example.mywatchapp`. The default for the watchOS bundle id (lower-cased) and the Wear OS application id.                                                                                                                              |
| `appName`                              | The name shown on the watch.                                                                                                                                                                                                                                           |
| `appDir`                               | The folder with the source. `<appDir>/app.js` or `<appDir>/app.ts` is the entry. `wear init` writes `app`.                                                                                                                                                             |
| `version`                              | Marketing version, one to three dot-separated integers. Default `1.0.0`.                                                                                                                                                                                               |
| `build`                                | Build number, a positive integer. Default `1`. It has to increase with each store upload.                                                                                                                                                                              |
| `icon`                                 | A 1024x1024 PNG without an alpha channel, for the app icon on each platform. Without it a default icon is generated.                                                                                                                                                   |
| `watchos.bundleId`                     | The bundle identifier in App Store Connect. Letters, digits, hyphens, and dots. Default: `appId` in lower case.                                                                                                                                                        |
| `watchos.teamId`                       | The Apple Developer team that signs builds for a real watch and release builds. Ten characters, for example `ABCDE12345`.                                                                                                                                              |
| `watchos.deploymentTarget`             | The minimum watchOS version, 9.0 or later. Default `9.0`.                                                                                                                                                                                                              |
| `watchos.usesNonExemptEncryption`      | Written as `ITSAppUsesNonExemptEncryption`. Default `false`; HTTPS through `URLSession` is exempt.                                                                                                                                                                     |
| `watchos.healthShareUsageDescription`  | The text of `NSHealthShareUsageDescription`, shown when the app asks to read health data. Required when `capabilities.health` is `true`.                                                                                                                               |
| `watchos.healthUpdateUsageDescription` | The text of `NSHealthUpdateUsageDescription`, shown when the app asks to save workouts to Health. Required when `capabilities.health` is `true`.                                                                                                                       |
| `wearos.applicationId`                 | The Gradle `applicationId` and namespace. Default: `appId` in lower case, which has to be a valid Android id.                                                                                                                                                          |
| `wearos.minSdkVersion`                 | Minimum API level, 30 or higher. Default `30`.                                                                                                                                                                                                                         |
| `wearos.targetSdkVersion`              | Target API level, not below the minimum. Default `35`, which Google Play requires for Wear OS apps ([target API requirements](https://developer.android.com/google/play/requirements/target-sdk)).                                                                     |
| `wearos.engine`                        | The engine the Wear OS shell runs the app in: `quickjs` (default), the engine of the watchOS shell, as a prebuilt library that the CLI ships, or `rhino`, which is planned for removal before 1.0. See [Engines](engines.md#the-wear-os-engine).                       |
| `capabilities.haptics`                 | Haptics handler. Default `true` when `@wearjs/plugin-haptics` is a dependency.                                                                                                                                                                                         |
| `capabilities.storage`                 | Storage handler. Default `true` when `@wearjs/plugin-storage` is a dependency.                                                                                                                                                                                         |
| `capabilities.secureStorage`           | Keystore-backed storage handler; on Wear OS also its backup rules. Default `false`. See [Plugins](plugins.md#secure-storage).                                                                                                                                          |
| `capabilities.health`                  | The health handler and what the stores need for it: HealthKit on watchOS, Health Services and its permissions on Wear OS. Default `false`. See [Plugins](plugins.md#health).                                                                                           |
| `display.alwaysOn`                     | Whether the app keeps drawing while the screen is dimmed ([The dimmed screen](app-model.md#the-dimmed-screen)). Unset: on for watchOS, off for Wear OS. `true` turns it on and `false` turns it off, on watchOS and Wear OS; with it on, Wear OS declares `WAKE_LOCK`. |
| `network.allow`                        | Hosts the app's `fetch` may reach. Default: empty, which allows every HTTPS host.                                                                                                                                                                                      |
| `plugins`                              | Plugin packages outside the built-in table, by package name: `{ "enabled": true }` turns one on, and its other keys are the settings its `wear-plugin.json` declares. See [Plugins](plugins.md#plugin-packages).                                                       |

An `appId` with a hyphen is accepted for watchOS but is not a valid Android application id. A Wear OS build then stops with a message that names `wearos.applicationId` and a suggested value.

## Validation

Every command that reads the file validates it and reports the first problem as an error that names the key and what is allowed, for example `watchos.teamId "abc" must be a 10-character Apple Developer team id, e.g. "ABCDE12345"`. The messages are listed in [Troubleshooting](troubleshooting.md). Keys the file has that the CLI does not know are not errors: `wear sync` prints a warning for each and `wear doctor` reports them, with the closest known key when there is one, for example `watchos.teamID is not a known wear.config.json key; did you mean "watchos.teamId"?`.

## The JSON Schema

The CLI package ships a JSON Schema at `node_modules/@wearjs/cli/schema/wear.config.schema.json`, generated from the same description of the file that drives the validator and the reference. `wear init` writes a `$schema` key that points at it, and editors with JSON Schema support (Visual Studio Code, for one) use it for completion, descriptions, and warnings about unknown keys. The CLI ignores the key. A project created without it can add it as the first line of the file:

```json wear.config.json fragment
{
  "$schema": "./node_modules/@wearjs/cli/schema/wear.config.schema.json"
}
```

The [VS Code extension](developer-tools.md#visual-studio-code-extension) ships a copy of the schema.

## Network policy

`fetch` in the watch engines is subject to a policy that the native shells enforce before a request is sent.

- **Release builds reach HTTPS URLs only.** Debug builds, which `wear run` and `wear build` without `--release` produce, also allow plain HTTP to loopback hosts (`localhost`, `127.0.0.1`, `::1`, and on Wear OS `10.0.2.2`, the emulator's name for the development machine, see [Android: emulator networking](https://developer.android.com/studio/run/emulator-networking)).
- **`network.allow` narrows the hosts.** When the list is empty, every HTTPS host is allowed. Otherwise a host has to equal an entry, or, for a `*.example.com` entry, end with `.example.com`; the bare `example.com` does not match the wildcard. Entries are host names without scheme, port, path, query, or credentials. They are lower-cased and de-duplicated.
- **Redirects are checked per hop.** The shells follow at most five redirects and check each target; a sixth fails the request with `too many redirects`. Once a redirect leads to another host than the hop before it, the `Authorization` and `Cookie` headers the script set are no longer sent.
- **Timeouts.** A request fails after 30 seconds without an answer or data: on Wear OS these are the connect and read timeouts, on watchOS the request timeout of the session.
- **Response size.** A response body over 8 MB rejects the promise with `response body exceeds the 8 MB fetch limit`.
- **Sign-in providers.** With `network.allow` set, `SignIn.signInWithWeb` opens only an authorization URL whose host the list allows, and fails with `SignIn.signInWithWeb: host <host> is not in network.allow` otherwise. List the provider's sign-in host next to the API hosts.

A blocked request rejects the `fetch` promise with `blocked by network policy: <reason>`, where the reason is `only https URLs are allowed`, `host <host> is not in network.allow`, `URL has no host`, or `redirect has no URL`.

The browser preview of `wear dev` applies the same rules to the app's `fetch`, with the same messages, except the parts a browser does not show a page, such as each redirect hop ([The network policy in the preview](developer-tools.md#the-network-policy-in-the-preview)). The inspector's Requests panel lists each call with its status, or with the policy's reason when it was refused.

```json wear.config.json fragment
{ "network": { "allow": ["api.example.com", "*.example.org"] } }
```

An entry that is not a host name is a configuration error: `network.allow entry "https://api.example.com" must not include a scheme`.
