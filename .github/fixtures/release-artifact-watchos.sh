#!/bin/sh
# Builds the watch app of a generated watchOS project in the Release and in the
# Debug configuration for the watchOS simulator, without signing, run from its
# platforms/watchos folder with XcodeGen on PATH, and checks the two bundles:
#
# - No file of the Release app holds text of the development channel, in
#   UTF-8 or in UTF-16 (its routes, its header, its notification, the
#   transport script it hands to the engine, the environment variable of an
#   open request), and the files of the Debug app hold all of it: otherwise
#   the search proves nothing. Debug code may sit in a separate .debug.dylib,
#   so every file of the bundle is read.
# - The Release app's Info.plist has no NSAppTransportSecurity key, and the
#   Debug app's allows local networking (the channel's HTTP to the Mac).
#
# The build output goes to a temporary folder that is removed at the end.
set -eu
FIND_MARKERS="$(cd "$(dirname "$0")" && pwd)/find-markers.mjs"
MARKERS='X-Wear-Bundle-Id
/__wear/device/bundle
/__wear/device/hello
/__wear/device/commands
dev.wearjs.devtools.command
__wearDevtoolsTransport
WEAR_OPEN_REQUEST'

xcodegen generate --quiet
PROJECT=$(ls -d ./*.xcodeproj)
NAME=$(basename "$PROJECT" .xcodeproj)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# Builds the app in configuration $1 and prints the path of the .app.
build() {
  xcodebuild -project "$PROJECT" -scheme "$NAME" -configuration "$1" \
    -destination 'generic/platform=watchOS Simulator' -derivedDataPath "$WORK/build" \
    CODE_SIGNING_ALLOWED=NO -quiet build >&2
  app="$WORK/build/Build/Products/$1-watchsimulator/$NAME.app"
  if [ ! -f "$app/Info.plist" ]; then
    echo "The $1 build made no $NAME.app." >&2
    exit 1
  fi
  echo "$app"
}

RELEASE_APP=$(build Release)
DEBUG_APP=$(build Debug)

# The markers hold no space, so the list splits into one argument per line.
# shellcheck disable=SC2086
IN_RELEASE=$(node "$FIND_MARKERS" "$RELEASE_APP" $MARKERS)
# shellcheck disable=SC2086
IN_DEBUG=$(node "$FIND_MARKERS" "$DEBUG_APP" $MARKERS)
if [ -n "$IN_RELEASE" ]; then
  echo "The Release app holds text of the development channel:" >&2
  echo "$IN_RELEASE" >&2
  exit 1
fi
if [ "$IN_DEBUG" != "$MARKERS" ]; then
  echo "The Debug app holds only this text of the development channel, so the search of the Release app proves nothing:" >&2
  echo "$IN_DEBUG" >&2
  exit 1
fi

# A key that is absent makes `plutil -extract` fail; so does a file it cannot
# read, which the bundle identifier rules out first.
for app in "$RELEASE_APP" "$DEBUG_APP"; do
  plutil -extract CFBundleIdentifier raw -o /dev/null "$app/Info.plist"
done
if plutil -extract NSAppTransportSecurity xml1 -o /dev/null "$RELEASE_APP/Info.plist" 2> /dev/null; then
  echo "The Release app's Info.plist has NSAppTransportSecurity." >&2
  exit 1
fi
LOCAL=$(plutil -extract NSAppTransportSecurity.NSAllowsLocalNetworking raw -o - "$DEBUG_APP/Info.plist")
if [ "$LOCAL" != "true" ]; then
  echo "The Debug app's Info.plist does not allow local networking." >&2
  exit 1
fi
echo "No file of the Release app holds text of the development channel, and its Info.plist has no App Transport Security exception; the Debug app holds both."
