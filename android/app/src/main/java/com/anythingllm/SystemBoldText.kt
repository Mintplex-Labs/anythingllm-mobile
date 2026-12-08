package com.anythingllm

import android.content.res.Configuration
import android.os.Build
import android.view.ContextThemeWrapper

/**
 * Makes an activity ignore Android's "Bold font" accessibility setting (Android 12+).
 *
 * That setting makes native text views draw their default font heavier, but React Native sizes
 * each text box by measuring the regular weight. The bold text is wider than its box, so the end
 * of it wraps onto a line the box has no room for: the last word of a message, or the last letter
 * of a single word, is not shown. Zeroing the adjustment keeps what is drawn the same width as
 * what was measured.
 *
 * Call from `attachBaseContext`, after `super` - an override configuration can only be applied
 * before the activity's resources are first used.
 */
fun ContextThemeWrapper.ignoreSystemBoldText() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    applyOverrideConfiguration(Configuration().apply { fontWeightAdjustment = 0 })
}
