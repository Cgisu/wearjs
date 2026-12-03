# Security Policy

## Supported versions

Only the latest minor release line receives security fixes.

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's
private vulnerability reporting on this repository
(Security → Report a vulnerability). You will receive an acknowledgment
within 72 hours and a status update within 14 days.

## Security model

A wear.js app is a bundled script that the developer wrote, running in an
embedded engine and reaching device APIs only through the plugin bridge. The
script is trusted code that handles untrusted data (network responses, phone
messages). The controls below limit what a script-level fault can reach.

| #   | Control                                                                                        | Status                                                                              |
| --- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | Engine sandbox: no host-language APIs from scripts; memory and execution limits                | in place                                                                            |
| 2   | Network policy: HTTPS only in release builds; declared host allow list; redirects              | in place                                                                            |
| 3   | Capability-gated bridge: a native plugin handler exists only for a declared capability         | in place                                                                            |
| 4   | Secure storage backed by the platform keystore; generated privacy manifest                     | in place; secure storage is opt-in                                                  |
| 5   | Development channels authenticated and compiled out of release builds                          | in place                                                                            |
| 6   | Bundled engines on patched upstream releases; dependency audit in CI                           | in place                                                                            |
| 7   | Releases with provenance; security guide for app authors; configuration check in `wear doctor` | guide and `wear doctor` check in place; provenance configured, no release published |

All seven are required before 1.0.

Notes for researchers:

- The watchOS shell executes only JavaScript bundled with the app; there is
  no downloaded-code path in v0.1 by design.
- Scripts have no access to host-language APIs: the Wear OS engine runs in
  a safe scope, evaluations are time-limited on both platforms, and the
  watchOS engine heap is capped.
- `fetch` is subject to a network policy enforced natively: HTTPS only in
  release builds, with an optional host allow list (`network.allow` in
  `wear.config.json`), applied to every redirect hop.
- `wear dev` listens on `127.0.0.1` only. It accepts loopback `Host`
  headers, rejects requests a browser marks as cross-site, and requires a
  per-start token on the routes that carry events and logs. Device
  sessions use a separate per-start token that is never part of the page,
  and `--embed` a third one that only allows the page to be framed. The
  developer-tools hook exists only in development bundles
  (`__WEAR_DEV__`); release bundles do not contain it.
- The shells' side of the development channel is compiled into debug
  builds only: `#if DEBUG` on watchOS and the debug source set on Wear OS.
  It is configured at launch (environment variables, intent extras) and
  does nothing in an app launched without that configuration.
- A debug build launched with that configuration can replace its script
  with one from the development machine: from the dev server's bundle
  route, which requires the device token, or, on a physical Apple Watch,
  from a file copied into the app's data container with `devicectl`. It
  loads at most 8 MB, and a tool connected to the dev server cannot issue
  the instruction. Release builds contain no code that loads a script from
  outside the app bundle.
- `@wearjs/plugin-secure-storage` (`capabilities.secureStorage`, off by
  default) keeps values in Keychain Services on watchOS and under a
  non-exportable Android Keystore key on Wear OS, with the values file
  excluded from backup and device transfer. It does not protect against a
  compromised device, and a debug build with the developer tools attached
  shows bridge arguments, including stored values, in the inspector.
- The vendored QuickJS version and checksum are recorded in
  `packages/cli/assets/quickjs/PROVENANCE.md`; engine CVEs are addressed by
  vendoring a patched release.
