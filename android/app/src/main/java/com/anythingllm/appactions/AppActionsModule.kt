package com.anythingllm.appactions

import android.app.SearchManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.MediaStore
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Opens another app to do one of a fixed set of things the assistant suggested in chat: show or
 * navigate to a place, play music, dial a number, find a video, or just launch an app by name.
 *
 * The model never supplies an intent, a URI or a package - only which of these actions it wants
 * and a search text. Every intent is built here from that, so nothing outside this list can be
 * opened. Nothing opens on its own either: the chat shows a card and [open] runs when the user
 * taps it.
 *
 * Which app handles an action: the one the user named when it can, else their default for that
 * kind of intent, else Android asks. All of it needs matching `<queries>` entries in the manifest
 * to be visible on Android 11+.
 */
class AppActionsModule(private val reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "AppActionsModule"

    companion object {
        private const val GOOGLE_MAPS = "com.google.android.apps.maps"
        private const val WAZE = "com.waze"
        private const val YOUTUBE = "com.google.android.youtube"

        /** Take the "play this" intent but play video - never the pick for music unless the user names them */
        private val VIDEO_PLAYERS = setOf(YOUTUBE, "com.google.android.videos")
    }

    /** What tapping the card starts. [packageName] is null when Android picks (its chooser, or nothing to show). */
    private class Target(val intent: Intent, val packageName: String?)

    private val pm: PackageManager get() = reactContext.packageManager

    private fun handlers(intent: Intent): List<String> =
        pm.queryIntentActivities(intent, 0).map { it.activityInfo.packageName }.distinct().filter { it != reactContext.packageName }

    /** The user's default app for [intent], or the only one - null when Android would show its chooser */
    private fun defaultHandler(intent: Intent, handlers: List<String>): String? {
        if (handlers.size == 1) return handlers.first()
        val resolved = pm.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
        return resolved?.takeIf { it in handlers }
    }

    /**
     * The package among [packages] whose name the user most likely meant by [name]: an exact label
     * match, then a label starting with it, then one containing it. Ties go to the shorter label,
     * so "Maps" is Google Maps and not "Maps Go".
     */
    private fun matchByName(packages: List<String>, name: String?): String? {
        val wanted = name?.trim()?.lowercase().orEmpty()
        if (wanted.isEmpty()) return null
        packages.firstOrNull { it.equals(wanted, ignoreCase = true) }?.let { return it }
        var best: String? = null
        var bestScore = 0
        var bestLength = Int.MAX_VALUE
        for (packageName in packages) {
            val label = InstalledApps.labelOf(pm, packageName)?.trim()?.lowercase() ?: continue
            val score = when {
                label == wanted -> 3
                label.startsWith(wanted) -> 2
                // Too short a fragment matches half the phone
                wanted.length >= 3 && label.contains(wanted) -> 1
                else -> 0
            }
            if (score == 0) continue
            if (score > bestScore || (score == bestScore && label.length < bestLength)) {
                best = packageName
                bestScore = score
                bestLength = label.length
            }
        }
        return best
    }

    /**
     * [intent] aimed at the app the user named, else their default, else left for Android to pick.
     * Apps in [unlessNamed] are only used when the user asked for them. Null when nothing handles it.
     */
    private fun targetFor(intent: Intent, app: String?, unlessNamed: Set<String> = emptySet()): Target? {
        val handlers = handlers(intent)
        if (handlers.isEmpty()) return null
        val usual = handlers.filter { it !in unlessNamed }.ifEmpty { handlers }
        val packageName = matchByName(handlers, app) ?: defaultHandler(intent, usual)
        if (packageName != null) intent.setPackage(packageName)
        return Target(intent, packageName)
    }

    private fun placeIntent(query: String): Intent =
        Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=${Uri.encode(query)}"))

    /**
     * Turn-by-turn directions where the app has a link for it (Google Maps, Waze). Any other maps
     * app gets the destination as a place, with its own directions button one tap away.
     */
    private fun navigationTarget(query: String, app: String?): Target? {
        val place = targetFor(placeIntent(query), app) ?: return null
        val intent = when (place.packageName) {
            GOOGLE_MAPS -> Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${Uri.encode(query)}")).setPackage(GOOGLE_MAPS)
            WAZE -> Intent(Intent.ACTION_VIEW, Uri.parse("https://waze.com/ul?q=${Uri.encode(query)}&navigate=yes")).setPackage(WAZE)
            else -> return place
        }
        // An old or cut-down build of the app may not take its own link - fall back to the place.
        return if (pm.queryIntentActivities(intent, 0).isEmpty()) place else Target(intent, place.packageName)
    }

    /** The standard "play this" intent music apps take (Spotify, YouTube Music, ...) - they search and start playing */
    private fun musicTarget(query: String, app: String?): Target? {
        val intent = Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH)
            .putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")
            .putExtra(SearchManager.QUERY, query)
        return targetFor(intent, app, VIDEO_PLAYERS)
    }

    /**
     * The dialer with the number filled in - the user still presses call, so no CALL_PHONE permission.
     * Only digits and a leading + get through, which keeps `*#` service codes out.
     */
    private fun dialTarget(query: String): Target? {
        val digits = query.filter { it.isDigit() }
        if (digits.isEmpty()) return null
        val number = if (query.trim().startsWith("+")) "+$digits" else digits
        return targetFor(Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null)), null)
    }

    /** YouTube search results - in the YouTube app when installed, else wherever the link opens (a browser) */
    private fun videoTarget(query: String): Target? {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/results?search_query=${Uri.encode(query)}"))
        val handlers = handlers(intent)
        if (handlers.isEmpty()) return null
        val packageName = if (YOUTUBE in handlers) YOUTUBE else defaultHandler(intent, handlers)
        if (packageName != null) intent.setPackage(packageName)
        return Target(intent, packageName)
    }

    /** Any app with a launcher icon, found by the name on that icon */
    private fun launchTarget(query: String): Target? {
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val packageName = matchByName(handlers(launcher), query) ?: return null
        val intent = pm.getLaunchIntentForPackage(packageName) ?: return null
        return Target(intent, packageName)
    }

    private fun build(kind: String, query: String, app: String?): Target? {
        val text = query.trim()
        if (text.isEmpty()) return null
        return when (kind) {
            "find_place" -> targetFor(placeIntent(text), app)
            "navigate" -> navigationTarget(text, app)
            "play_music" -> musicTarget(text, app)
            "call" -> dialTarget(text)
            "watch_video" -> videoTarget(text)
            "open_app" -> launchTarget(text)
            else -> null
        }
    }

    /**
     * What [open] would do, without doing it. Resolves to `{ available, app }` - `app` is
     * `{ packageName, label, icon }` for the app it opens in, or null when Android will ask.
     */
    @ReactMethod
    fun resolve(kind: String, query: String, app: String?, promise: Promise) {
        try {
            val target = build(kind, query, app)
            promise.resolve(Arguments.createMap().apply {
                putBoolean("available", target != null)
                putMap("app", target?.packageName?.let { InstalledApps.toMap(pm, it) })
            })
        } catch (e: Exception) {
            promise.reject("app_action_error", "Could not look up an app for this", e)
        }
    }

    /** Opens the app for this action. Rejects with `app_unavailable` when nothing on the phone can handle it. */
    @ReactMethod
    fun open(kind: String, query: String, app: String?, promise: Promise) {
        try {
            val target = build(kind, query, app)
            if (target == null) {
                promise.reject("app_unavailable", "No app can handle this")
                return
            }
            // Launch from the activity when there is one - starting from the application context needs NEW_TASK.
            val activity = reactContext.currentActivity
            if (activity != null) activity.startActivity(target.intent)
            else reactContext.startActivity(target.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            promise.resolve(true)
        } catch (e: Exception) {
            promise.reject("app_action_error", "Could not open the app", e)
        }
    }
}
