package com.zebbuild.linkexplorer.network

import android.app.ActivityManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.SystemClock
import com.zebbuild.linkexplorer.data.ConfigStore
import com.zebbuild.linkexplorer.data.LocalFsService
import com.zebbuild.linkexplorer.model.DevicePermissions
import com.zebbuild.linkexplorer.model.FileEntry
import com.zebbuild.linkexplorer.model.PairedDevice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Locale

class LinkHttpServer(
    private val context: Context,
    private val store: ConfigStore,
    private val fsService: LocalFsService,
    private val screenFrameProvider: () -> ByteArray? = { null },
    private val cameraFrameProvider: () -> ByteArray? = { null },
    private val onCameraControl: (action: String, front: Boolean) -> Result<Unit> = { _, _ -> Result.success(Unit) },
    private val onPaired: (PairedDevice) -> Unit = {},
    private val onClipboardUpdated: (String) -> Unit = {}
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var serverSocket: ServerSocket? = null
    private var acceptJob: Job? = null

    @Volatile
    var activePin: String? = null
        private set

    @Volatile
    var pinExpiresAt: Long = 0L
        private set

    fun generatePairingPin(): String {
        val pin = store.generatePin()
        activePin = pin
        pinExpiresAt = System.currentTimeMillis() + 5 * 60_000L
        return pin
    }

    fun start(port: Int) {
        if (serverSocket != null) return
        val ss = ServerSocket(port, 64, InetAddress.getByName("0.0.0.0"))
        serverSocket = ss
        acceptJob = scope.launch {
            while (isActive && !ss.isClosed) {
                try {
                    val client = ss.accept()
                    launch { handleClient(client) }
                } catch (_: Exception) {
                    if (ss.isClosed) break
                }
            }
        }
    }

    fun stop() {
        acceptJob?.cancel()
        acceptJob = null
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
    }

    private fun handleClient(socket: Socket) {
        socket.use { sock ->
            sock.soTimeout = 30_000
            val input = BufferedInputStream(sock.getInputStream(), 65536)
            val output = BufferedOutputStream(sock.getOutputStream(), 65536)

            val requestLine = readLineCrLf(input) ?: return
            val parts = requestLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase(Locale.US)
            val rawTarget = parts[1]

            val headers = mutableMapOf<String, String>()
            while (true) {
                val line = readLineCrLf(input) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val k = line.substring(0, colon).trim().lowercase(Locale.US)
                    val v = line.substring(colon + 1).trim()
                    headers[k] = v
                }
            }

            if (method == "OPTIONS") {
                writeResponse(output, 204, "text/plain", ByteArray(0))
                return
            }

            val qIdx = rawTarget.indexOf('?')
            val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val query = parseQuery(if (qIdx >= 0) rawTarget.substring(qIdx + 1) else "")
            val contentLength = headers["content-length"]?.toLongOrNull() ?: 0L
            val remoteIp = sock.inetAddress.hostAddress ?: ""

            try {
                if (method == "GET" && path == "/api/ping") {
                    val s = store.getSettings()
                    val obj = JSONObject().apply {
                        put("protocol", "linkexplorer-v1")
                        put("deviceId", s.deviceId)
                        put("deviceName", s.deviceName)
                        put("platform", "android")
                        put("port", s.port)
                        put("hasFullStorage", fsService.hasFullStoragePermission())
                    }
                    writeJson(output, 200, obj)
                    return
                }

                if (method == "POST" && path == "/api/pair/request") {
                    val body = JSONObject(readSmallBody(input, contentLength))
                    val pin = body.optString("pin", "").trim()
                    val validPin = activePin != null && System.currentTimeMillis() <= pinExpiresAt && pin == activePin
                    if (!validPin) {
                        writeError(output, 403, "Invalid or expired pairing PIN on Phone")
                        return
                    }
                    val devId = body.optString("deviceId").ifBlank {
                        writeError(output, 400, "deviceId required")
                        return
                    }
                    val devName = body.optString("deviceName", "Windows PC")
                    val token = store.generateToken()
                    val paired = PairedDevice(
                        deviceId = devId,
                        deviceName = devName,
                        platform = body.optString("platform", "windows"),
                        token = token,
                        pairedAt = System.currentTimeMillis(),
                        lastSeenAt = System.currentTimeMillis(),
                        lastHost = remoteIp,
                        permissions = DevicePermissions()
                    )
                    store.upsertPairedDevice(paired)
                    activePin = null
                    onPaired(paired)
                    val s = store.getSettings()
                    writeJson(
                        output,
                        200,
                        JSONObject().apply {
                            put("token", token)
                            put("serverDeviceId", s.deviceId)
                            put("serverDeviceName", s.deviceName)
                        }
                    )
                    return
                }

                if (method == "POST" && path == "/api/pair/usb-auto") {
                    val isLoopback = remoteIp == "127.0.0.1" || remoteIp == "::1" || remoteIp == "0:0:0:0:0:0:0:1"
                    if (!isLoopback || !store.getSettings().usbAutoTrust) {
                        writeError(output, 403, "USB auto-trust requires physical USB loopback connection")
                        return
                    }
                    val body = JSONObject(readSmallBody(input, contentLength))
                    val devId = body.optString("deviceId").ifBlank { "usb-host" }
                    val devName = body.optString("deviceName", "Windows PC (USB)")
                    val existing = store.findById(devId)
                    val token = existing?.token ?: store.generateToken()
                    val paired = PairedDevice(
                        deviceId = devId,
                        deviceName = devName,
                        platform = "windows",
                        token = token,
                        pairedAt = existing?.pairedAt ?: System.currentTimeMillis(),
                        lastSeenAt = System.currentTimeMillis(),
                        lastHost = remoteIp,
                        permissions = existing?.permissions ?: DevicePermissions()
                    )
                    store.upsertPairedDevice(paired)
                    onPaired(paired)
                    val s = store.getSettings()
                    writeJson(
                        output,
                        200,
                        JSONObject().apply {
                            put("token", token)
                            put("serverDeviceId", s.deviceId)
                            put("serverDeviceName", s.deviceName)
                        }
                    )
                    return
                }

                // Authenticated endpoints
                val bearer = headers["authorization"]?.removePrefix("Bearer ")?.trim()
                    ?: query["token"]
                val device = store.findByToken(bearer)
                if (device == null) {
                    writeError(output, 401, "Unauthorized: invalid or missing pairing token")
                    return
                }
                val perms = device.permissions

                when {
                    method == "GET" && path == "/api/roots" -> {
                        val arr = JSONArray()
                        for (r in fsService.getStorageRoots()) {
                            arr.put(
                                JSONObject().apply {
                                    put("id", r.id)
                                    put("label", r.label)
                                    put("path", r.path)
                                    put("kind", r.kind)
                                    put("totalBytes", r.totalBytes)
                                    put("freeBytes", r.freeBytes)
                                }
                            )
                        }
                        writeJson(output, 200, JSONObject().put("roots", arr))
                    }

                    method == "GET" && path == "/api/fs/list" -> {
                        val target = query["path"] ?: fsService.getPrimaryStoragePath()
                        val sort = query["sort"] ?: "name"
                        val order = query["order"] ?: "asc"
                        val showHidden = query["showHidden"] == "true"
                        val (resolved, parent, entries) = fsService.listDirectory(target, sort, order, showHidden)
                        writeJson(
                            output,
                            200,
                            JSONObject().apply {
                                put("path", resolved)
                                if (parent != null) put("parentPath", parent) else put("parentPath", JSONObject.NULL)
                                put("entries", entriesToJson(entries))
                            }
                        )
                    }

                    method == "GET" && path == "/api/fs/search" -> {
                        val root = query["root"] ?: fsService.getPrimaryStoragePath()
                        val q = query["query"] ?: ""
                        val limit = (query["limit"]?.toIntOrNull() ?: 100).coerceAtMost(300)
                        val found = fsService.searchDirectory(root, q, limit)
                        writeJson(output, 200, JSONObject().put("entries", entriesToJson(found)))
                    }

                    method == "GET" && path == "/api/fs/analyze" -> {
                        val root = query["root"] ?: fsService.getPrimaryStoragePath()
                        writeJson(output, 200, fsService.analyzeStorage(root))
                    }

                    method == "GET" && path == "/api/fs/download" -> {
                        val target = fsService.resolveSafePath(query["path"] ?: "")
                        if (!target.exists() || target.isDirectory) {
                            writeError(output, 404, "File not found")
                            return
                        }
                        serveFileWithRange(target, headers["range"], output)
                    }

                    method == "GET" && path == "/api/fs/thumbnail" -> {
                        val size = (query["size"]?.toIntOrNull() ?: 240).coerceIn(64, 480)
                        val thumb = fsService.getOrCreateThumbnail(query["path"] ?: "", size)
                        if (thumb == null || !thumb.exists()) {
                            writeError(output, 404, "Thumbnail unavailable")
                            return
                        }
                        writeResponse(output, 200, "image/jpeg", thumb.readBytes())
                    }

                    method == "POST" && path == "/api/fs/upload" -> {
                        if (perms.readOnly) {
                            writeError(output, 403, "Device is read-only")
                            return
                        }
                        val destDir = fsService.resolveSafePath(query["destDir"] ?: fsService.getPrimaryStoragePath())
                        destDir.mkdirs()
                        val rawName = File(query["name"] ?: "upload.bin").name
                        val safeName = rawName.replace(Regex("[<>:\"/\\\\|?*\\x00-\\x1F]"), "_")
                        val offset = (query["offset"]?.toLongOrNull() ?: 0L).coerceAtLeast(0L)
                        val target = fsService.resolveSafePath(File(destDir, safeName).path)

                        if (offset == 0L) {
                            FileOutputStream(target, false).use { out ->
                                copyExactBytes(input, out, contentLength)
                            }
                        } else {
                            if (!target.exists()) {
                                writeError(output, 409, "Partial file missing for resume")
                                return
                            }
                            RandomAccessFile(target, "rw").use { raf ->
                                raf.seek(offset)
                                val buf = ByteArray(65536)
                                var remaining = contentLength
                                while (remaining > 0) {
                                    val n = input.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
                                    if (n < 0) break
                                    raf.write(buf, 0, n)
                                    remaining -= n
                                }
                            }
                        }
                        writeJson(
                            output,
                            200,
                            JSONObject().apply {
                                put("path", target.canonicalPath)
                                put("size", target.length())
                            }
                        )
                    }

                    method == "POST" && path == "/api/fs/mkdir" -> {
                        if (perms.readOnly) {
                            writeError(output, 403, "Device is read-only")
                            return
                        }
                        val body = JSONObject(readSmallBody(input, contentLength))
                        val created = fsService.makeDirectory(body.getString("path"))
                        writeJson(output, 200, JSONObject().put("path", created))
                    }

                    method == "POST" && path == "/api/fs/rename" -> {
                        if (perms.readOnly) {
                            writeError(output, 403, "Device is read-only")
                            return
                        }
                        val body = JSONObject(readSmallBody(input, contentLength))
                        val renamed = fsService.renameEntry(body.getString("fromPath"), body.getString("toPath"))
                        writeJson(output, 200, JSONObject().put("path", renamed))
                    }

                    method == "POST" && path == "/api/fs/copy" -> {
                        if (perms.readOnly) {
                            writeError(output, 403, "Device is read-only")
                            return
                        }
                        val body = JSONObject(readSmallBody(input, contentLength))
                        val arr = body.getJSONArray("sources")
                        val sources = (0 until arr.length()).map { arr.getString(it) }
                        val created = fsService.copyOrMove(sources, body.getString("destDir"), body.optBoolean("move", false))
                        writeJson(output, 200, JSONObject().put("created", JSONArray(created)))
                    }

                    method == "POST" && path == "/api/fs/delete" -> {
                        if (perms.readOnly) {
                            writeError(output, 403, "Device is read-only")
                            return
                        }
                        val body = JSONObject(readSmallBody(input, contentLength))
                        val arr = body.getJSONArray("paths")
                        val paths = (0 until arr.length()).map { arr.getString(it) }
                        fsService.deleteEntries(paths)
                        writeJson(output, 200, JSONObject().put("deleted", paths.size))
                    }

                    method == "GET" && path == "/api/system/stats" -> {
                        writeJson(output, 200, collectStats())
                    }

                    method == "GET" && path == "/api/system/clipboard" -> {
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        val clip = cm.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString() ?: ""
                        writeJson(output, 200, JSONObject().put("text", clip))
                    }

                    method == "POST" && path == "/api/system/clipboard" -> {
                        val body = JSONObject(readSmallBody(input, contentLength))
                        val text = body.optString("text", "")
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cm.setPrimaryClip(ClipData.newPlainText("LinkExplorer", text))
                        onClipboardUpdated(text)
                        writeJson(output, 200, JSONObject().put("ok", true))
                    }

                    method == "GET" && path == "/api/screen/frame" -> {
                        val frame = screenFrameProvider()
                        if (frame == null) {
                            writeError(output, 404, "Screen mirror not active on phone — tap Start Screen Mirror in Phone app")
                        } else {
                            writeResponse(output, 200, "image/jpeg", frame)
                        }
                    }

                    method == "GET" && path == "/api/screen/stream" -> {
                        serveMjpegStream(output, screenFrameProvider)
                    }

                    method == "POST" && path == "/api/camera/start" -> {
                        val body = JSONObject(readSmallBody(input, contentLength))
                        val front = body.optBoolean("front", false)
                        val res = onCameraControl("start", front)
                        res.fold(
                            onSuccess = { writeJson(output, 200, JSONObject().put("ok", true).put("front", front)) },
                            onFailure = { writeError(output, 403, it.message ?: "Unable to start camera") }
                        )
                    }

                    method == "POST" && path == "/api/camera/stop" -> {
                        onCameraControl("stop", false)
                        writeJson(output, 200, JSONObject().put("ok", true))
                    }

                    method == "GET" && path == "/api/camera/frame" -> {
                        val frame = cameraFrameProvider()
                        if (frame == null) {
                            writeError(output, 404, "Camera stream not active")
                        } else {
                            writeResponse(output, 200, "image/jpeg", frame)
                        }
                    }

                    method == "GET" && path == "/api/camera/stream" -> {
                        serveMjpegStream(output, cameraFrameProvider)
                    }

                    else -> writeError(output, 404, "Endpoint not found")
                }
            } catch (e: SecurityException) {
                writeError(output, 403, e.message ?: "Access denied")
            } catch (e: Exception) {
                writeError(output, 500, e.message ?: "Server error")
            }
        }
    }

    private fun collectStats(): JSONObject {
        val s = store.getSettings()
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val batteryPct = if (level >= 0 && scale > 0) (level * 100) / scale else null
        val isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL

        return JSONObject().apply {
            put("deviceName", s.deviceName)
            put("platform", "android")
            put("cpuPercent", 0)
            put("memoryUsedBytes", mi.totalMem - mi.availMem)
            put("memoryTotalBytes", mi.totalMem)
            put("uptimeSeconds", SystemClock.elapsedRealtime() / 1000L)
            if (batteryPct != null) put("batteryPercent", batteryPct)
            put("isCharging", isCharging)
        }
    }

    private fun serveMjpegStream(output: OutputStream, provider: () -> ByteArray?) {
        val header = "HTTP/1.1 200 OK\r\n" +
            "Content-Type: multipart/x-mixed-replace; boundary=frame\r\n" +
            "Cache-Control: no-cache, no-store, must-revalidate\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Connection: close\r\n\r\n"
        output.write(header.toByteArray(Charsets.UTF_8))
        output.flush()
        var lastRef: ByteArray? = null
        while (true) {
            try {
                val frame = provider()
                if (frame != null && frame !== lastRef) {
                    lastRef = frame
                    val part = "--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.size}\r\n\r\n"
                    output.write(part.toByteArray(Charsets.UTF_8))
                    output.write(frame)
                    output.write("\r\n".toByteArray(Charsets.UTF_8))
                    output.flush()
                }
                Thread.sleep(75)
            } catch (_: Exception) {
                break
            }
        }
    }

    private fun serveFileWithRange(file: File, rangeHeader: String?, output: OutputStream) {
        val total = file.length()
        val mime = LocalFsService.getMimeType(file.name)
        val encodedName = URLEncoder.encode(file.name, "UTF-8").replace("+", "%20")

        var start = 0L
        var end = total - 1L
        var isRange = false

        if (!rangeHeader.isNullOrBlank() && rangeHeader.startsWith("bytes=")) {
            val spec = rangeHeader.removePrefix("bytes=").split("-", limit = 2)
            start = spec[0].toLongOrNull() ?: 0L
            end = spec.getOrNull(1)?.toLongOrNull()?.coerceAtMost(total - 1) ?: (total - 1L)
            isRange = total > 0 && start <= end
        }

        val length = if (total == 0L) 0L else (end - start + 1L)
        val headerBuilder = StringBuilder()
        if (isRange) {
            headerBuilder.append("HTTP/1.1 206 Partial Content\r\n")
            headerBuilder.append("Content-Range: bytes $start-$end/$total\r\n")
        } else {
            headerBuilder.append("HTTP/1.1 200 OK\r\n")
        }
        headerBuilder.append("Accept-Ranges: bytes\r\n")
        headerBuilder.append("Content-Type: $mime\r\n")
        headerBuilder.append("Content-Length: $length\r\n")
        headerBuilder.append("Content-Disposition: inline; filename*=UTF-8''$encodedName\r\n")
        headerBuilder.append("Access-Control-Allow-Origin: *\r\n")
        headerBuilder.append("Connection: close\r\n\r\n")

        output.write(headerBuilder.toString().toByteArray(Charsets.UTF_8))
        if (length > 0) {
            if (start > 0) {
                RandomAccessFile(file, "r").use { raf ->
                    raf.seek(start)
                    val buf = ByteArray(65536)
                    var rem = length
                    while (rem > 0) {
                        val n = raf.read(buf, 0, minOf(buf.size.toLong(), rem).toInt())
                        if (n < 0) break
                        output.write(buf, 0, n)
                        rem -= n
                    }
                }
            } else {
                FileInputStream(file).use { fis ->
                    val buf = ByteArray(65536)
                    while (true) {
                        val n = fis.read(buf)
                        if (n < 0) break
                        output.write(buf, 0, n)
                    }
                }
            }
        }
        output.flush()
    }

    private fun entriesToJson(entries: List<FileEntry>): JSONArray {
        val arr = JSONArray()
        for (e in entries) {
            arr.put(
                JSONObject().apply {
                    put("name", e.name)
                    put("path", e.path)
                    put("isDir", e.isDir)
                    put("size", e.size)
                    put("mtimeMs", e.mtimeMs)
                    put("ext", e.ext)
                    put("mimeCategory", e.mimeCategory)
                    put("hidden", e.hidden)
                }
            )
        }
        return arr
    }

    private fun readLineCrLf(input: InputStream): String? {
        val baos = ByteArrayOutputStream()
        var b = input.read()
        if (b == -1) return null
        while (b != -1) {
            if (b == '\n'.code) break
            if (b != '\r'.code) baos.write(b)
            b = input.read()
        }
        return baos.toString("UTF-8")
    }

    private fun readSmallBody(input: InputStream, contentLength: Long): String {
        val max = minOf(contentLength, 4L * 1024L * 1024L).toInt()
        if (max <= 0) return "{}"
        val buf = ByteArray(max)
        var readTotal = 0
        while (readTotal < max) {
            val n = input.read(buf, readTotal, max - readTotal)
            if (n <= 0) break
            readTotal += n
        }
        return String(buf, 0, readTotal, Charsets.UTF_8)
    }

    private fun copyExactBytes(input: InputStream, output: OutputStream, length: Long) {
        val buf = ByteArray(65536)
        var rem = length
        while (rem > 0) {
            val n = input.read(buf, 0, minOf(buf.size.toLong(), rem).toInt())
            if (n < 0) break
            output.write(buf, 0, n)
            rem -= n
        }
    }

    private fun parseQuery(qs: String): Map<String, String> {
        if (qs.isBlank()) return emptyMap()
        val map = mutableMapOf<String, String>()
        for (pair in qs.split('&')) {
            val idx = pair.indexOf('=')
            if (idx > 0) {
                val k = URLDecoder.decode(pair.substring(0, idx), "UTF-8")
                val v = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
                map[k] = v
            }
        }
        return map
    }

    private fun writeJson(output: OutputStream, status: Int, obj: JSONObject) {
        writeResponse(output, status, "application/json; charset=utf-8", obj.toString().toByteArray(Charsets.UTF_8))
    }

    private fun writeError(output: OutputStream, status: Int, message: String) {
        writeJson(output, status, JSONObject().put("error", message))
    }

    private fun writeResponse(output: OutputStream, status: Int, contentType: String, body: ByteArray) {
        val reason = when (status) {
            200 -> "OK"
            204 -> "No Content"
            400 -> "Bad Request"
            401 -> "Unauthorized"
            403 -> "Forbidden"
            404 -> "Not Found"
            409 -> "Conflict"
            else -> "Internal Server Error"
        }
        val headers = "HTTP/1.1 $status $reason\r\n" +
            "Content-Type: $contentType\r\n" +
            "Content-Length: ${body.size}\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Connection: close\r\n\r\n"
        output.write(headers.toByteArray(Charsets.UTF_8))
        if (body.isNotEmpty()) output.write(body)
        output.flush()
    }
}
