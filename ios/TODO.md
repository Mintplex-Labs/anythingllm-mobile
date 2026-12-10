# iOS port: status and remaining work

The app builds and runs on the iOS simulator (Xcode 26, RN 0.81, New Architecture). This file
tracks everything known to be missing or different on iOS. Tick items off as they land.

## Local setup

- `brew install cocoapods`, then `yarn pods`
- `yarn start`, then `yarn ios` (or
  `xcodebuild -workspace ios/AnythingLLM.xcworkspace -scheme AnythingLLM -destination 'platform=iOS Simulator,name=iPhone 17 Pro' CODE_SIGNING_ALLOWED=NO build`)
- Optional files, both are copied only when present:
  - `ios/GoogleService-Info.plist`: without it Firebase (Analytics + Crashlytics) is off
  - `src/assets/fonts/ClashDisplay-Medium.ttf`: licensed, see `scripts/checkBrandFonts.js`

## Blocked on account setup

- [ ] Decide the bundle ID. The Xcode project uses `ai.AnythingLLM`; `ios/fastlane/Fastfile` and
      `Matchfile` use `ai.anythingllm`. Make all three match what is registered in App Store Connect.
- [ ] Register the iOS app in Firebase and add `ios/GoogleService-Info.plist` (Android's
      `google-services.json` is committed, so this can be too).
- [ ] Enable `increased-memory-limit` and `extended-virtual-addressing` on the App ID, then add an
      `.entitlements` file to the app target. On-device models need the extra memory.
      `increased-memory-limit` is verified on a 12 GB iPhone (about 5 GB free with a 2B model loaded,
      up from about 2 GB). `extended-virtual-addressing` is untested: personal teams cannot sign it,
      so check an on-device model on the first team-signed build.

## Core features broken until ported

These Android native modules have no iOS version, and nothing in JS guards them.

- [x] **VectorBox** (RAG / embedded documents, `src/utils/VectorDB.ts`): the biggest item. Port
      to ObjectBox Swift (HNSW), or move both platforms to op-sqlite + sqlite-vec. Keep the JS
      interface and the 768-dim assumption.
- [x] **PdfParserModule** (PDF uploads, `src/utils/PDFParser.ts`): PDFKit, `PDFDocument.string`
      per page. Keep the Android error codes.
- [x] **WebScraperModule** (web scraping + summarize-URL tools): a hidden `WKWebView` attached to
      the window off-screen, then `document.body.innerText` after load settles. 30s timeout.

## Needed before a TestFlight build is usable

- [x] Toasts: `src/utils/Notification` uses `ToastAndroid` (~98 call sites, silent on iOS).
      Needs a cross-platform toast.
- [x] Info.plist:
  - [x] add calendar keys (`NSCalendarsFullAccessUsageDescription`,
        `NSCalendarsWriteOnlyAccessUsageDescription`, `NSCalendarsUsageDescription`)
  - [x] add `NSLocalNetworkUsageDescription` (LAN Ollama / LM Studio / Desktop)
  - [x] remove the empty `NSLocationWhenInUseUsageDescription`: `getLocation` is IP-based, and
        App Review rejects empty purpose strings
  - [x] portrait-only on iPhone, to match Android
- [x] On-device models:
  - [x] Enable Metal on device: `ModelStore.useMetal` is false and the providers hardcode
        `n_gpu_layers: 0`. Keep the CPU fallback for the simulator.
  - [x] Budget against the per-app limit in `memoryFit` (`deviceMemory.ios.ts`).
        `useMemoryCheck` already reads `os_proc_available_memory()` through `DeviceInfoModule`.
  - [x] `contextLength` keeps its total-RAM tiers on both platforms (`src/utils/contextLength.ts`):
        the default tops out at 2048 tokens, and a KV cache that size is small next to the weights
        that `memoryFit` already budgets.
  - [x] `use_mlock: false` on iOS.
  - [x] Stop inference and unload models when the app goes to the background
        (`useReleaseModelsInBackground.ios.ts`).
- [x] Storage:
  - [x] The database, models, `processed/` and `generated-documents/` live in Application
        Support (`src/utils/fs/appDataRoot.ios.ts`). Documents is visible in the Files app
        (`UIFileSharingEnabled`) and only holds `Exports/`. `AppDelegate.swift` moves data that
        older builds left in Documents and keeps models out of iCloud backups.
  - [x] Picked and shared files (`file://` URIs) are read by RNFS on iOS (`useAttachments`).
- [x] Downloads: models download through `useModelManager` on a background `URLSession`
      (`LARGE_DOWNLOAD_SESSION_OPTIONS`). `DownloadManager.startIOSDownload` belongs to the
      unused `ModelStore` and is not reached.
- [x] Settings → version check: off on iOS. The remote version file and the store link are for
      the Play Store. Link to the App Store once the app has a listing.
- [x] Back navigation: `BackHandler` does nothing on iOS. Every screen using
      `useHighjackBackButtonPress` has a visible back control.
- [x] Keyboard: screens with a `TextInput` keep the field above the keyboard.
- [x] Status bar style on iOS: light text in both system appearances.
- [x] System UI is always dark (`UIUserInterfaceStyle`), so the keyboard and system sheets match
      the app.
- [x] Screen headers: the back arrow sits on the title's row below the notch.
- [x] Voice input (the mic in the prompt, `@react-native-voice/voice`): asks for Speech Recognition
      and Microphone access. Works on a device; the simulator aborts in audio setup.
- [ ] Fonts: `theme.ts` and `UIAppFonts` reference Inter, which isn't in the repo (Android ships
      PlusJakartaSans), so iOS falls back to the system font. Sort fonts out on both platforms.
- [ ] Verify WatermelonDB with JSI on (currently off on both platforms) before turning it back on.

## Platform features, reworked for iOS

- [ ] AnythingLLM server: add `"ios"` to `validDeviceOs` in `server/models/mobileDevice.js`.
      Until then iOS pairing fails with "Invalid device OS - ios".

- [x] Draft text / email / calendar: `ComposeModule` wraps `MFMessageComposeViewController`,
      `MFMailComposeViewController` (falls back to `mailto:`) and `EKEventEditViewController`.
      The Messages and Mail sheets can't be tested in the simulator.
- [ ] Share to AnythingLLM: a Share Extension + App Group, for Photos, Safari URLs and text.
      "Open in…" from Files already works through `SharedContentModule`.
- [x] Reminders: local notifications within 24 hours, calendar events beyond.
- [x] Reminders: AlarmKit alarms within 24 hours on iOS 26.1+ (`AlarmKitModule`), the Reminders
      app beyond that (`RemindersModule`). AlarmKit alarms are not listed in the Clock app.
- [ ] Timers with a visible countdown: needs a Live Activity extension. Today a timer rings at its
      end time like an alarm.
- [ ] Scheduled jobs: best-effort `BGTaskScheduler` (`UIBackgroundModes` +
      `BGTaskSchedulerPermittedIdentifiers`), plus a due-time local notification. Today jobs
      run in the foreground only. Background runs can't use the GPU.
- [ ] `ScreenLockModule.isLocked` is a heuristic on iOS. Because of background suspension, the
      "reply finished while locked" notification will rarely fire.

## Cut on iOS (no platform equivalent)

- Device assistant: no default-assistant role, assist gesture, overlay or screenshot of other
  apps. Possible substitute: App Intents / App Shortcuts ("Ask AnythingLLM" via Siri, Spotlight,
  the Action button, a Control Center button).
- Quick Actions (`PROCESS_TEXT` selection-toolbar entry). Possible substitute: an Action Extension
  in the share sheet.
- Choosing a messaging, email or calendar app from a list (iOS can't list installed apps).
- Battery-optimization exemption, and enabling/disabling system integrations from inside the app.

## Release pipeline

- [ ] Gemfile: pin Ruby to something installable (or use `.ruby-version`), and adopt the RN 0.81
      template pins (`xcodeproj < 1.26`, `concurrent-ruby < 1.3.4`).
- [x] Add `ios`, `pods` and `clean:ios` scripts to `package.json`.
- [ ] Crashlytics dSYM upload phase, and keep `main.jsbundle.map` per build (like
      `scripts/buildAndroidRelease.js` does for Android).
- [ ] GitHub Actions macOS workflow that runs `ios/fastlane` `release_ios_testflight`. It needs
      the `match` repo and these secrets: `GOOGLE_SERVICES_PLIST`,
      `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_KEY_ISSUER_ID`,
      `APP_STORE_CONNECT_API_KEY_CONTENT`, `MATCH_GITHUB_TOKEN`, `MATCH_PASSWORD`.
- [ ] App Store listing: screenshots (6.9" and 6.5" iPhone; the target is iPhone only),
      privacy nutrition labels (Firebase Analytics/Crashlytics), review notes.
- [x] Remove the stale `ios/PrivacyInfo.xcprivacy`. The one in use is
      `ios/AnythingLLM/PrivacyInfo.xcprivacy`.
- [x] Update `DEVELOPMENT.md`.
- [ ] Tick the "iOS" checkbox in `README.md` once the app is on the App Store.
