package com.anythingllm

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactPackage
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.defaults.DefaultReactNativeHost
import com.anythingllm.download.DownloadPackage
import com.anythingllm.storage.StoragePackage
import com.anythingllm.vector.VectorBoxPackage
import com.anythingllm.webscraper.WebScraperPackage
import com.anythingllm.pdfparser.PdfParserPackage
import com.anythingllm.scheduledjobs.ScheduledJobsPackage
import com.anythingllm.sharedcontent.SharedContentPackage
import com.anythingllm.quickcontext.QuickContextPackage
import com.anythingllm.assistant.AssistantPackage
import com.anythingllm.messaging.MessagingPackage
import com.anythingllm.alarms.AlarmPackage
import com.anythingllm.appactions.AppActionsPackage
import com.anythingllm.loopbackauth.LoopbackAuthPackage
import com.anythingllm.widgets.WidgetsPackage
import com.anythingllm.network.SafeCookieJarContainer

class MainApplication : Application(), ReactApplication {

  override val reactNativeHost: ReactNativeHost =
      object : DefaultReactNativeHost(this) {
        override fun getPackages(): List<ReactPackage> =
            PackageList(this).packages.apply {
              add(DeviceInfoPackage())
              add(KeepAwakePackage())
              add(ScreenLockPackage())
              add(DownloadPackage())
              add(StoragePackage())
              add(VectorBoxPackage())
              add(WebScraperPackage())
              add(PdfParserPackage())
              add(ScheduledJobsPackage())
              add(SharedContentPackage())
              add(QuickContextPackage())
              add(AssistantPackage())
              add(MessagingPackage())
              add(AlarmPackage())
              add(AppActionsPackage())
              add(LoopbackAuthPackage())
              add(WidgetsPackage())
            }

        override fun getJSMainModuleName(): String = "index"

        override fun getUseDeveloperSupport(): Boolean = BuildConfig.DEBUG

        override val isNewArchEnabled: Boolean = BuildConfig.IS_NEW_ARCHITECTURE_ENABLED
        override val isHermesEnabled: Boolean = BuildConfig.IS_HERMES_ENABLED
      }

  override val reactHost: ReactHost
    get() = getDefaultReactHost(applicationContext, reactNativeHost)

  override fun onCreate() {
    super.onCreate()
    SafeCookieJarContainer.install(this)
    loadReactNative(this)
  }
}
