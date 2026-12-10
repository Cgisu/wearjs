# Security Policy

## Supported versions

Only the latest minor release line receives security fixes.

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's
private vulnerability reporting on this repository
(Security → Report a vulnerability). You will receive an acknowledgment
within 72 hours and a status update within 14 days.

## Security model

A wear.js app is a bundled script that the developer wrote, running in an
embedded engine and reaching device APIs only through the plugin bridge. The
script is trusted code that handles untrusted data (network responses, phone
messages). The controls below limit what a script-level fault can reach.

| #   | Control                                                                                                                                                            | Status                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| 1   | Engine sandbox: no host-language APIs from scripts; memory and execution limits                                                                                    | in place                                                                            |
| 2   | Network policy: HTTPS only in release builds; declared host allow list; redirects                                                                                  | in place                                                                            |
| 3   | Capability-gated bridge: a native plugin handler exists only for a declared capability, and a package adds native code or permissions only when the app enables it | in place                                                                            |
| 4   | Secure storage backed by the platform keystore; generated privacy manifest                                                                                         | in place; secure storage is opt-in                                                  |
| 5   | Development channels authenticated and compiled out of release builds                                                                                              | in place                                                                            |
| 6   | Bundled engines on patched upstream releases, compared with the upstream releases weekly; dependency audit in CI                                                   | in place                                                                            |
| 7   | Releases with provenance; security guide for app authors; configuration check in `wear doctor`                                                                     | guide and `wear doctor` check in place; provenance configured, no release published |

All seven are required before 1.0.

Notes for researchers:

- The watchOS shell executes only JavaScript bundled with the app; there is
  no downloaded-code path in v0.1 by design.
- Scripts have no access to host-language APIs: the Wear OS engine runs in
  a safe scope with a class shutter that hides every Java class, including
  the Java exception Rhino otherwise attaches to a caught error.
  Evaluations are time-limited on each platform, deep recursion of script
  functions fails as an error the script can catch, `JSON.parse` of
  deeply nested data does not end the process (on Wear OS the shell ends
  that call instead), and the watchOS engine heap is capped.
- `fetch` is subject to a network policy enforced by the shell: HTTPS only in
  release builds, with an optional host allow list (`network.allow` in
  `wear.config.json`), applied to every redirect hop and to the
  authorization URL of a web sign-in. A response body is read up to 8 MB.
- `wear dev` listens on `127.0.0.1` only. It accepts loopback `Host`
  headers, rejects requests a browser marks as cross-site, and requires a
  per-start token on the routes that carry events and logs. That token is
  part of the page: it keeps out other web pages, not other programs of the
  same user on the development machine. Device sessions use a separate
  per-start token that is never part of the page, and `--embed` a third
  one that only allows the page to be framed. The
  developer-tools hook exists only in development bundles
  (`__WEAR_DEV__`); release bundles do not contain it.
- The shells' side of the development channel is compiled into debug
  builds only: `#if DEBUG` on watchOS and the debug source set on Wear OS.
  It is configured at launch, by environment variables on watchOS and on
  Wear OS by a file in the app's private storage that the CLI writes with
  `adb shell run-as` and the app deletes once read, and does nothing in an
  app launched without that configuration. Launch intents carry no channel
  settings. The watchOS local-networking exception of App Transport
  Security is in the Debug configuration's Info.plist only.
- Script console output and the text of script errors reach the system log
  in debug builds only.
- On Wear OS a notification choice reaches the script only from an intent
  that carries the per-install secret the shell put into its own
  notifications.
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
  shows bridge arguments, including stored values, in the inspector, and
  the URL, the headers and the first 2000 characters of the body of each
  `fetch` call, with the values of `Authorization`, `Cookie` and
  `Proxy-Authorization` left out.
- The vendored QuickJS version and checksum are recorded in
  `packages/cli/assets/quickjs/PROVENANCE.md`; engine CVEs are addressed by
  vendoring a patched release. `packages/cli/scripts/engine-currency.mjs`
  compares the vendored release with the releases on bellard.org (the
  download page and the Changelog), the upstream archive with the checksum
  PROVENANCE.md records, and the Rhino version of the Wear OS fallback with
  Maven Central. A scheduled workflow runs it weekly and fails when a newer
  QuickJS release exists or a record disagrees; a newer Rhino release is a
  warning. The main CI job runs its `--offline` mode, which checks that
  `VERSION`, PROVENANCE.md and the `provenance.json` of the prebuilt Wear OS
  library name the same release, archive checksum and source files. The
  generated Wear OS project pins the Gradle distribution's SHA-256 checksum,
  and the repository's workflows pin their actions to commit SHAs.
- `fetch` follows at most five redirects on each platform, and stops
  sending the `Authorization` and `Cookie` headers the script set once a
  redirect leaves the host of the hop before it. Requests time out after 30
  seconds without data on each platform.
- The path of a bundled image that fails to load reaches the system log in
  debug builds only.
- Known gaps: Gradle dependency verification metadata is not generated.
  [docs/guide/security.md](docs/guide/security.md#what-is-not-covered) lists
  what the runtime does not cover.
