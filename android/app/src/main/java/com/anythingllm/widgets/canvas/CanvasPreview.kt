package com.anythingllm.widgets.canvas

import android.content.Context
import android.graphics.Bitmap
import com.anythingllm.widgets.runtime.TreeValidator
import com.anythingllm.widgets.runtime.WidgetUserError
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

/**
 * `WidgetsNative.rasterizeCanvas` for the in-app preview: the home screen rasteriser with the app's
 * palette, written as PNG files in the cache directory.
 *
 * Files rather than data URIs: an animation is up to 24 images, which as base64 would be megabytes
 * of strings across the bridge and could not be cached by React Native's image pipeline. Each name
 * is a hash of everything that shapes the pixels (node, palette, pixel ratio, frame index), so a
 * changed drawing always gets a new URI (the image cache is keyed by URI) and an unchanged one
 * reuses its file without drawing again.
 */
object CanvasPreview {
    private const val DIR = "widget-canvas"
    private const val MAX_FILES = 300
    private const val MAX_BYTES = 40L * 1024 * 1024

    /** Returns `WidgetCanvasImages` JSON. Throws [WidgetUserError] for a malformed node. */
    fun rasterize(context: Context, nodeJson: String, tokensJson: String, pixelRatio: Double): String {
        val node = try {
            JSONObject(nodeJson)
        } catch (e: Exception) {
            throw WidgetUserError("the canvas node is not valid JSON")
        }
        if (node.optString("type") != "canvas") throw WidgetUserError("expected a node with type 'canvas'")
        val check = TreeValidator.validate(node)
        if (!check.ok) throw WidgetUserError(check.message())
        val tokens = try {
            JSONObject(tokensJson)
        } catch (e: Exception) {
            throw WidgetUserError("the colour tokens are not valid JSON")
        }
        val palette = CanvasPalette.fromCss(tokens.keys().asSequence().associateWith { tokens.optString(it) })
        val ratio = pixelRatio.takeIf { it.isFinite() && it > 0 }?.coerceIn(0.5, 4.0) ?: 2.0

        val w = node.getDouble("width").toFloat()
        val h = node.getDouble("height").toFloat()
        val frames = CanvasCommands.frames(node)!!
        val animate = node.optJSONObject("animate")
        val animated = animate != null && frames.size > 1
        val cap = if (animated) CanvasBudget.FRAME_MAX_PX else CanvasBudget.STILL_MAX_PX
        val pxPerDp = CanvasBudget.pxPerDp(w, h, ratio.toFloat(), cap)

        val dir = File(context.cacheDir, DIR).apply { mkdirs() }
        val baseHash = sha256("$nodeJson\n$tokensJson\n$ratio")
        val uris = JSONArray()
        frames.forEachIndexed { i, frame ->
            val file = File(dir, "$baseHash-$i.png")
            if (file.isFile && file.length() > 0) {
                file.setLastModified(System.currentTimeMillis())
            } else {
                val bitmap = CanvasRasterizer.render(CanvasCommands.decodeFrame(frame), w, h, pxPerDp, palette)
                write(bitmap, file)
                bitmap.recycle()
            }
            uris.put("file://" + file.absolutePath)
        }
        prune(dir)
        val frameMs = if (animated) CanvasCommands.frameMs(animate!!.optDouble("durationMs"), frames.size) else 0
        return JSONObject().put("frames", uris).put("frameMs", frameMs).toString()
    }

    private fun write(bitmap: Bitmap, file: File) {
        // Written beside the target and renamed, so a reader never sees half a PNG.
        val tmp = File(file.parentFile, file.name + ".tmp")
        FileOutputStream(tmp).use { out -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, out) }
        if (!tmp.renameTo(file)) {
            tmp.delete()
            throw IllegalStateException("could not write ${file.name}")
        }
    }

    /** Keeps the newest files within the count and size caps. */
    private fun prune(dir: File) {
        val files = dir.listFiles()?.filter { it.isFile }?.sortedByDescending { it.lastModified() } ?: return
        var bytes = 0L
        files.forEachIndexed { i, f ->
            bytes += f.length()
            if (i >= MAX_FILES || bytes > MAX_BYTES) f.delete()
        }
    }

    private fun sha256(s: String): String =
        MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }.take(32)
}
