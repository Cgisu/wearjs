#!/bin/sh
# Builds the fixture for the iPhone and Android in <folder> (made anew): packs
# @wearjs/core and @wearjs/plugin-phone-link from the repository (run
# `pnpm build` first), installs them as a phone app installs them from npm,
# checks src/ with tsc, adds the iOS and Android projects with the Capacitor
# CLI, and builds the iOS and Android apps. The Capacitor CLI needs Node 24 or later on PATH; the
# iOS project needs Xcode, the Android project the Android SDK. The Swift
# packages resolve from node_modules, with no download.
set -eu
FIXTURE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$FIXTURE/../../.." && pwd)
OUT=${1:?usage: build.sh <folder>}
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)'; then
  echo "The Capacitor CLI needs Node 24 or later; node is $(node --version)." >&2
  exit 1
fi
rm -rf "$OUT"
mkdir -p "$OUT/packs"
OUT=$(cd "$OUT" && pwd)
(cd "$REPO/packages/core" && pnpm pack --pack-destination "$OUT/packs" >/dev/null)
(cd "$REPO/packages/plugins/phone-link" && pnpm pack --pack-destination "$OUT/packs" >/dev/null)
mkdir "$OUT/app"
cp -R "$FIXTURE/package.json" "$FIXTURE/capacitor.config.json" "$FIXTURE/tsconfig.json" \
  "$FIXTURE/www" "$FIXTURE/src" "$OUT/app/"
cd "$OUT/app"
npm install --no-audit --no-fund "$OUT"/packs/wearjs-core-*.tgz \
  "$OUT"/packs/wearjs-plugin-phone-link-*.tgz
npx tsc -p tsconfig.json
npx cap add android
npx cap add ios
npx cap sync
grep -q 'WearPhoneLinkCapacitorPlugin' ios/App/App/capacitor.config.json
grep -q 'wearjs.phone.capacitor.WearPhoneLinkCapacitorPlugin' \
  android/app/src/main/assets/capacitor.plugins.json
grep -q '"WearjsPluginPhoneLink", path: "../../../node_modules/@wearjs/plugin-phone-link"' \
  ios/App/CapApp-SPM/Package.swift
# The app delegate activates the session at launch, as the guide says, so a
# message that starts the app in the background finds it active.
node -e '
const fs = require("fs")
const file = "ios/App/App/AppDelegate.swift"
const text = fs.readFileSync(file, "utf8")
  .replace("import Capacitor\n", "import Capacitor\nimport WearPhoneLinkCapacitor\n")
  .replace(/(didFinishLaunchingWithOptions[^{]*\{\n)/, "$1        WearPhoneLink.shared.activate()\n")
if (!text.includes("WearPhoneLink.shared.activate()")) throw new Error("AppDelegate.swift changed shape")
fs.writeFileSync(file, text)
'
(cd android && ./gradlew assembleDebug --no-daemon --console=plain && ./gradlew --stop >/dev/null)
xcodebuild build -project ios/App/App.xcodeproj -scheme App -destination generic/platform=iOS \
  -derivedDataPath "$OUT/derived" CODE_SIGNING_ALLOWED=NO -quiet
echo "The fixture builds for the iPhone and Android."
