package com.anythingllm.widgets.surface

import android.content.Context
import android.widget.RemoteViews
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.glance.GlanceTheme
import androidx.glance.color.ColorProvider
import androidx.glance.color.DayNightColorProvider
import androidx.glance.color.ColorProviders
import androidx.glance.color.colorProviders
import com.anythingllm.widgets.canvas.CanvasPalette
import androidx.glance.unit.ColorProvider
import androidx.glance.unit.FixedColorProvider

/**
 * Colour tokens resolved at draw time from the app's own light and dark palettes (src/utils/palette.ts),
 * so a widget follows the system's light/dark mode and matches the in-app preview exactly.
 *
 * Wallpaper-derived dynamic colours are deliberately not used: a drawing is rasterised to a bitmap,
 * which cannot follow a wallpaper change until the widget next redraws, so drawings and native nodes
 * would disagree. With fixed pairs the launcher holds both variants and nothing goes stale.
 */
object WidgetColors {
    private val SURFACE = ColorProvider(day = Color(0xFFFFFFFF), night = Color(0xFF27282A))
    private val ON_SURFACE = ColorProvider(day = Color(0xFF0E0F0F), night = Color(0xFFFFFFFF))
    private val MUTED = ColorProvider(day = Color(0xFF6F6F71), night = Color(0xFF9F9FA0))
    private val ACCENT = ColorProvider(Color(0xFF36BFFA))
    private val ON_ACCENT = ColorProvider(Color(0xFF0E0F0F))
    private val CRITICAL = ColorProvider(day = Color(0xFFD92D20), night = Color(0xFFF97066))

    /** Every Material role Glance asks for, filled from the six colours above. */
    val scheme: ColorProviders = colorProviders(
        primary = ACCENT, onPrimary = ON_ACCENT, primaryContainer = ACCENT, onPrimaryContainer = ON_ACCENT,
        secondary = ACCENT, onSecondary = ON_ACCENT, secondaryContainer = SURFACE, onSecondaryContainer = ON_SURFACE,
        tertiary = ACCENT, onTertiary = ON_ACCENT, tertiaryContainer = SURFACE, onTertiaryContainer = ON_SURFACE,
        error = CRITICAL, errorContainer = SURFACE, onError = ON_SURFACE, onErrorContainer = CRITICAL,
        background = SURFACE, onBackground = ON_SURFACE, surface = SURFACE, onSurface = ON_SURFACE,
        surfaceVariant = SURFACE, onSurfaceVariant = MUTED, outline = MUTED,
        inverseOnSurface = SURFACE, inverseSurface = ON_SURFACE, inversePrimary = ACCENT,
        widgetBackground = SURFACE,
    )

    private val GOOD = ColorProvider(day = Color(0xFF039855), night = Color(0xFF6CE9A6))
    private val WARNING = ColorProvider(day = Color(0xFFB54708), night = Color(0xFFFCD34D))
    private val TRANSPARENT = ColorProvider(Color.Transparent)

    val warning: ColorProvider get() = WARNING

    /** A token or hex string as a provider, or [fallback] when [value] is neither. */
    @Composable
    fun resolve(value: String?, fallback: ColorProvider): ColorProvider {
        if (value == null) return fallback
        val colors = GlanceTheme.colors
        return when (value) {
            "surface" -> colors.surface
            "onSurface" -> colors.onSurface
            "muted" -> colors.onSurfaceVariant
            "accent" -> colors.primary
            "onAccent" -> colors.onPrimary
            "critical" -> colors.error
            "good" -> GOOD
            "warning" -> WARNING
            "transparent" -> TRANSPARENT
            else -> parseHex(value)?.let { ColorProvider(Color(it)) } ?: fallback
        }
    }

    /** `#RRGGBB` or `#AARRGGBB` as an ARGB int, or null. */
    fun parseHex(value: String): Int? {
        if (!value.startsWith("#")) return null
        val hex = value.substring(1)
        if (hex.length != 6 && hex.length != 8) return null
        if (!hex.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) return null
        val raw = hex.toLong(16)
        return (if (hex.length == 6) raw or 0xFF000000L else raw).toInt()
    }

    /** [provider] at [alpha] times its own opacity. */
    fun withAlpha(provider: ColorProvider, alpha: Float): ColorProvider = when (provider) {
        is FixedColorProvider -> ColorProvider(provider.color.faded(alpha))
        is DayNightColorProvider -> ColorProvider(day = provider.day.faded(alpha), night = provider.night.faded(alpha))
        else -> provider
    }

    /** Sets a TextView's colour inside [views] so it still follows the launcher's light/dark mode. */
    fun applyTextColor(context: Context, views: RemoteViews, viewId: Int, provider: ColorProvider) {
        if (provider is DayNightColorProvider) {
            views.setColorInt(viewId, "setTextColor", provider.day.toArgb(), provider.night.toArgb())
        } else {
            views.setTextColor(viewId, provider.getColor(context).toArgb())
        }
    }

    /** Token colours for drawings in light and dark mode: the same roles [resolve] gives native nodes. */
    val canvasPalettes: Pair<CanvasPalette, CanvasPalette> by lazy {
        val c = scheme
        val roles = mapOf(
            "surface" to c.surface, "onSurface" to c.onSurface, "muted" to c.onSurfaceVariant,
            "accent" to c.primary, "onAccent" to c.onPrimary, "critical" to c.error,
            "good" to GOOD, "warning" to WARNING, "transparent" to TRANSPARENT,
        )
        CanvasPalette(roles.mapValues { dayNight(it.value).first }) to CanvasPalette(roles.mapValues { dayNight(it.value).second })
    }

    private fun dayNight(provider: ColorProvider): Pair<Int, Int> = when (provider) {
        is DayNightColorProvider -> provider.day.toArgb() to provider.night.toArgb()
        is FixedColorProvider -> provider.color.toArgb().let { it to it }
        else -> error("Widget colours are fixed or day/night pairs")
    }

    private fun Color.faded(alpha: Float) = copy(alpha = this.alpha * alpha)
}
