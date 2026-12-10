import FirebaseCore
import React
import ReactAppDependencyProvider
import React_RCTAppDelegate
import UIKit

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    prepareAppDataFolder()

    // GoogleService-Info.plist is optional for local builds (see the "Copy GoogleService-Info.plist"
    // build phase). Without it Firebase stays unconfigured and JS telemetry no-ops.
    if Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil {
      FirebaseApp.configure()
    }

    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(withModuleName: "AnythingLLM", in: window, launchOptions: launchOptions)

    return true
  }

  /// App data lives in Application Support (see `src/utils/fs/appDataRoot.ios.ts`): Documents is shown
  /// in the Files app and only holds Exports. Moves anything an older build left in Documents, and
  /// keeps models out of iCloud backups since they can be downloaded again.
  private func prepareAppDataFolder() {
    let fm = FileManager.default
    guard let documents = fm.urls(for: .documentDirectory, in: .userDomainMask).first,
      let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    else { return }
    try? fm.createDirectory(at: support, withIntermediateDirectories: true)

    let moved = ["anythingllm.db", "anythingllm.db-wal", "anythingllm.db-shm", "models", "processed", "generated-documents"]
    for name in moved {
      let from = documents.appendingPathComponent(name)
      let to = support.appendingPathComponent(name)
      if fm.fileExists(atPath: from.path) && !fm.fileExists(atPath: to.path) {
        try? fm.moveItem(at: from, to: to)
      }
    }

    var models = support.appendingPathComponent("models", isDirectory: true)
    try? fm.createDirectory(at: models, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? models.setResourceValues(values)
  }

  /// Files shared to the app (share sheet / "Open in", via the document types in Info.plist) arrive here
  /// as file URLs. SharedContentModule copies them and hands them to JS. Anything else (anythingllm://
  /// deep links, see CFBundleURLTypes) goes to React Native's Linking module.
  func application(
    _ app: UIApplication,
    open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    if SharedContentModule.handleOpen(url, options: options) { return true }
    return RCTLinkingManager.application(app, open: url, options: options)
  }

  func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    RNFSBackgroundDownloads.setCompletionHandlerForIdentifier(identifier, completionHandler: completionHandler)
  }
}

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
    #if DEBUG
      RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
    #else
      Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }
}
