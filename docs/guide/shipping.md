# Shipping

This page covers what the project carries into a store build and what `wear build --release` does for each platform. It does not cover store accounts, listings, or review. Neither command uploads anything, and an export accepted by a store has not been verified yet; [ROADMAP.md](../../ROADMAP.md) lists that under store artifacts.

## Version, build, and icon

```json wear.config.json fragment
{ "version": "1.2.0", "build": 7, "icon": "assets/icon.png" }
```

- `version` is the marketing version, one to three dot-separated integers (default `1.0.0`). It becomes `MARKETING_VERSION` on watchOS and `versionName` on Wear OS.
- `build` is a positive integer (default `1`). It becomes `CURRENT_PROJECT_VERSION` on watchOS and `versionCode` on Wear OS, and has to increase with each store upload.
- `icon` is a path, relative to the project, to a 1024x1024 PNG without an alpha channel. It becomes the watchOS app icon and the Wear OS launcher and splash icon. Without it a default icon is generated. A file that cannot be read, is not a PNG, has another size, or has transparency is rejected with a message that says which (for example `icon "assets/icon.png" has an alpha channel; the App Store rejects transparent icons, so export it as an opaque PNG`).

## What the generated projects contain

- **watchOS.** An asset catalog with the app icon, and a privacy manifest (`PrivacyInfo.xcprivacy`) that declares no tracking and no collected data types, and the required-reason APIs the generated code uses ([Apple: describing use of required reason API](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api)): system boot time with reason `35F9.1` always (the renderer measures elapsed time with the system uptime), plus `8FFB.1` with `capabilities.motion` (sensor timestamps turned into dates), and `UserDefaults` with reason `CA92.1` when `capabilities.storage` or `capabilities.notifications` is on. With `capabilities.phoneLink` the companion iPhone app has its own manifest, with `UserDefaults` and `CA92.1`. The watch app's `Info.plist` has no App Transport Security exception; Debug builds use `Info-Debug.plist`, which XcodeGen derives from it with the local-networking exception that the development channel needs. `ITSAppUsesNonExemptEncryption` is written from `watchos.usesNonExemptEncryption` (default `false`), so uploads are not asked the export-compliance questions; HTTPS through `URLSession` is exempt. The manifest covers the plugins the CLI knows. Code or libraries you add that use other required-reason APIs need their own entries.
- **Wear OS.** An adaptive launcher icon, a [splash screen](https://developer.android.com/training/wearables/apps/splash-screen) showing the icon on black, a target API level of 35 by default (Google Play requires it for Wear OS apps: [target API requirements](https://developer.android.com/google/play/requirements/target-sdk)), and a pinned Gradle version in `gradle/wrapper/gradle-wrapper.properties` with the distribution's SHA-256 checksum as gradle.org publishes it, so the wrapper refuses a download that does not match. The first `wear build wearos` or `wear run wearos` creates the wrapper scripts with the system Gradle, at the pinned version and checksum, and every build runs the wrapper; commit `gradlew`, `gradlew.bat` and `gradle/wrapper/gradle-wrapper.jar`. The generated `.gitignore` excludes `app/google-services.json`, the copy `wear sync` makes of `wearos.googleServicesFile`. With `wearos.engine` set to `quickjs`, the native libraries of the engine are prebuilt, 16 KB aligned and uncompressed in the bundle ([Engines](engines.md#the-wear-os-engine)), which Google Play checks for apps that target Android 15 or later.

## Bundle identifiers

On watchOS the store app is an iOS container that embeds the watch app, because `xcodebuild` exports for App Store Connect only in that shape.

| Item                | Identifier                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------- |
| Container           | `watchos.bundleId`, by default `appId` in lower case. This is the app in App Store Connect. |
| Watch app           | The container's identifier plus `.watchkitapp`.                                             |
| UI test target      | The watch app's identifier plus `.uitests`.                                                 |
| Wear OS application | `wearos.applicationId`, by default `appId` in lower case.                                   |

An app installed under another identifier is a separate app on the device or simulator, so remove the old one when an identifier changes.

## wear build --release

`wear build <platform> --release` syncs the project with a production bundle (minified, with no developer-tools hooks), then builds the store artifact. It cannot be combined with `--device` or `--dev`.

### watchOS

```sh
npx wear build watchos --release
```

The command needs `watchos.teamId`. It archives the iOS container that holds the watch app and exports it for App Store Connect into `platforms/watchos/build/release/export`. Signing uses the account that is signed in to Xcode, or an App Store Connect API key given through three environment variables, all or none of them:

| Variable             | Content                  |
| -------------------- | ------------------------ |
| `WEAR_ASC_KEY_PATH`  | Path to the API key file |
| `WEAR_ASC_KEY_ID`    | The key's id             |
| `WEAR_ASC_ISSUER_ID` | The issuer id            |

The export uses the `app-store-connect` method with the `export` destination, which writes a package and does not upload it. Upload it with Transporter, the Organizer in Xcode, or `xcrun altool --upload-app` ([Apple: upload builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds)). The command prints that path and those options when it finishes. App Store uploads have required a build with the Xcode 26 SDK since 2026-04-28 ([Apple: upcoming requirements](https://developer.apple.com/news/upcoming-requirements/)); whether the generated project is checked against that SDK in CI is listed in the roadmap.

### Wear OS

```sh
npx wear build wearos --release
```

The command builds an Android App Bundle signed with your upload key: `app/build/outputs/bundle/release/app-release.aab` in `platforms/wearos`. The signing settings come from `platforms/wearos/keystore.properties`, which the CLI never creates and the generated `.gitignore` excludes (as it does `*.jks` and `*.keystore`). Without a complete file the command stops before Gradle and prints the steps:

```sh
keytool -genkey -v -keystore my-release-key.jks -keyalg RSA -keysize 2048 -validity 10000 -alias my-alias
```

```properties
storePassword=<keystore password>
keyPassword=<key password>
keyAlias=my-alias
storeFile=<path to my-release-key.jks, absolute or relative to platforms/wearos>
```

Keep the key outside source control. Google Play signs the apps it distributes with its own key (Play App Signing); this one is the upload key ([Android: app signing](https://developer.android.com/studio/publish/app-signing)). Upload the bundle to a release in the Play Console ([Android: upload bundle](https://developer.android.com/studio/publish/upload-bundle)). The release build shrinks the code and the resources with R8 ([Android: shrink your app](https://developer.android.com/build/shrink-code)): `minifyEnabled` and `shrinkResources` are on for the `release` build type, which uses the default optimize rules and `platforms/wearos/app/proguard-rules.pro`. `wear sync` writes that file with the other generated files; it keeps the classes of the script engine that are loaded by name. The measure build uses the same settings, so [its numbers](performance.md) are those of the shrunk app.

## A development bundle in a release build

`wear sync --dev` and `wear dev` write a development bundle, which carries the developer-tools hook. A release build made in Xcode (the Release configuration, which an archive uses) or in Android Studio (the release variant) fails when the bundled `app.js` is one, and says to run `wear sync <platform>` or `wear build <platform> --release`. `wear build --release` writes a production bundle first. The check reads the first line of the script, which only development bundles have; debug builds do not run it.

## What the commands do not do

- They do not upload to App Store Connect or Google Play.
- They do not create the Apple Developer team, the app record, the Play Console app, or the Wear OS upload key.
- They do not check store policies or review guidelines.
- They do not make a build for the other platform; run each platform's command.

## Before the first submission

1. Set `appId`, `appName`, `version`, `build`, and `icon`.
2. Set `watchos.teamId`, and `watchos.bundleId` if the id in App Store Connect differs from the lower-cased `appId`.
3. Check that `capabilities` and `network.allow` list what the app uses ([Configuration](configuration.md#network-policy)).
4. Run the app on a physical watch of each platform; the checks that remain open are in [ROADMAP.md](../../ROADMAP.md).
5. Increase `build` for each upload.
