// swift-tools-version:6.0
import PackageDescription

// The watchOS shell's Foundation-only sources and their tests, built for the
// Mac and run with `swift test`. This folder holds the package description and
// the tests that run on the Mac only; `src/watchos-host.spec.ts` writes the
// shell sources and the shell's own unit tests (UnitTests/) of a default
// project next to them, as `wear sync` generates them, and runs the package.
//
// One test target holds all of them, as the generated project's unit-test
// target compiles the sources in: the shell's tests use the sources without an
// import. The sources are compiled in the language mode the generated project
// builds them with.
let package = Package(
  name: "WearShellHost",
  platforms: [.macOS(.v14)],
  targets: [
    .testTarget(
      name: "WearShellHostTests",
      path: "Tests/WearShellHostTests",
      swiftSettings: [.swiftLanguageMode(.v5)]
    )
  ]
)
