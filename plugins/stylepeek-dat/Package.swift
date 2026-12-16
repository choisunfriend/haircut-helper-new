// swift-tools-version: 6.0
// Stylepeek DAT 플러그인 — Capacitor 7 SPM 프로젝트용.
// DAT iOS SDK 는 Swift Package 로만 나옴(iOS 17.2+, Xcode 26.4+). CocoaPods iOS 프로젝트에서는 README 참고.
import PackageDescription

let package = Package(
    name: "StylepeekDat",
    platforms: [.iOS("17.2")],
    products: [
        .library(name: "StylepeekDat", targets: ["StylepeekDatPlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "7.0.0"),
        .package(url: "https://github.com/meta/meta-wearables-dat-ios", exact: "1.1.1")
    ],
    targets: [
        .target(
            name: "StylepeekDatPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm"),
                .product(name: "MWDATCore", package: "meta-wearables-dat-ios"),
                .product(name: "MWDATDisplay", package: "meta-wearables-dat-ios"),
                .product(name: "MWDATMockDevice", package: "meta-wearables-dat-ios")
            ],
            path: "ios/Sources/StylepeekDatPlugin",
            swiftSettings: [.swiftLanguageMode(.v5)]
        )
    ]
)
