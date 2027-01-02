#!/bin/sh
# Typechecks a generated watchOS shell against the watchOS simulator SDK, run
# from its platforms/watchos folder: the app sources as a Release build, as
# a Debug build (the development channel is compiled in Debug only) and as a
# Measure build (the recorder is compiled in the Measure configuration only),
# the widget extension when the project has one, the UI tests and the unit
# tests (as a Release and as a Debug build); then checks that the two scripts
# parse.
set -eu
PLAT=$(xcrun --sdk watchsimulator --show-sdk-platform-path)
for FLAGS in "" "-D DEBUG" "-D WEAR_MEASURE"; do
  # shellcheck disable=SC2086 # FLAGS is empty or two words on purpose.
  xcrun -sdk watchsimulator swiftc -typecheck $FLAGS \
    -target arm64-apple-watchos10.0-simulator \
    -import-objc-header Sources/WearBridging.h -I Vendor/quickjs \
    Sources/*.swift Native/*.swift
done
# The extension and the unit tests compile these sources of the app in.
WIDGETS=
if [ -d Widgets ]; then
  WIDGETS="Sources/WearWidgetsStore.swift Sources/WearWidgetsTable.swift"
  # shellcheck disable=SC2086 # WIDGETS is two paths without spaces.
  xcrun -sdk watchsimulator swiftc -typecheck -application-extension \
    -target arm64-apple-watchos10.0-simulator Widgets/*.swift $WIDGETS
fi
xcrun -sdk watchsimulator swiftc -typecheck \
  -target arm64-apple-watchos10.0-simulator \
  -F "$PLAT/Developer/Library/Frameworks" -I "$PLAT/Developer/usr/lib" UITests/*.swift
# The unit tests as a Release and as a Debug build (the rules of the
# development channel and their tests are compiled in Debug only).
for FLAGS in "" "-D DEBUG"; do
  # shellcheck disable=SC2086 # FLAGS and WIDGETS are empty or words without spaces on purpose.
  xcrun -sdk watchsimulator swiftc -typecheck $FLAGS \
    -target arm64-apple-watchos10.0-simulator \
    -F "$PLAT/Developer/Library/Frameworks" -I "$PLAT/Developer/usr/lib" \
    Sources/RenderTree.swift Sources/WearPolicy.swift Sources/WearBridgeTypes.swift \
    Sources/WearGenerated.swift Sources/WearPerf.swift $WIDGETS UnitTests/*.swift
done
node --check Resources/bootstrap.js
node --check app/app.js
