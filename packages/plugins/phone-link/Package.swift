// swift-tools-version: 5.9
import PackageDescription

// The iPhone side of the phone link as the Capacitor plugin `PhoneLink`. The
// target compiles the phone sources the generated iPhone app compiles
// (native/ios), the codec the watch app compiles (native/watchos), and the
// Capacitor plugin around them (capacitor/ios). The privacy manifest names the
// use of user defaults, where the inbox is stored. The package and its library
// are named as the Capacitor CLI names this npm package.
let package = Package(
  name: "WearjsPluginPhoneLink",
  platforms: [.iOS(.v16)],
  products: [
    .library(name: "WearjsPluginPhoneLink", targets: ["WearPhoneLinkCapacitor"])
  ],
  dependencies: [
    .package(url: "https://github.com/ionic-team/capacitor.git", from: "9.0.0")
  ],
  targets: [
    .target(
      name: "WearPhoneLinkCapacitor",
      dependencies: [.product(name: "Capacitor", package: "capacitor")],
      path: ".",
      sources: [
        "native/ios/WearPhoneLink.swift",
        "native/ios/WearPhoneLinkInbox.swift",
        "native/watchos/WearPhoneLinkCodec.swift",
        "capacitor/ios/WearPhoneLinkCapacitor.swift",
      ],
      resources: [.process("capacitor/ios/PrivacyInfo.xcprivacy")]
    )
  ]
)
