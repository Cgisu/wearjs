#!/bin/sh
# Creates the Gradle wrapper scripts of a generated Wear OS project, run from
# its platforms/wearos folder, with the Gradle on PATH, as a project's first
# `wear build wearos` does. The version and the SHA-256 checksum of the
# distribution are read from gradle/wrapper/gradle-wrapper.properties, which
# `wear sync` writes. No Gradle daemon is left running.
set -eu
PROPERTIES=gradle/wrapper/gradle-wrapper.properties
VERSION=$(sed -n 's/^distributionUrl=.*gradle-\(.*\)-bin\.zip$/\1/p' "$PROPERTIES")
SUM=$(sed -n 's/^distributionSha256Sum=//p' "$PROPERTIES")
if [ -z "$VERSION" ] || [ -z "$SUM" ]; then
  echo "$PROPERTIES names no distribution version or no distributionSha256Sum." >&2
  exit 1
fi
gradle wrapper --gradle-version "$VERSION" --gradle-distribution-sha256-sum "$SUM" \
  --no-daemon --quiet
