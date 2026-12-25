# Troubleshooting

The messages below are the ones the CLI, the runtime, and the shells produce, quoted as the code writes them; `<name>` stands for a value that varies. A test checks that each one still exists in the sources. Messages that come from other tools, such as esbuild, Xcode, and Gradle, are marked as such.

## Project and configuration

### The configuration file is missing

```text message
No wear.config.json found in <dir>. Run "wear init" first.
```

The command runs in the folder that holds `wear.config.json`. Run `wear init` there, or change into the project folder. `wear init` itself stops with `wear.config.json already exists in <dir>` when the file is there.

### The file is not valid JSON

```text message
wear.config.json is not valid JSON: <detail>
```

The detail is the parser's message. A trailing comma and a comment are the usual causes.

### A required key is missing or has the wrong shape

```text message
wear.config.json is missing required field "<field>"
```

```text message
appId "<id>" must be reverse-DNS, e.g. "com.example.mywatchapp"
```

`appId`, `appName`, and `appDir` are required. See [Configuration](configuration.md).

### The app id is not a valid Android id

```text message
appId "<id>" is not a valid Android application id (hyphens are not allowed). Set "wearos": { "applicationId": "<id>" } in wear.config.json.
```

Add `wearos.applicationId` with the suggested value. The app id can keep its hyphen for watchOS.

### A value is rejected

```text message
watchos.teamId "<id>" must be a 10-character Apple Developer team id, e.g. "ABCDE12345"
```

```text message
capabilities.<key> is not a known capability (known: <list>)
```

```text message
capabilities.health is true, so watchos.<key> is required: the permission prompt on the watch shows this text and App Review rejects an app without it. Add "<key>" under "watchos" in wear.config.json, saying what the app reads or saves and why.
```

With `capabilities.health` on in a project that has watchOS (`platforms/watchos` exists, or `wear add watchos` is generating it), set `watchos.healthShareUsageDescription` (what the app reads) and `watchos.healthUpdateUsageDescription` (what it saves to Health) to non-empty text.

```text message
network.allow entry "<entry>" <problem>
```

The problem is one of `must be a non-empty string`, `must not include a scheme`, `must not include a path, query or fragment`, `must not include credentials`, `must not include a port`, or `must be a host name such as "api.example.com" or "*.example.com"`. Entries are host names, with `*.` for subdomains.

### The configuration names an engine

```text message
wearos.engine "<engine>" is not supported: the engine is no longer a setting, and the Wear OS shell runs the app in QuickJS. Remove "engine" under "wearos" in wear.config.json, then run "wear sync".
```

Earlier versions could run the Wear OS shell in another engine. Remove the key; `wear sync` then writes the shell with QuickJS and removes the files of the other engine. A leftover `"quickjs"` is reported as an unknown key.

### A key is not recognized

```text message
<key> is not a known wear.config.json key
```

```text message
; did you mean "<key>"?
```

This is a warning from `wear sync` and `wear doctor`, not an error. It usually means a misspelled key, for example `teamID` where the key is `teamId`.

### The app entry is missing

```text message
App entry "<dir>/app.js" or "<dir>/app.ts" does not exist. Run "wear init" or fix appDir in wear.config.json.
```

The entry is `<appDir>/app.js` or `<appDir>/app.ts`, and nothing else is read.

### The app has two entries

```text message
Both "<dir>/app.js" and "<dir>/app.ts" exist. Keep one app entry and remove the other.
```

The CLI does not choose between them. Remove the one you do not use.

### The icon is rejected

```text message
icon "<path>" has an alpha channel; the App Store rejects transparent icons, so export it as an opaque PNG
```

```text message
icon "<path>" is <width>x<height>; it must be <size>x<size> pixels
```

```text message
icon "<path>" is not a PNG image
```

```text message
icon "<path>" cannot be read (resolved to <file>)
```

### The @wearjs packages have different versions

```text message
@wearjs packages of different versions are installed: <name>@<version> with @wearjs/cli@<version>. The script and the native shell would speak different protocols.
```

`wear sync`, `wear build` and `wear run` stop with this, followed by `Install one version of every @wearjs package: npm install <name>@<version> …`, before they bundle the app; `wear dev` prints it as a warning. The CLI generates the native shell and the packages make the script, so the two halves of the app would come from different releases. Install the version the message names for each package, with your package manager, and run the command again. `wear doctor` reports the same finding as `versions-mixed` ([The configuration review in wear doctor](security.md#the-configuration-review-in-wear-doctor)).

```text message
The installed @wearjs packages could not be read, so their versions were not compared.
```

A warning: there is no `node_modules` directory in the project or above it (a Plug'n'Play install), or `@wearjs/core` is not installed. Run the package manager's install in the project.

### A watch engine lacks what the bundle uses

```text message
<engine> cannot parse the regular expression <literal>: it uses <feature>. The engine refuses the whole script.
```

`wear sync` stops, after this line and `A watch engine cannot parse the bundle; nothing was written.`, when the script has a regular-expression literal with syntax that an engine of the added platforms does not parse. Remove the flag, or write the expression without what needs it. A named group, a lookbehind or a `\p{…}` class becomes `new RegExp(…)` in the bundle, so it is reported as a warning (`<engine> does not support … in regular expressions`) and throws only when it runs; a numbered group in place of a named one, or a character range in place of `\p{…}`, avoids it. The line names the file and position in a `--dev` sync, and the module in a release sync.

```text message
<engine> has no <name>; this fails when it runs there. Guard it with a typeof test or leave it out.
```

```text message
<engine> has no built-in <name> method; this call fails when it runs there. If this is a method of your own, ignore it.
```

Warnings, where `<engine>` is for example `QuickJS (watchOS, Wear OS)`: the script parses, and the call fails on the watch when it runs. The list of what the engine lacks is in [What the watch engines support](engines.md#run-time-apis).

### The bundle cannot resolve a package

```text message external
Could not resolve "@wearjs/ui"
```

This is esbuild's message, shown by `wear sync` and the dev page. Install the package in the project (`@wearjs/core` and `@wearjs/ui` for every app, `@wearjs/wearx` for an app that creates stores, and the plugins the app imports) with your package manager. A project that `wear init` creates lists all three.

## Platforms and builds

### The platform is unknown, or not added

```text message
Unknown platform "<name>". Supported platforms: <list>
```

```text message
No platforms added yet. Run "wear add <platform>" first.
```

```text message
platforms/<name> already exists. Remove it first to regenerate.
```

`wear add` creates the folder once. To bring an existing platform in line with the CLI or the configuration, run `wear sync`; it regenerates the managed files and keeps your own native files.

### A tool is not installed

```text message
"<command>" was not found on your PATH. Install it: <hint> See <url>
```

`wear doctor` lists the tools for each platform. The commands are `xcodebuild`, `xcodegen`, `gradle`, and `adb`. `wear run` checks a tool before it lists devices with it, so a missing `adb` or `xcrun` gives this message rather than a failed start.

### watchOS commands on Windows or Linux

```text message
<platform name> projects are built with Xcode, which runs on macOS only; this computer runs <system>. "wear sync <platform>" works here; build, run and open the project on a Mac.
```

### A generated file was edited, a file became generated, or a newer CLI generated the project

```text message
<file> was edited by hand; "wear sync" replaced it and kept your version as <copy>. Generated files are overwritten: move the change to an app-owned file (docs/guide/plugins.md, "Writing a native plugin").
```

```text message
<file> was an app-owned file and is generated now; "wear sync" replaced it and kept the previous version as <copy>. Generated files are overwritten: keep your own changes in a file of your own.
```

```text message
platforms/<name> was generated by wear CLI <version>, which is newer than this one (<version>); this sync may write older shell files. Update @wearjs/cli in this project.
```

The file is `platforms/<name>/<path>`, and the copy `platforms/<name>/.wear/orig/<path>`. The project's own settings belong in the files described in [Plugins](plugins.md#writing-a-native-plugin).

### The build command fails

```text message
"<command> <arguments>" failed with exit code <code>
```

The vendor tool printed the reason above this line; read its output. On Wear OS, a failed `gradle wrapper` command is the step that creates the wrapper scripts in a project that has none: it runs the system Gradle, which `wear doctor` checks, in `platforms/wearos`, and its output names the reason.

### Not enough disk

```text message
Only <n> GB free; a native build needs at least <limit> GB. Free some disk space and rerun.
```

### No simulator or emulator to run on

```text message
No watchOS simulator available. Add one in Xcode > Settings > Components, or Window > Devices and Simulators.
```

```text message
No Wear OS device or emulator connected ("adb devices" lists none). Start one from Android Studio > Device Manager, then rerun.
```

`wear devices` shows what the CLI can see.

## Real watches

### No paired Apple Watch, or Developer Mode is off

```text message
No Apple Watch is paired with this Mac for development.
```

```text message
Developer Mode is off on "<name>".
```

```text message
No paired Apple Watch matches "<name>". Paired: <names>.
```

Follow [Running on an Apple Watch](getting-started.md#running-on-an-apple-watch). `wear devices` shows the state of each watch: `ready`, `paired (wake and unlock it)`, `developer mode off`, or `not paired`. A watch that is asleep or out of reach reports its Developer Mode state as unknown; `wear devices` shows it as `paired (wake and unlock it)`, and `wear run` still tries it, so wake and unlock the watch when the build waits for it.

### The team id is missing

```text message
<purpose> needs your Apple Developer team id. Add it to wear.config.json as "watchos": { "teamId": "ABCDE12345" } — find it in Xcode › Settings › Accounts or at developer.apple.com › Account › Membership details.
```

`<purpose>` is the action, for example `Building for a real Apple Watch` or `A release build`.

### Devicectl is missing or failed

```text message
"xcrun devicectl list devices" failed — is Xcode 15 or later installed?
```

### No physical Wear OS watch

```text message
Turn on Wireless debugging on the watch (Settings › Developer options) and pair it with "adb pair", then rerun
```

The full message starts with `No physical Wear OS watch is connected.`, and names the watch you asked for when you passed a name.

## Release builds

### Options that cannot be combined

```text message
--release cannot be combined with --device: a release build is for the store, not a development install.
```

```text message
--release cannot be combined with --dev: a store build must not carry developer-tools hooks.
```

### The bundle is a development bundle

```text message
<file> is a development bundle (from "wear sync --dev" or "wear dev"), which a release build must not ship. Run "wear sync <platform>" or "wear build <platform> --release" first.
```

The file is `app/src/main/assets/app/app.js` on Wear OS (Gradle stops the build with it) and `app/app.js` on watchOS (Xcode shows it as an error of the "Check the app script" build phase). A release build from Android Studio (the release variant) or Xcode (the Release configuration, which an archive uses) checks the bundled script; `wear build --release` writes a production bundle first and does not hit it.

### The Wear OS upload key is not configured

```text message
A release build is signed, and platforms/wearos/keystore.properties was not found.
```

```text message
platforms/wearos/keystore.properties has no value for: <keys>.
```

The message continues with the `keytool` command and the four keys the file needs (`storePassword`, `keyPassword`, `keyAlias`, `storeFile`). See [Shipping](shipping.md#wear-os).

### The App Store Connect key is incomplete

```text message
An App Store Connect API key needs all of <variables>; missing: <names>. Set the missing variables, or unset the others to sign with the account signed in to Xcode.
```

## wear dev

### The port is in use, or an option is wrong

```text message
Port <port> is already in use. Choose another with --port <n>.
```

```text message
Invalid port "<value>". Use --port <0-65535>.
```

```text message
Unknown skin "<skin>". Use watchos or wearos.
```

```text message
Unknown size "<id>". Use one of: <sizes>.
```

### The inspector is not available

```text message
inspector unavailable: <reason>; using the console panel
```

The inspector is the `@wearjs/devtools` package, and its script and stylesheet exist only after it is built. In this repository run `pnpm build`.

### A click on a stack frame does not open the editor

```text message
No editor is configured. Start wear dev with --editor <command>, or set WEAR_EDITOR (for example WEAR_EDITOR=code).
```

The Console panel shows this once. Start `wear dev --editor code` (any command that opens a file), or set `WEAR_EDITOR`; `VISUAL`, `EDITOR` and `code` on `PATH` are tried after that.

```text message
"<name>" runs in a terminal and is not launched from the dev server. Set --editor or WEAR_EDITOR to an editor with a window, for example code.
```

```text message
could not start the editor "<executable>" (<reason>). Check --editor or WEAR_EDITOR.
```

The terminal prints the last line once. `ENOENT` means the executable is not on `PATH`; give its full path.

### A frame shows the address of the bundle

A frame that reads `http://127.0.0.1:<port>/__wear/app.js:<line>:<column>` was not mapped; the Console panel marks it with a tooltip:

```text message
This position could not be mapped to a source file. Reload the page after a rebuild.
```

The server maps only positions of the build the page loaded, so an error from before a rebuild is not mapped against the new bundle. Code that is not part of the bundle (a browser extension, an injected script) is not mapped either, and a device session is mapped through its own bundle (see the next section).

### A frame of a device shows `app.js` and a line

A frame that reads `at app.js:<line>:<column>` was not mapped; the Console panel marks it with a tooltip:

```text message
This position could not be mapped to a source file. The app runs a script this server did not build, or one it no longer keeps.
```

The app reports which script it runs, and the server reads a position only through the map of exactly that script. This happens when the app was built from older source than the server's (rebuild and install it again, or let `wear dev` reload it), when the server restarted after an edit while the app kept running, when the app is a release build, and for errors raised before the app's first hello. A frame of a script other than the app's (`devchannel.js`) is never mapped. See [Source positions on a device](developer-tools.md#source-positions-on-a-device).

### A device target cannot start

```text message
No Wear OS emulator is running ("adb devices" lists none). Start one from Android Studio > Device Manager, or use --device for a connected watch.
```

```text message
--device needs --target <platform>, for example --target watchos.
```

```text message
Unknown target "<name>". Use one of: <list>.
```

```text message
platforms/<name> not found. Run "wear add <name>" before "wear dev --target <name>".
```

### A recording does not start

```text message
--record needs a device session: add --target <platform> or --devices.
```

```text message
--redact needs --record.
```

```text message
--redact cannot withhold Ui: its answers and events carry the screens and the actions the replay needs.
```

A recording is made from the development bundle that a device session loads, so it needs `--target` or `--devices`. `--redact` names a plugin (`Health`) or a host (`api.example.com`); `Ui` is refused. The terminal prints a line when a session runs a recorded script that this server did not build, and writes nothing for it:

```text message
<device> runs a recorded script that this server did not build; it is not written
```

A device that is not reloaded (it was built from another native project) keeps its script and records nothing; [Reload without a rebuild](developer-tools.md#reload-without-a-rebuild) says when that happens.

### A recording cannot be found or read

```text message
No recordings in <recordings folder>/. Record one with "wear dev --target <platform> --record".
```

```text message
No recording "<name>". "wear replay --list" lists the recordings of the project.
```

```text message
<name> is not a recording: <file> is missing.
```

`wear replay` takes a folder name under `.wear/recordings/` or the path of a folder. A recording of a later CLI has another format, and this CLI says so; replay it with the CLI that recorded it.

### A replay stops or differs

A replay that finds a difference prints the entry and what each side did ([Replaying a recording](debugging.md#replaying-a-recording)). A gap in the records stops it:

```text message
the recording has a gap: entry <n> did not arrive
```

Records are posted in batches over the developer-tools channel. A watch that is suspended, an app that exits, or a channel that drops a batch loses records, and the recording shows where. Record again, with the display on. A replay that stops at another call than the watch's usually means the app depends on something a recording does not hold: a locale, an engine's number or error text, or data the recording withheld. `--strict` stops at the first difference of any kind, which shows where the runs part.

### A replay waits

```text message
--break needs --inspect.
```

`--inspect=<port>` waits for a debugger to attach before the replay runs; the address is printed as `Waiting for a debugger on ws://…`. Attach Chrome's DevTools (`chrome://inspect`) or the editor's JavaScript debugger to it. Write the port after an equals sign: `--inspect 9229` takes the next word as the port.

```text message
--inspect takes a port: --inspect=9229. "<value>" is not one; a recording's name goes before the options.
```

## In the running app

These lines appear in the terminal of `wear dev`, in the inspector's console, and in the native logs (Xcode's console, `adb logcat`).

### A screen, handler, or listener threw

```text message
[wear] render of screen "<id>": <Name>: <message>
```

```text message
[wear] handler on screen "<id>": <Name>: <message>
```

```text message
[wear] listener for "<event>": <Name>: <message>
```

The stack follows on the next lines. After a failed render the previous screen stays on the watch. State that the handler wrote before it threw is kept, and the screen renders with it.

```text message
a render was requested while rendering, <limit> times in a row; a screen function must not set state, write a store or navigate
```

Reported with `render of screen "<id>"`. The screen function changes state, a store or the stack each time it runs, so every tree it returns is outdated. The last one is sent. Move the change to `onEnter` or to a handler ([What a render is](app-model.md#what-a-render-is)).

```text message
a handler did not return; the engine stopped it at its execution limit
```

```text message
a render did not return; the engine stopped it at its execution limit
```

Reported with `handler on screen "<id>"` or `render of screen "<id>"`. A handler or a screen function ran past the execution limit of the watch engine and was stopped. The runtime notices it the next time it runs, reports it, and shows the state the app is in.

### Navigation

```text message
Unknown screen "<id>"
```

`navigate` was called with an id that is not in `screens`.

```text message
Guard redirect loop: more than <limit> redirects (<chain>)
```

Two `canEnter` guards redirect to each other.

### A theme color is invalid

```text message
defineTheme: "<key>" must be a hex color like #RRGGBB, RRGGBB or #RGB, got <value>
```

### Plugins

```text message
"<name>" has no implementation for platform "<platform>"
```

The plugin has no entry for this platform, and no `fallback`; in development, no `dev` entry either. On a watch, registration throws it (code `NOT_IMPLEMENTED`) when the plugin's module is loaded.

```text message
"<name>" has no implementation for platform "<platform>"; it only has a development implementation, which does not run on a watch. Add a "<platform>" entry, or pass { fallback } to run JavaScript there on purpose.
```

The plugin was registered with a `dev` entry only. A watch never runs it, because its answers are simulated. Add a `watchos` and a `wearos` entry that call the bridge ([Writing a native plugin](plugins.md#writing-a-native-plugin)), or pass `{ fallback }` as the third argument of `registerPlugin` when JavaScript alone is meant to run on the watch.

```text message
No native bridge available on platform "<platform>"
```

Bridge calls need a watch shell. In `wear dev` and in tests the `dev` implementation is used instead; this message means a plugin without one was called off a watch.

```text message
Plugin "<name>" needs a synchronous implementation on <platform>
```

A `watchos` or `wearos` factory returned a promise. Make the factory synchronous.

```text message
<plugin>.<method> timed out after <n>ms
```

```text message
<plugin> is disabled: set "capabilities": { "<capability>": true } in wear.config.json and run wear sync
```

```text message
<plugin>.<method> is not implemented on <platform>
```

A rejected call carries a `code` next to the message: `DISABLED` for the first of these, `NOT_IMPLEMENTED` for the second ([Plugins](plugins.md#writing-a-native-plugin)).

The shell has no handler by that name: a custom plugin needs a handler in `AppPlugins.swift` or `AppPlugins.kt`. `<platform>` is `watchos` or `wearos`.

```text message
PhoneLink.send failed: the phone is not reachable
```

No companion phone app can take a message right now: the phone is out of range, the phone app is not installed, or (on Wear OS) the phone app does not share the watch app's application id and signing key. `updateContext` still works and delivers when the phone is back. See [Plugins](plugins.md#phone-link).

### The shell and the engine

```text message
wear.js version mismatch: <protocol> protocol, script <a>, shell <b>. Install one version of every @wearjs package, run "wear sync" and build the app again.
```

```text message
This app cannot start. Update or reinstall it.
```

The app shows one of these instead of its screens when the script and the native shell were built by different wear.js versions: the script reported another bridge protocol version (`bridge`), or a render arrived with another schema version, older or newer (`schema`). A development build shows the first line and logs it; a release build shows the second and logs only `incompatible <protocol> protocol` (with the `wear` tag on Wear OS). The shell serves no further request of that script. Install one version of every `@wearjs` package, run `wear sync`, and build the app again; `wear doctor` names the packages whose versions differ.

```text message
[wear] no app/app.js in the bundle — run "wear sync"
```

```text message
script exceeded the 10 second execution limit
```

```text message
script failed: out of memory or uncatchable error
```

```text message
blocked by network policy: <reason>
```

```text message
too many redirects
```

```text message
invalid URL
```

The reasons are in [Configuration](configuration.md#network-policy). An evaluation that exceeds the time limit is aborted and the app keeps running; look for a long synchronous loop. One that takes more memory than the engine allows is stopped and the app keeps running as well; look for data that keeps growing, such as a chain of promises in which each one waits for the next ([Execution limits](engines.md#execution-limits)). When a promise job is what runs out of memory, QuickJS logs the same message as an unhandled rejection, `Unhandled promise rejection: script failed: out of memory or uncatchable error`, and the entry has no error.

```text message
[wear] timer callback: <name>: <message>
```

A `setTimeout` or `setInterval` callback threw. The error is logged with its stack on the lines that follow, a development build shows it in the developer tools as an error, and the timer machinery continues.
