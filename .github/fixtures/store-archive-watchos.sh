#!/bin/sh
# Archives a generated watchOS project the way `wear build watchos --release`
# does (the iOS container's scheme, the Release configuration, a generic iOS
# device), without signing, run from its platforms/watchos folder with
# XcodeGen on PATH. This is the one build in CI against the SDK of the watch
# itself. The watch app inside the archive must have what App Store Connect
# requires of an upload:
#
# - It is built with the watchOS 26 SDK or later
#   (https://developer.apple.com/news/upcoming-requirements/).
# - It holds 64-bit code (https://developer.apple.com/news/?id=zt8rydnt).
# - Each background mode is under the Info.plist key that takes it; an upload
#   with a mode under the other key is refused (error 90362).
#
# An upload also needs a signature and an app record, which this build does
# not have. The output goes to a temporary folder that is removed at the end.
set -eu
MINIMUM_SDK=26

xcodegen generate --quiet
PROJECT=$(ls -d ./*.xcodeproj)
NAME=$(basename "$PROJECT" .xcodeproj)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

xcodebuild archive -project "$PROJECT" -scheme "${NAME}Container" \
  -configuration Release -destination 'generic/platform=iOS' \
  -archivePath "$WORK/$NAME.xcarchive" -derivedDataPath "$WORK/build" \
  CODE_SIGNING_ALLOWED=NO -quiet

APP="$WORK/$NAME.xcarchive/Products/Applications/$NAME.app/Watch/$NAME.app"
if [ ! -f "$APP/Info.plist" ]; then
  echo "The archive holds no watch app at Watch/$NAME.app." >&2
  exit 1
fi
value() { plutil -extract "$1" raw -o - "$APP/Info.plist"; }

PLATFORM=$(value DTPlatformName)
SDK=$(value DTPlatformVersion)
if [ "$PLATFORM" != watchos ] || [ "${SDK%%.*}" -lt "$MINIMUM_SDK" ]; then
  echo "The watch app is built with $PLATFORM $SDK; an upload needs the watchOS $MINIMUM_SDK SDK or later." >&2
  exit 1
fi
ARCHS=$(lipo -archs "$APP/$(value CFBundleExecutable)")
case " $ARCHS " in
  *" arm64 "*) ;;
  *)
    echo "The watch app holds only $ARCHS; an upload needs 64-bit code (arm64)." >&2
    exit 1
    ;;
esac
# The values of an Info.plist list, nothing when the app has no such key.
modes() { plutil -extract "$1" json -o - "$APP/Info.plist" 2>/dev/null | grep '^\[' | tr -d '[]"' | tr ',' ' ' || true; }
for mode in $(modes WKBackgroundModes); do
  case $mode in
    workout-processing | self-care | mindfulness | physical-therapy | alarm | underwater-depth) ;;
    *)
      echo "WKBackgroundModes holds $mode, which it does not take." >&2
      exit 1
      ;;
  esac
done
for mode in $(modes UIBackgroundModes); do
  case $mode in
    audio | location | voip | remote-notification) ;;
    *)
      echo "UIBackgroundModes holds $mode, which it does not take for a watch app." >&2
      exit 1
      ;;
  esac
done
echo "The archived watch app is built with the watchOS $SDK SDK and holds $ARCHS."
