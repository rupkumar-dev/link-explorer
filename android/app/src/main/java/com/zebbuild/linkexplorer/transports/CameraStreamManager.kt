package com.zebbuild.linkexplorer.transports

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import androidx.core.content.ContextCompat

class CameraStreamManager(private val context: Context) {
    private val camManager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    private var cameraDevice: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var imageReader: ImageReader? = null
    private var thread: HandlerThread? = null

    @Volatile
    var latestJpeg: ByteArray? = null
        private set

    @Volatile
    var isRunning: Boolean = false
        private set

    @Volatile
    var useFrontCamera: Boolean = false
        private set

    fun hasCameraPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    @SuppressLint("MissingPermission")
    fun start(front: Boolean = useFrontCamera): Result<Unit> = runCatching {
        require(hasCameraPermission()) { "Camera permission not granted on phone" }
        stop()
        useFrontCamera = front
        val desiredFacing = if (front) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
        val camId = camManager.cameraIdList.firstOrNull { id ->
            camManager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == desiredFacing
        } ?: camManager.cameraIdList.firstOrNull() ?: error("No camera found")

        val ht = HandlerThread("LinkExplorerCamera").apply { start() }
        thread = ht
        val handler = Handler(ht.looper)

        val reader = ImageReader.newInstance(640, 480, ImageFormat.JPEG, 2)
        imageReader = reader
        reader.setOnImageAvailableListener({ r ->
            val img = r.acquireLatestImage() ?: return@setOnImageAvailableListener
            try {
                val buf = img.planes[0].buffer
                val bytes = ByteArray(buf.remaining())
                buf.get(bytes)
                latestJpeg = bytes
            } catch (_: Exception) {
            } finally {
                img.close()
            }
        }, handler)

        camManager.openCamera(
            camId,
            object : CameraDevice.StateCallback() {
                override fun onOpened(cam: CameraDevice) {
                    cameraDevice = cam
                    try {
                        val req = cam.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                            addTarget(reader.surface)
                            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                            set(CaptureRequest.JPEG_QUALITY, 72.toByte())
                        }
                        cam.createCaptureSession(
                            listOf(reader.surface),
                            object : CameraCaptureSession.StateCallback() {
                                override fun onConfigured(s: CameraCaptureSession) {
                                    session = s
                                    try {
                                        s.setRepeatingRequest(req.build(), null, handler)
                                        isRunning = true
                                    } catch (_: Exception) {
                                    }
                                }

                                override fun onConfigureFailed(s: CameraCaptureSession) {
                                    stop()
                                }
                            },
                            handler
                        )
                    } catch (_: Exception) {
                        stop()
                    }
                }

                override fun onDisconnected(cam: CameraDevice) {
                    cam.close()
                    stop()
                }

                override fun onError(cam: CameraDevice, error: Int) {
                    cam.close()
                    stop()
                }
            },
            handler
        )
    }

    fun stop() {
        isRunning = false
        try {
            session?.close()
        } catch (_: Exception) {
        }
        session = null
        try {
            cameraDevice?.close()
        } catch (_: Exception) {
        }
        cameraDevice = null
        try {
            imageReader?.close()
        } catch (_: Exception) {
        }
        imageReader = null
        thread?.quitSafely()
        thread = null
        latestJpeg = null
    }
}
