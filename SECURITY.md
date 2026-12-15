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

Where data and requests from outside the script reach an app or the tools:

- Links and open requests. A request to open the app at a screen comes from
  a notification, and on Wear OS also from a link of one of the app's
  schemes (`links.schemes`), which any app on the watch can send. The shell
  checks a link's form before the app sees it, a screen is closed to
  requests unless it declares `open`, and the parameters reach that
  function as strings for it to check. On Wear OS the shell reads only the
  URL of such an intent, never its extras, and takes a notification's
  request only with the per-install secret it put into its own
  notifications.
- The global slots. `__WEAR_STATE__` holds the reads, the named stores and
  the observers that `@wearjs/core` and `@wearjs/wearx` share,
  `__WEAR_RESTORE__` the snapshot the shell offers for a relaunch, and
  `__WEAR_OPEN__` the open request the shell holds when the app starts. The
  shell sets the last two through `__wearRestore` and `__wearOpen` before
  the app script runs. They are globals of the script's own engine: any
  code in the bundle, the app's dependencies included, can read and replace
  them, and nothing outside the script reaches them except through the
  shell. The app takes the request in `__WEAR_OPEN__` through the checks
  above, and a snapshot only when it fits the app.
- Recordings. `wear dev --record` writes what the watch sent into the script
  to `.wear/recordings/` of the project: the recordings folder and each
  recording's folder for their owner only (mode 0700), the files with mode 0600. The answers of calls made with the bridge's `redact` option, and of
  the plugins `--redact` names, are withheld on the watch before the
  recorder posts them; with `--include-app-data` the session's events,
  which hold the app's state and screens, are written too. No command
  uploads a recording; a copy of one holds the personal data that was in
  the session.
- Sessions saved as files. Save in the inspector writes the events the
  inspector holds to a file where the developer chooses (the browser's
  download, or the editor's save dialog). Without app data, the app's
  values are replaced by their shapes and request URLs lose their query
  values, fragment and credentials; log lines, error messages and the
  failure messages of calls are kept whole. With app data, the events are
  saved as they arrived.
- The Save handshake of the editor. In an editor's panel the page of
  `wear dev --embed` runs in a frame. It hands a saved session to the first
  origin that frames it and offers to save, and takes answers from that
  origin only; a later offer from another origin is ignored. Only a holder
  of the embed URL, whose token the server prints to the process that
  started it, can frame the page.
- The VS Code extension. It runs in trusted workspaces only, because it
  starts the `wear` command of the project, which runs code from the
  workspace. The command it starts is the `wearjs.cliCommand` setting
  (`npx --no -- wear` by default), which the settings of a workspace or a
  folder can change: trusting a workspace accepts the command it sets.
- The development machine. The `wear dev` page token keeps out other web
  pages only; the notes below list who else can read it and what it opens.

| #   | Control                                                                                                                                                                                       | Status                                                                                                                                       |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Engine sandbox: no host-language APIs from scripts; memory and execution limits                                                                                                               | in place                                                                                                                                     |
| 2   | Network policy: HTTPS only in release builds; declared host allow list; redirects checked per hop; ambiguous URL forms refused; no cookies kept                                               | in place                                                                                                                                     |
| 3   | Capability-gated bridge: a built-in native handler exists only for an enabled capability, and a plugin package adds native code, permissions or manifest entries only when the app enables it | in place                                                                                                                                     |
| 4   | Secure storage backed by the platform keystore; generated privacy manifest                                                                                                                    | in place; secure storage is opt-in                                                                                                           |
| 5   | Development channels compiled out of release builds; the Wear OS and simulator channels use a per-start device token                                                                          | in place                                                                                                                                     |
| 6   | Bundled engines on patched upstream releases; the workflows compare them with the upstream releases weekly and before a release; dependency audit (npm) in the CI workflow                    | patched releases vendored; comparison and audit configured in the workflows                                                                  |
| 7   | Releases with provenance; security guide for app authors; configuration check in `wear doctor`                                                                                                | guide and `wear doctor` check in place; the release turns provenance on for a public repository and checks it, and the repository is private |

All seven are required before 1.0.

Notes for researchers:

- A release build of each shell runs only the script bundled with the app;
  no function of the shells downloads code. Both engines keep `eval` and
  `Function`, so text that a script passes to them runs as script.
- Scripts have no access to host-language APIs. QuickJS, the engine of the
  watchOS shell and by default of the Wear OS shell, is built without
  `quickjs-libc` (its `std` and `os` modules): a script has the standard
  globals and the ones the shells define. A Wear OS shell that runs Rhino
  (`wearos.engine`) gives the script Rhino's safe standard scope, with a
  class shutter that hides every Java class, including the Java exception
  Rhino otherwise attaches to a caught error.
- Each entry into the script is limited to 10 seconds in both engines, and
  deep recursion of script functions fails as an error the script can
  catch. QuickJS has a heap of its own capped at 64 MB, on watchOS and on
  Wear OS; Rhino keeps the script's objects in the app's Java heap and
  stops an entry that takes it above three quarters of what the device
  allows. `JSON.parse` of deeply nested data throws an error the script can
  catch in QuickJS; in Rhino the shell ends that call instead, and the
  process keeps running.
- `fetch` is subject to a network policy enforced by the shell: HTTPS only in
  release builds, with an optional host allow list (`network.allow` in
  `wear.config.json`), applied to every redirect hop and to the
  authorization URL of a web sign-in. A response body is read up to 8 MB.
- Debug builds also allow plain HTTP to `localhost`, `127.0.0.1` and `::1`,
  and on Wear OS to `10.0.2.2`, where an emulator reaches the development
  machine and which on a physical watch can be an address of the local
  network. On Wear OS a debug build is an installed app whose debuggable
  flag is set, read at run time; on watchOS it is the Debug configuration.
  The policy covers `fetch` and the authorization URL of a web sign-in, not
  the pages that the sign-in shows after it.
- `wear dev` listens on `127.0.0.1` only. It accepts loopback `Host`
  headers, rejects requests a browser marks as cross-site, and requires a
  per-start page token on its guarded routes. The page at `/`, and the page
  of the `--embed` URL, hold that token, and any client that sends a
  loopback `Host` header gets the page. The token keeps out other web pages;
  it does not keep out other programs of the same user, programs of other
  accounts on the machine that can reach its loopback port, or apps on an
  attached device: a physical Wear OS watch reaches the port through the
  `adb reverse` rule of a `wear dev --target wearos --device` launch, and an
  emulator reaches every loopback port of the machine at `10.0.2.2`. With
  the token a client can read the event stream of the page and of every
  device session (state, screens, logs, plugin calls, requests), send any
  developer-tools command to the apps of those sessions, open a project
  file in the editor, start and stop recordings, and start a replay with
  the debugger, whose process opens Node's inspector on a loopback port:
  whoever connects to that port can run code as the developer.
- Device sessions use a separate per-start device token that is never part
  of the page, and `--embed` a third one that only allows the page to be
  framed. A physical Apple Watch has no token on its side: the CLI reads the
  app's console output and copies command files and scripts into the app's
  data container with `devicectl`. The developer-tools hook exists only in
  development bundles (`__WEAR_DEV__`); release bundles do not contain it,
  neither the script QuickJS loads nor the one lowered to ES5 for Rhino.
- The shells' side of the development channel is compiled into debug
  builds only: `#if DEBUG` on watchOS and the debug source set on Wear OS.
  It is configured at launch, by environment variables on watchOS and on
  Wear OS by a file in the app's private storage that the CLI writes with
  `adb shell run-as`, from the standard input of that command so that the
  token is in no command line, and the app deletes once read, and does
  nothing in an app launched without that configuration. It stops for the
  rest of the process after eight failed requests in a row or when the
  server no longer knows its session. Launch intents carry no channel
  settings. The watchOS local-networking exception of App Transport
  Security is in the Debug configuration's Info.plist only, and the
  manifest of a Wear OS release build does not allow cleartext HTTP.
- Script console output and the text of script errors reach the system log
  in debug builds only; on Wear OS the shell reads the app's debuggable flag
  at run time for this.
- On Wear OS a notification choice reaches the script only from an intent
  that carries the per-install secret the shell put into its own
  notifications.
- A debug build launched with that configuration can replace its script
  with one from the development machine: from the dev server's bundle
  route, which requires the device token, or, on a physical Apple Watch,
  from a file copied into the app's data container with `devicectl`. It
  loads at most 8 MB, and a tool connected to the dev server cannot issue
  the instruction. Release builds contain no code that loads a script from
  outside the app bundle. The CI workflow builds a release artifact of
  each shell, searches every file of it, and fails when it holds text of
  the development channel or, for the watch app, an App Transport Security
  exception; the debug artifact must hold all of that text.
- `@wearjs/plugin-secure-storage` (`capabilities.secureStorage`, off by
  default) keeps values in Keychain Services on watchOS and under a
  non-exportable Android Keystore key on Wear OS, with the values file
  excluded from backup and device transfer. It does not protect against a
  compromised device. A debug build with the developer tools attached shows
  bridge arguments and results in the inspector; calls made with the
  bridge's `redact` option show `[redacted]` in their place: `get` and
  `set` of this plugin, the credential-carrying calls of
  `@wearjs/plugin-sign-in` and the token-carrying calls of
  `@wearjs/plugin-attestation`. Values kept with `@wearjs/plugin-storage`
  stay readable. The inspector also shows the URL, the headers and the
  first 2000 characters of the body of each `fetch` call, with the values
  of `Authorization`, `Cookie` and `Proxy-Authorization` left out.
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
  release workflow runs the online comparison on the tagged commit before
  it publishes; a newer QuickJS release, a record that disagrees, or an
  upstream source that cannot be read stops the release. The
  generated Wear OS project pins the Gradle distribution's SHA-256 checksum,
  and the repository's workflows pin their actions to commit SHAs.
- `fetch` follows at most five redirects on each platform, and stops
  sending the `Authorization`, `Cookie` and `Proxy-Authorization` headers
  the script set once a redirect leaves the origin (scheme, host or port) of
  the hop before it. A URL or a `Location` with a backslash before its path
  or with a user name or password is refused before anything is sent. `fetch`
  keeps no cookies and no response cache between requests or launches.
  Requests time out after 30 seconds without data on each platform.
- The path of a bundled image that fails to load reaches the system log in
  debug builds only.
- Known gaps: Gradle dependency verification metadata is not generated, and
  the dependency audit in CI (`pnpm audit --prod`) covers the npm packages,
  not the Gradle and Maven libraries of a generated project.
  [docs/guide/security.md](docs/guide/security.md#what-is-not-covered) lists
  what the runtime does not cover.
