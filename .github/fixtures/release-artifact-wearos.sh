#!/bin/sh
# Builds the release APK and the debug APK of a generated Wear OS project, run
# from its platforms/wearos folder once the Gradle wrapper exists, and searches
# every file of each, unpacked (code, assets, resources, native libraries and
# the manifest), for text of the development channel in UTF-8 and in UTF-16:
# its routes, its header, its file and the transport script it hands to the
# engine. The release build is the variant `wear build wearos --release`
# bundles, shrunk by R8, without an upload key (unsigned). None of the text
# may be in the release APK. The debug APK must hold all of it: otherwise the
# search proves nothing.
set -eu
FIND_MARKERS="$(cd "$(dirname "$0")" && pwd)/find-markers.mjs"
MARKERS='X-Wear-Bundle-Id
/__wear/device/bundle
/__wear/device/hello
/__wear/device/commands
wear-dev-channel.properties
__wearDevtoolsTransport'
RELEASE_APK=app/build/outputs/apk/release/app-release-unsigned.apk
DEBUG_APK=app/build/outputs/apk/debug/app-debug.apk

./gradlew :app:assembleRelease :app:assembleDebug --no-daemon --quiet

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# Unpacks every file of an APK into $WORK/$2.
unpack() {
  if [ ! -f "$1" ]; then
    echo "$1 was not built." >&2
    exit 1
  fi
  unzip -q -o "$1" -d "$WORK/$2"
  if ! ls "$WORK/$2"/classes*.dex > /dev/null 2>&1; then
    echo "$1 holds no classes.dex." >&2
    exit 1
  fi
}

unpack "$RELEASE_APK" release
unpack "$DEBUG_APK" debug

# The markers hold no space, so the list splits into one argument per line.
# shellcheck disable=SC2086
IN_RELEASE=$(node "$FIND_MARKERS" "$WORK/release" $MARKERS)
# shellcheck disable=SC2086
IN_DEBUG=$(node "$FIND_MARKERS" "$WORK/debug" $MARKERS)
if [ -n "$IN_RELEASE" ]; then
  echo "The release APK holds text of the development channel:" >&2
  echo "$IN_RELEASE" >&2
  exit 1
fi
if [ "$IN_DEBUG" != "$MARKERS" ]; then
  echo "The debug APK holds only this text of the development channel, so the search of the release APK proves nothing:" >&2
  echo "$IN_DEBUG" >&2
  exit 1
fi
echo "No file of the release APK holds text of the development channel; the debug APK holds all of it."
