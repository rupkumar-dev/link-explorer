package com.zebbuild.linkexplorer.transports

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.HandlerThread
import java.io.ByteArrayOutputStream

class ScreenMirrorManager(private val context: Context) {
    private var projection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var thread: HandlerThread? = null

    @Volatile
    var latestJpeg: ByteArray? = null
        private set

    @Volatile
    var isRunning: Boolean = false
        private set

    fun start(resultCode: Int, data: Intent) {
        stop()
        val mgr = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val proj = mgr.getMediaProjection(resultCode, data) ?: return
        projection = proj

        val metrics = context.resources.displayMetrics
        val width = minOf(720, metrics.widthPixels)
        val height = (width.toFloat() * metrics.heightPixels / metrics.widthPixels.coerceAtLeast(1)).toInt()
        val density = metrics.densityDpi

        val ht = HandlerThread("LinkExplorerScreenMirror").apply { start() }
        thread = ht
        val handler = Handler(ht.looper)

        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        imageReader = reader
        var lastEncodeMs = 0L

        reader.setOnImageAvailableListener({ r ->
            val img = r.acquireLatestImage() ?: return@setOnImageAvailableListener
            try {
                val now = System.currentTimeMillis()
                if (now - lastEncodeMs < 80L) return@setOnImageAvailableListener
                lastEncodeMs = now

                val plane = img.planes[0]
                val buffer = plane.buffer
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val rowPadding = rowStride - pixelStride * width
                val bmp = Bitmap.createBitmap(
                    width + rowPadding / pixelStride,
                    height,
                    Bitmap.Config.ARGB_8888
                )
                bmp.copyPixelsFromBuffer(buffer)
                val cropped = if (bmp.width != width) Bitmap.createBitmap(bmp, 0, 0, width, height) else bmp
                val baos = ByteArrayOutputStream()
                cropped.compress(Bitmap.CompressFormat.JPEG, 68, baos)
                latestJpeg = baos.toByteArray()
                if (cropped !== bmp) cropped.recycle()
                bmp.recycle()
            } catch (_: Exception) {
            } finally {
                img.close()
            }
        }, handler)

        virtualDisplay = proj.createVirtualDisplay(
            "LinkExplorerMirror",
            width,
            height,
            density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            handler
        )
        isRunning = true
    }

    fun stop() {
        isRunning = false
        try {
            virtualDisplay?.release()
        } catch (_: Exception) {
        }
        virtualDisplay = null
        try {
            imageReader?.close()
        } catch (_: Exception) {
        }
        imageReader = null
        try {
            projection?.stop()
        } catch (_: Exception) {
        }
        projection = null
        thread?.quitSafely()
        thread = null
        latestJpeg = null
    }
}
