package com.anythingllm.appactions

import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.io.ByteArrayOutputStream

/**
 * Describes an installed app to the JS side as `{ packageName, label, icon }`, which is what the
 * chat cards show next to something that opens in another app. An app is only visible here when
 * a `<queries>` entry in the manifest matches it (Android 11+).
 */
object InstalledApps {
    private const val ICON_SIZE_PX = 96

    fun labelOf(pm: PackageManager, packageName: String): String? = try {
        pm.getApplicationLabel(pm.getApplicationInfo(packageName, 0)).toString()
    } catch (e: PackageManager.NameNotFoundException) {
        null
    }

    /** The app's launcher icon as a PNG data URI, or null if it could not be read */
    fun iconDataUri(pm: PackageManager, packageName: String): String? = try {
        val bitmap = drawableToBitmap(pm.getApplicationIcon(packageName))
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    } catch (e: Exception) {
        null
    }

    private fun drawableToBitmap(drawable: Drawable): Bitmap {
        if (drawable is BitmapDrawable && drawable.bitmap != null) {
            return Bitmap.createScaledBitmap(drawable.bitmap, ICON_SIZE_PX, ICON_SIZE_PX, true)
        }
        // Adaptive icons have no intrinsic bitmap - draw them onto a canvas.
        val bitmap = Bitmap.createBitmap(ICON_SIZE_PX, ICON_SIZE_PX, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        drawable.setBounds(0, 0, canvas.width, canvas.height)
        drawable.draw(canvas)
        return bitmap
    }

    /** `{ packageName, label, icon }`, or null when the app is not installed (or not visible to us) */
    fun toMap(pm: PackageManager, packageName: String): WritableMap? {
        val label = labelOf(pm, packageName) ?: return null
        return Arguments.createMap().apply {
            putString("packageName", packageName)
            putString("label", label)
            putString("icon", iconDataUri(pm, packageName))
        }
    }
}
