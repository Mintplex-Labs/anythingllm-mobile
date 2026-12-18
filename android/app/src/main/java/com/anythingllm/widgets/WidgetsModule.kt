package com.anythingllm.widgets

import android.os.Build
import android.util.Log
import com.anythingllm.widgets.canvas.CanvasPreview
import com.anythingllm.widgets.runtime.JsEngineSandbox
import com.anythingllm.widgets.runtime.WidgetJson
import com.anythingllm.widgets.runtime.WidgetRunner
import com.anythingllm.widgets.runtime.WidgetUserError
import com.anythingllm.widgets.surface.AppWidgetSurface
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * JS-facing half of home screen widgets (`WidgetsNative` in src/utils/Widgets/native.ts). Objects
 * cross as JSON strings in the shapes of src/utils/Widgets/types.ts. All work runs off the main
 * thread in [WidgetRunner]; rejections carry a message meant for the user or the model.
 */
class WidgetsModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val runner by lazy { WidgetRunner.get(reactContext) }

    override fun getName(): String = "WidgetsModule"

    override fun invalidate() {
        scope.cancel()
        super.invalidate()
    }

    /** Nothing below exists before Android 14, so no call may reach the runtime there. */
    private val osSupported = Build.VERSION.SDK_INT >= WIDGETS_MIN_ANDROID_API

    private fun run(promise: Promise, what: String, block: suspend () -> Any?) {
        if (!osSupported) {
            promise.reject(ERROR_CODE, "Home screen widgets need Android 14 or newer.")
            return
        }
        scope.launch {
            try {
                promise.resolve(block())
            } catch (e: WidgetUserError) {
                promise.reject(ERROR_CODE, e.message, e)
            } catch (e: kotlinx.coroutines.CancellationException) {
                promise.reject(ERROR_CODE, "cancelled", e)
            } catch (e: Exception) {
                Log.e(TAG, "$what failed", e)
                promise.reject(ERROR_CODE, e.message ?: "$what failed", e)
            }
        }
    }

    private fun supported(): Boolean = osSupported && JsEngineSandbox.isSupported()

    @ReactMethod
    fun isSupported(promise: Promise) = promise.resolve(supported())

    @ReactMethod
    fun validate(inputJson: String, promise: Promise) = run(promise, "validate") {
        val input = WidgetJson.parseValidateInput(WidgetJson.parseInput(inputJson, "input"))
        runner.validate(input).toJson().toString()
    }

    @ReactMethod
    fun create(inputJson: String, promise: Promise) = run(promise, "create") {
        runner.create(WidgetJson.parseInput(inputJson, "input")).toString()
    }

    @ReactMethod
    fun update(id: String, patchJson: String, promise: Promise) = run(promise, "update") {
        runner.update(id, WidgetJson.parseInput(patchJson, "patch")).toString()
    }

    @ReactMethod
    fun get(id: String, promise: Promise) = run(promise, "get") { runner.record(id)?.toString() }

    @ReactMethod
    fun list(promise: Promise) = run(promise, "list") { runner.records().toString() }

    @ReactMethod
    fun remove(id: String, promise: Promise) = run(promise, "remove") {
        runner.remove(id)
        null
    }

    @ReactMethod
    fun setHostApproved(id: String, host: String, approved: Boolean, promise: Promise) = run(promise, "setHostApproved") {
        runner.setHostApproved(id, host, approved).toString()
    }

    @ReactMethod
    fun setSecret(id: String, name: String, value: String, promise: Promise) = run(promise, "setSecret") {
        runner.setSecret(id, name, value).toString()
    }

    @ReactMethod
    fun clearSecret(id: String, name: String, promise: Promise) = run(promise, "clearSecret") {
        runner.setSecret(id, name, null).toString()
    }

    @ReactMethod
    fun renderPreview(id: String, size: String, refresh: Boolean, promise: Promise) = run(promise, "renderPreview") {
        val s = WidgetJson.parseSize(size)
        runner.renderAt(id, s.widthDp, s.heightDp, refresh).toJson().toString()
    }

    @ReactMethod
    fun runAction(id: String, actionJson: String, size: String, promise: Promise) = run(promise, "runAction") {
        val action = WidgetJson.parseInput(actionJson, "action")
        runner.runAction(id, action, previewSize = WidgetJson.parseSize(size)).toJson().toString()
    }

    @ReactMethod
    fun refresh(id: String, promise: Promise) = run(promise, "refresh") {
        runner.refresh(id)
        (runner.record(id) ?: throw WidgetUserError("widget $id does not exist")).toString()
    }

    @ReactMethod
    fun isPinSupported(promise: Promise) =
        promise.resolve(supported() && AppWidgetSurface.isPinSupported(reactApplicationContext))

    @ReactMethod
    fun pin(id: String, size: String, promise: Promise) = run(promise, "pin") {
        val s = WidgetJson.parseSize(size)
        runner.widget(id) ?: throw WidgetUserError("widget $id does not exist")
        AppWidgetSurface.requestPin(reactApplicationContext, id, s)
    }

    @ReactMethod
    fun rasterizeCanvas(nodeJson: String, tokensJson: String, pixelRatio: Double, promise: Promise) = run(promise, "rasterizeCanvas") {
        withContext(Dispatchers.IO) { CanvasPreview.rasterize(reactApplicationContext, nodeJson, tokensJson, pixelRatio) }
    }

    @ReactMethod
    fun consumePendingOpen(promise: Promise) = run(promise, "consumePendingOpen") { WidgetEvents.consumePendingOpen() }

    // Required for NativeEventEmitter - nothing to do, RCTDeviceEventEmitter handles subscriptions.
    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Int) {}

    companion object {
        private const val TAG = "WidgetsModule"
        private const val ERROR_CODE = "widgets_error"
    }
}
