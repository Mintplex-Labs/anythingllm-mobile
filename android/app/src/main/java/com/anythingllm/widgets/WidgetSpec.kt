package com.anythingllm.widgets

/*
 * Mirrors of the shared constants in src/utils/Widgets/types.ts, which is the source of truth.
 * Keep these in step with that file.
 */

/** `WIDGET_LIMITS` in types.ts. */
object WidgetLimits {
    const val CODE_BYTES = 32 * 1024
    const val CPU_MS_PER_CALL = 1500L
    const val REQUESTS_PER_REFRESH = 12
    const val LOAD_ROUNDS = 3
    const val REQUEST_TIMEOUT_MS = 5000L
    const val RESPONSE_BYTES = 256 * 1024
    const val DATA_BYTES = 512 * 1024
    const val STATE_BYTES = 64 * 1024
    const val TREE_DEPTH = 8
    const val TREE_NODES = 80
    const val CHILDREN_PER_STACK = 10
    const val LIST_ITEMS = 50
    const val HOSTS_PER_WIDGET = 4
    const val SECRETS_PER_WIDGET = 4
    const val MIN_REFRESH_MINS = 15
    const val DEFAULT_REFRESH_MINS = 30
    const val NAME_LENGTH = 40
    const val DESCRIPTION_LENGTH = 140
    const val CANVAS_PER_TREE = 4
    const val CANVAS_MAX_DP = 1200
    const val CANVAS_OPS_PER_FRAME = 600
    const val CANVAS_FRAMES = 24
    const val CANVAS_MAX_FPS = 15
    const val CANVAS_MAX_DURATION_MS = 2000

    /** Not in types.ts: the shortest animation the validator accepts (the contract's 100..max range). */
    const val CANVAS_MIN_DURATION_MS = 100
}

/** `WidgetSize` and `WIDGET_SIZE_DP` in types.ts. */
enum class WidgetSize(val key: String, val widthDp: Int, val heightDp: Int) {
    SMALL("small", 180, 190),
    MEDIUM("medium", 370, 190),
    LARGE("large", 370, 400);

    companion object {
        fun fromKey(key: String?): WidgetSize? = entries.firstOrNull { it.key == key }

        /**
         * Size bucket a script sees for real dimensions. Launchers disagree on cell sizes (a 4x2 is
         * about 370x190 dp on a Pixel and 401x208 on a Samsung), so height is judged against width
         * rather than a fixed number: narrow is small, wide and short is medium, the rest is large.
         */
        fun bucketFor(widthDp: Int, heightDp: Int): WidgetSize = when {
            widthDp < SMALL_MAX_WIDTH_DP -> SMALL
            heightDp < widthDp * MEDIUM_MAX_ASPECT -> MEDIUM
            else -> LARGE
        }

        /** Two cells of a four or five column phone grid stay under this; three cells do not. */
        private const val SMALL_MAX_WIDTH_DP = 250
        private const val MEDIUM_MAX_ASPECT = 0.75
    }
}

/** `WIDGET_COLOR_TOKENS` in types.ts. */
val WIDGET_COLOR_TOKENS: List<String> = listOf(
    "surface", "onSurface", "accent", "onAccent", "muted", "good", "warning", "critical", "transparent",
)

/** `WIDGET_NODE_TYPES` in types.ts. */
val WIDGET_NODE_TYPES: List<String> = listOf(
    "vstack", "hstack", "zstack", "list", "spacer", "text", "icon", "progress", "button", "timer", "canvas",
)

/** `WIDGET_ICON_NAMES` in types.ts. */
val WIDGET_ICON_NAMES: List<String> = listOf(
    "airplane", "airplane-takeoff", "airplane-landing",
    "arrow-up", "arrow-down", "arrow-left", "arrow-right", "arrows-clockwise",
    "plus", "minus", "x", "check", "check-circle", "warning", "info",
    "clock", "timer", "calendar", "bell", "heart", "star", "fire", "lightning",
    "barbell", "person-simple-run", "bicycle", "tennis-ball", "trophy", "target",
    "sun", "moon", "cloud", "cloud-rain", "snowflake", "thermometer", "drop", "wind",
    "map-pin", "globe", "house", "car", "train",
    "currency-dollar", "chart-line-up", "chart-bar", "trend-up", "trend-down", "wallet", "shopping-cart",
    "envelope", "chat-circle", "phone",
    "play", "pause", "stop", "skip-forward", "skip-back", "music-note",
    "list", "note", "pencil", "trash", "gear", "lock", "battery-full", "wifi-high",
    "coffee", "fork-knife", "pill", "bed", "book-open", "code", "link", "eye",
)

/** `WIDGETS_CHANGED_EVENT` and `WIDGETS_OPEN_EVENT` in types.ts. */
const val WIDGETS_CHANGED_EVENT = "WidgetsChanged"
const val WIDGETS_OPEN_EVENT = "WidgetsOpenRequest"

/** `WIDGETS_MIN_ANDROID_API` in types.ts. */
const val WIDGETS_MIN_ANDROID_API = 34
