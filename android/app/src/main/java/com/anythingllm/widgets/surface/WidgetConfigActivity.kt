package com.anythingllm.widgets.surface

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Bundle
import android.text.TextUtils
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.annotation.ColorInt
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.anythingllm.R
import com.anythingllm.widgets.WidgetSize
import com.anythingllm.widgets.runtime.WidgetRunner
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The bottom sheet over the home screen for one placed copy: "which widget goes here?" when the
 * launcher places a new copy (or the copy has none), and reload / edit / swap when it is
 * reconfigured. Plain views so it opens instantly without starting React Native.
 *
 * Result: a copy the launcher is placing is discarded unless this finishes with RESULT_OK, so that
 * is set only once a widget was chosen. Reconfiguring an assigned copy always reports RESULT_OK;
 * there is nothing to undo.
 */
class WidgetConfigActivity : ComponentActivity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID
    private lateinit var title: TextView
    private lateinit var body: LinearLayout
    private val palette by lazy {
        SheetColors((resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES)
    }

    /** The Quick Actions card colours (src/quickContext), light or dark with the system. */
    private class SheetColors(night: Boolean) {
        @ColorInt val card = if (night) 0xFF1B1B1E.toInt() else 0xFFFFFFFF.toInt()
        @ColorInt val text = if (night) 0xFFFFFFFF.toInt() else 0xFF0E0F0F.toInt()
        /** Text on a [text] coloured fill (the primary button). */
        @ColorInt val onText = if (night) 0xFF0E0F0F.toInt() else 0xFFFFFFFF.toInt()
        @ColorInt val muted = if (night) 0xFF9F9FA0.toInt() else 0xFF6F6F71.toInt()
        @ColorInt val row = if (night) 0x0DFFFFFF else 0x0D000000
        @ColorInt val ripple = if (night) 0x1FFFFFFF else 0x1F000000
        /** Dimmed home screen behind the sheet. */
        @ColorInt val scrim = 0x8C000000.toInt()
    }

    private data class Choice(val id: String, val name: String, val description: String?, val defaultSize: WidgetSize)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        appWidgetId = intent?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            ?: AppWidgetManager.INVALID_APPWIDGET_ID
        // Exported for the launcher, so only act on copies that really belong to one of our providers.
        val provider = try {
            AppWidgetManager.getInstance(this).getAppWidgetInfo(appWidgetId)?.provider
        } catch (e: Exception) {
            null
        }
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID || provider !in DynamicWidgetProviders.components(this)) {
            finish()
            return
        }
        setResult(Activity.RESULT_CANCELED, result())
        setContentView(buildSheet())
        body.addView(progressRow(null))

        scope.launch {
            val runner = WidgetRunner.get(applicationContext)
            val assigned = try {
                withContext(Dispatchers.IO) {
                    runner.instance(appWidgetId)?.widgetId?.let { runner.widget(it) }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Could not read widget copy $appWidgetId", e)
                null
            }
            if (assigned != null) {
                setResult(Activity.RESULT_OK, result())
                showAssigned(assigned.id, assigned.name)
            } else {
                showChoices()
            }
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun result() = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)

    // ---------------------------------------------------------------- modes

    private fun showAssigned(widgetId: String, name: String) {
        title.text = name
        body.removeAllViews()
        body.addView(actionRow(getString(R.string.widget_config_reload)) { reload(widgetId) })
        body.addView(actionRow(getString(R.string.widget_config_edit)) {
            WidgetOpenActivity.open(this, widgetId)
            finish()
        })
        body.addView(actionRow(getString(R.string.widget_config_change)) { showChoices() })
    }

    private fun showChoices() {
        title.setText(R.string.widget_choose_title)
        body.removeAllViews()
        body.addView(progressRow(null))
        scope.launch {
            val choices = try {
                withContext(Dispatchers.IO) {
                    val records = WidgetRunner.get(applicationContext).records()
                    (0 until records.length()).map { i ->
                        val r = records.getJSONObject(i)
                        Choice(
                            id = r.getString("id"),
                            name = r.optString("name"),
                            description = if (r.isNull("description")) null else r.optString("description").ifBlank { null },
                            defaultSize = WidgetSize.fromKey(r.optString("defaultSize")) ?: WidgetSize.MEDIUM,
                        )
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Could not list widgets", e)
                emptyList()
            }
            body.removeAllViews()
            if (choices.isEmpty()) {
                showEmpty()
                return@launch
            }
            choices.forEach { choice -> body.addView(choiceRow(choice) { choose(choice) }) }
        }
    }

    private fun showEmpty() {
        title.setText(R.string.widget_config_empty_title)
        body.addView(text(getString(R.string.widget_config_empty_body), 14f, palette.muted).apply {
            setPadding(0, 0, 0, dp(16))
        })
        body.addView(TextView(this).apply {
            text = getString(R.string.widget_config_open_app)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            typeface = MEDIUM
            gravity = Gravity.CENTER
            setTextColor(palette.onText)
            background = pill(palette.text, radius = dp(999).toFloat())
            setPadding(dp(20), dp(12), dp(20), dp(12))
            setOnClickListener {
                WidgetOpenActivity.openApp(this@WidgetConfigActivity)
                finish()
            }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }

    // ---------------------------------------------------------------- actions

    private fun choose(choice: Choice) {
        body.removeAllViews()
        body.addView(progressRow(choice.name))
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    val (w, h) = WidgetPlacement.sizeOrDefault(applicationContext, appWidgetId, choice.defaultSize)
                    WidgetRunner.get(applicationContext).attachInstance(appWidgetId, choice.id, w, h, fromApp = false)
                    // The launcher sends no update after a configure activity; the copy must be drawn here.
                    AppWidgetSurface.updateCopies(applicationContext, listOf(appWidgetId))
                }
                setResult(Activity.RESULT_OK, result())
            } catch (e: Exception) {
                Log.e(TAG, "Could not assign ${choice.id} to copy $appWidgetId", e)
            }
            finish()
        }
    }

    private fun reload(widgetId: String) {
        body.removeAllViews()
        body.addView(progressRow(getString(R.string.widget_config_reloading)))
        scope.launch {
            val request = WidgetRefresh.refreshNow(applicationContext, widgetId)
            if (request == null) {
                // Reloaded moments ago; show the state briefly so the tap still reads as done.
                delay(600)
            } else {
                withTimeoutOrNull(RELOAD_WAIT_MS) {
                    while (!withContext(Dispatchers.IO) { WidgetRefresh.isFinished(applicationContext, request) }) delay(250)
                }
            }
            finish()
        }
    }

    // ---------------------------------------------------------------- views

    private fun buildSheet(): View {
        title = text("", 18f, palette.text).apply {
            typeface = MEDIUM
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            setPadding(0, 0, 0, dp(16))
        }
        body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = object : ScrollView(this) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                // Long lists scroll inside the sheet instead of pushing it off the top of the screen.
                val max = (resources.displayMetrics.heightPixels * 0.6f).toInt()
                super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(max, MeasureSpec.AT_MOST))
            }
        }.apply {
            isVerticalScrollBarEnabled = false
            addView(body)
        }
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            isClickable = true // taps on the sheet must not reach the scrim behind it
            background = GradientDrawable().apply {
                setColor(palette.card)
                val r = dp(30).toFloat()
                cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f)
            }
            addView(title)
            addView(scroll)
        }
        val base = dp(20)
        ViewCompat.setOnApplyWindowInsetsListener(card) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(base, base, base, dp(16) + bars.bottom)
            insets
        }
        card.setPadding(base, base, base, dp(16))
        val maxWidth = dp(SHEET_MAX_WIDTH_DP)
        return FrameLayout(this).apply {
            setBackgroundColor(palette.scrim)
            contentDescription = getString(R.string.widget_config_close)
            setOnClickListener { finish() }
            val width = if (resources.displayMetrics.widthPixels > maxWidth) maxWidth else ViewGroup.LayoutParams.MATCH_PARENT
            addView(card, FrameLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL))
        }
    }

    private fun choiceRow(choice: Choice, onClick: () -> Unit): View = row(onClick).apply {
        addView(LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            addView(text(choice.name, 16f, palette.text).apply { singleLine() })
            choice.description?.let { addView(text(it, 14f, palette.muted).apply { singleLine() }) }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    }

    private fun actionRow(label: String, onClick: () -> Unit): View = row(onClick).apply {
        addView(text(label, 16f, palette.text).apply { singleLine() }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
    }

    private fun progressRow(label: String?): View = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(14), dp(12), dp(14), dp(12))
        addView(ProgressBar(context).apply {
            isIndeterminate = true
            indeterminateTintList = ColorStateList.valueOf(palette.muted)
        }, LinearLayout.LayoutParams(dp(20), dp(20)).apply { if (label != null) marginEnd = dp(12) })
        if (label != null) addView(text(label, 16f, palette.text).apply { singleLine() })
    }

    /** A tappable row in the style of the Quick Actions card's toggles. */
    private fun row(onClick: () -> Unit) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(14), dp(12), dp(14), dp(12))
        background = RippleDrawable(
            ColorStateList.valueOf(palette.ripple),
            pill(palette.row, radius = dp(16).toFloat()),
            null,
        )
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        }
    }

    private fun text(value: String, sizeSp: Float, @ColorInt color: Int) = TextView(this).apply {
        text = value
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        setTextColor(color)
    }

    private fun TextView.singleLine() {
        maxLines = 1
        ellipsize = TextUtils.TruncateAt.END
    }

    private fun pill(fill: Int, radius: Float) = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = radius
    }

    private fun Context.dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    private companion object {
        const val TAG = "WidgetConfigActivity"
        const val RELOAD_WAIT_MS = 15_000L
        /** Same as the Quick Actions card on wide screens. */
        const val SHEET_MAX_WIDTH_DP = 640
        val MEDIUM: Typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    }
}
