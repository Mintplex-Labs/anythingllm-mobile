package com.anythingllm

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.drawable.ColorDrawable
import android.os.Bundle  // Required for onCreate parameter
import androidx.core.view.WindowInsetsControllerCompat


class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "AnythingLLM"

  /**
   * Returns the instance of the [ReactActivityDelegate]. [SharedHostReactActivityDelegate] is the
   * default delegate plus a guard for the ReactHost this activity shares with the overlays.
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      SharedHostReactActivityDelegate(this, mainComponentName)

  override fun attachBaseContext(newBase: Context) {
    super.attachBaseContext(newBase)
    ignoreSystemBoldText()
  }

  override fun onCreate(savedInstanceState: Bundle?) {
      // Edge-to-edge is applied by ReactActivity via the edgeToEdgeEnabled gradle property.
      // Pass null to prevent react-native-screens fragments from being restored
      // This fixes the "Screen fragments should never be restored" crash
      // See: https://github.com/software-mansion/react-native-screens/issues/17
      // and https://github.com/software-mansion/react-native-screens?tab=readme-ov-file#android
      super.onCreate(null)
      // Phones stay in portrait. Tablets, foldables' inner screens, Chromebooks and desktop windows rotate and
      // resize freely and get the wide layout (src/hooks/useWideLayout.ts). Set here and not in the manifest,
      // where it would apply to every device and keep large screens letterboxed in portrait.
      if (resources.configuration.smallestScreenWidthDp < 600) {
          requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
      }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
      super.onConfigurationChanged(newConfig)
      // uiMode is in configChanges, so a light/dark switch keeps this activity: restyle the window for the new
      // mode, as the theme and ReactActivityDelegate.onCreate did for the one it launched in.
      val themed = createConfigurationContext(newConfig)
      window.setBackgroundDrawable(ColorDrawable(themed.getColor(R.color.splash_background)))
      WindowInsetsControllerCompat(window, window.decorView).isAppearanceLightNavigationBars =
          themed.resources.getBoolean(R.bool.light_system_bars)
  }

  override fun onSaveInstanceState(outState: Bundle) {
      super.onSaveInstanceState(outState)
      // onCreate(null) above means saved state is never restored, so don't send it over Binder.
      // EditText saves its full text in the view hierarchy state; a large paste into the chat
      // composer exceeds the ~1MB transaction limit and crashes with TransactionTooLargeException.
      outState.clear()
  }
}
