package com.zebbuild.linkexplorer.network

import com.zebbuild.linkexplorer.model.ConnectedEndpoint
import com.zebbuild.linkexplorer.model.FileEntry
import com.zebbuild.linkexplorer.model.StorageRoot
import com.zebbuild.linkexplorer.model.SystemStats
import com.zebbuild.linkexplorer.model.TransferItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class RemotePcClient(
    private val onTransfersUpdated: (List<TransferItem>) -> Unit = {},
    private val onClipboardFromPc: (String) -> Unit = {}
) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build()

    @Volatile
    var endpoint: ConnectedEndpoint? = null
        private set

    private var ws: WebSocket? = null
    private val transfers = ConcurrentHashMap<String, TransferItem>()
    private val cancelledOrPaused = ConcurrentHashMap.newKeySet<String>()

    fun connect(ep: ConnectedEndpoint) {
        endpoint = ep
        ws?.close(1000, "reconnect")
        val wsUrl = ep.baseUrl.replaceFirst("http://", "ws://").replaceFirst("https://", "wss://") +
            "/ws?token=${URLEncoder.encode(ep.token, "UTF-8")}"
        val req = Request.Builder().url(wsUrl).build()
        ws = http.newWebSocket(
            req,
            object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    try {
                        val obj = JSONObject(text)
                        if (obj.optString("event") == "clipboard:update") {
                            val clip = obj.optJSONObject("payload")?.optString("text") ?: ""
                            if (clip.isNotEmpty()) onClipboardFromPc(clip)
                        }
                    } catch (_: Exception) {
                    }
                }
            }
        )
    }

    fun disconnect() {
        ws?.close(1000, "disconnect")
        ws = null
        endpoint = null
    }

    fun getTransfers(): List<TransferItem> = transfers.values.sortedByDescending { it.id }

    fun pauseOrCancel(id: String, cancel: Boolean) {
        cancelledOrPaused.add(id)
        transfers[id]?.let {
            transfers[id] = it.copy(status = if (cancel) "cancelled" else "paused")
            onTransfersUpdated(getTransfers())
        }
    }

    suspend fun ping(baseUrl: String): JSONObject = withContext(Dispatchers.IO) {
        val req = Request.Builder().url("$baseUrl/api/ping").get().build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string() ?: "{}"
            if (!res.isSuccessful) error("Ping failed (${res.code})")
            JSONObject(body)
        }
    }

    suspend fun pairUsbAuto(baseUrl: String, myId: String, myName: String): JSONObject =
        withContext(Dispatchers.IO) {
            val json = JSONObject().apply {
                put("deviceId", myId)
                put("deviceName", myName)
                put("platform", "android")
            }
            val req = Request.Builder()
                .url("$baseUrl/api/pair/usb-auto")
                .post(json.toString().toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().use { res ->
                val obj = JSONObject(res.body?.string() ?: "{}")
                if (!res.isSuccessful) error(obj.optString("error", "USB auto-pair failed"))
                obj
            }
        }

    suspend fun pairWithPin(baseUrl: String, myId: String, myName: String, pin: String): JSONObject =
        withContext(Dispatchers.IO) {
            val json = JSONObject().apply {
                put("deviceId", myId)
                put("deviceName", myName)
                put("platform", "android")
                put("pin", pin)
            }
            val req = Request.Builder()
                .url("$baseUrl/api/pair/request")
                .post(json.toString().toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().use { res ->
                val obj = JSONObject(res.body?.string() ?: "{}")
                if (!res.isSuccessful) error(obj.optString("error", "Pairing failed"))
                obj
            }
        }

    suspend fun getRoots(): List<StorageRoot> = withContext(Dispatchers.IO) {
        val obj = apiGet("/api/roots")
        val arr = obj.getJSONArray("roots")
        (0 until arr.length()).map { i ->
            val r = arr.getJSONObject(i)
            StorageRoot(
                id = r.getString("id"),
                label = r.getString("label"),
                path = r.getString("path"),
                kind = r.optString("kind", "drive"),
                totalBytes = r.optLong("totalBytes", 0L),
                freeBytes = r.optLong("freeBytes", 0L)
            )
        }
    }

    suspend fun listDirectory(
        dirPath: String,
        sort: String = "name",
        order: String = "asc"
    ): Triple<String, String?, List<FileEntry>> = withContext(Dispatchers.IO) {
        val encPath = URLEncoder.encode(dirPath, "UTF-8")
        val obj = apiGet("/api/fs/list?path=$encPath&sort=$sort&order=$order")
        val path = obj.getString("path")
        val parent = if (obj.isNull("parentPath")) null else obj.optString("parentPath", "")
        Triple(path, parent?.ifBlank { null }, parseEntries(obj.getJSONArray("entries")))
    }

    suspend fun searchDirectory(root: String, query: String): List<FileEntry> = withContext(Dispatchers.IO) {
        val encRoot = URLEncoder.encode(root, "UTF-8")
        val encQ = URLEncoder.encode(query, "UTF-8")
        val obj = apiGet("/api/fs/search?root=$encRoot&query=$encQ&limit=120")
        parseEntries(obj.getJSONArray("entries"))
    }

    suspend fun analyzeStorage(root: String): JSONObject = withContext(Dispatchers.IO) {
        val encRoot = URLEncoder.encode(root, "UTF-8")
        apiGet("/api/fs/analyze?root=$encRoot")
    }

    suspend fun mkdir(dirPath: String) = withContext(Dispatchers.IO) {
        apiPost("/api/fs/mkdir", JSONObject().put("path", dirPath))
    }

    suspend fun rename(fromPath: String, toPath: String) = withContext(Dispatchers.IO) {
        apiPost("/api/fs/rename", JSONObject().put("fromPath", fromPath).put("toPath", toPath))
    }

    suspend fun deletePaths(paths: List<String>) = withContext(Dispatchers.IO) {
        apiPost("/api/fs/delete", JSONObject().put("paths", JSONArray(paths)))
    }

    suspend fun getStats(): SystemStats = withContext(Dispatchers.IO) {
        val o = apiGet("/api/system/stats")
        SystemStats(
            deviceName = o.optString("deviceName", "Windows PC"),
            platform = o.optString("platform", "windows"),
            cpuPercent = o.optInt("cpuPercent", 0),
            memoryUsedBytes = o.optLong("memoryUsedBytes", 0L),
            memoryTotalBytes = o.optLong("memoryTotalBytes", 0L),
            uptimeSeconds = o.optLong("uptimeSeconds", 0L)
        )
    }

    suspend fun pushClipboard(text: String) = withContext(Dispatchers.IO) {
        apiPost("/api/system/clipboard", JSONObject().put("text", text))
    }

    suspend fun pushNotification(
        appName: String,
        title: String,
        text: String,
        otpCode: String?,
        timestamp: Long
    ) = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("appName", appName)
            put("title", title)
            put("text", text)
            if (otpCode != null) put("otpCode", otpCode)
            put("timestamp", timestamp)
        }
        apiPost("/api/system/notification", body)
    }

    suspend fun sendPowerAction(action: String) = withContext(Dispatchers.IO) {
        apiPost("/api/system/power", JSONObject().put("action", action))
    }

    fun getPreviewUrl(remotePath: String): String {
        val ep = endpoint ?: error("Not connected to PC")
        val encPath = URLEncoder.encode(remotePath, "UTF-8")
        val encTok = URLEncoder.encode(ep.token, "UTF-8")
        return "${ep.baseUrl}/api/fs/download?path=$encPath&token=$encTok"
    }

    fun getThumbnailUrl(remotePath: String, size: Int = 240): String {
        val ep = endpoint ?: error("Not connected to PC")
        val encPath = URLEncoder.encode(remotePath, "UTF-8")
        val encTok = URLEncoder.encode(ep.token, "UTF-8")
        return "${ep.baseUrl}/api/fs/thumbnail?path=$encPath&size=$size&token=$encTok"
    }

    suspend fun downloadFile(remotePath: String, localDestDir: File, fileName: String, totalBytes: Long): TransferItem =
        withContext(Dispatchers.IO) {
            val ep = endpoint ?: error("Not connected to PC")
            localDestDir.mkdirs()
            val destFile = File(localDestDir, File(fileName).name)
            val id = "${System.currentTimeMillis()}-${fileName.hashCode()}"
            val offset = if (destFile.exists() && destFile.length() in 1 until totalBytes) destFile.length() else 0L

            var item = TransferItem(
                id = id,
                direction = "download",
                fileName = fileName,
                sourcePath = remotePath,
                destPath = destFile.absolutePath,
                totalBytes = totalBytes,
                transferredBytes = offset,
                status = "running",
                transport = ep.transport
            )
            transfers[id] = item
            onTransfersUpdated(getTransfers())

            try {
                val encPath = URLEncoder.encode(remotePath, "UTF-8")
                val builder = Request.Builder()
                    .url("${ep.baseUrl}/api/fs/download?path=$encPath")
                    .header("Authorization", "Bearer ${ep.token}")
                if (offset > 0) builder.header("Range", "bytes=$offset-")

                http.newCall(builder.build()).execute().use { res ->
                    if (!res.isSuccessful) error("Download failed (${res.code})")
                    val bodyStream = res.body?.byteStream() ?: error("Empty response")
                    val append = offset > 0 && res.code == 206
                    FileOutputStream(destFile, append).use { fos ->
                        val buf = ByteArray(65536)
                        var lastTime = System.currentTimeMillis()
                        var lastBytes = item.transferredBytes
                        while (true) {
                            if (cancelledOrPaused.contains(id)) break
                            val n = bodyStream.read(buf)
                            if (n < 0) break
                            fos.write(buf, 0, n)
                            val now = System.currentTimeMillis()
                            val newTotal = item.transferredBytes + n
                            val speed = if (now - lastTime >= 350) {
                                val bps = ((newTotal - lastBytes) * 1000L) / (now - lastTime).coerceAtLeast(1L)
                                lastTime = now
                                lastBytes = newTotal
                                bps
                            } else item.speedBps
                            item = item.copy(transferredBytes = newTotal, speedBps = speed)
                            transfers[id] = item
                            if (speed != 0L) onTransfersUpdated(getTransfers())
                        }
                    }
                }
                if (!cancelledOrPaused.contains(id)) {
                    item = item.copy(status = "completed", transferredBytes = maxOf(item.transferredBytes, totalBytes))
                    transfers[id] = item
                }
            } catch (e: Exception) {
                if (!cancelledOrPaused.contains(id)) {
                    item = item.copy(status = "failed", error = e.message)
                    transfers[id] = item
                }
            } finally {
                cancelledOrPaused.remove(id)
                onTransfersUpdated(getTransfers())
            }
            item
        }

    suspend fun uploadFile(localFile: File, remoteDestDir: String): TransferItem =
        withContext(Dispatchers.IO) {
            val ep = endpoint ?: error("Not connected to PC")
            val id = "${System.currentTimeMillis()}-${localFile.name.hashCode()}"
            val total = localFile.length()
            var item = TransferItem(
                id = id,
                direction = "upload",
                fileName = localFile.name,
                sourcePath = localFile.absolutePath,
                destPath = "$remoteDestDir\\${localFile.name}",
                totalBytes = total,
                transferredBytes = 0L,
                status = "running",
                transport = ep.transport
            )
            transfers[id] = item
            onTransfersUpdated(getTransfers())

            try {
                val encDir = URLEncoder.encode(remoteDestDir, "UTF-8")
                val encName = URLEncoder.encode(localFile.name, "UTF-8")
                val body = object : RequestBody() {
                    override fun contentType() = "application/octet-stream".toMediaType()
                    override fun contentLength() = total
                    override fun writeTo(sink: BufferedSink) {
                        FileInputStream(localFile).use { fis ->
                            val buf = ByteArray(65536)
                            var lastTime = System.currentTimeMillis()
                            var lastBytes = 0L
                            while (true) {
                                if (cancelledOrPaused.contains(id)) error("Transfer stopped")
                                val n = fis.read(buf)
                                if (n < 0) break
                                sink.write(buf, 0, n)
                                val now = System.currentTimeMillis()
                                val newTotal = item.transferredBytes + n
                                val speed = if (now - lastTime >= 350) {
                                    val bps = ((newTotal - lastBytes) * 1000L) / (now - lastTime).coerceAtLeast(1L)
                                    lastTime = now
                                    lastBytes = newTotal
                                    bps
                                } else item.speedBps
                                item = item.copy(transferredBytes = newTotal, speedBps = speed)
                                transfers[id] = item
                                if (speed != 0L) onTransfersUpdated(getTransfers())
                            }
                        }
                    }
                }
                val req = Request.Builder()
                    .url("${ep.baseUrl}/api/fs/upload?destDir=$encDir&name=$encName&offset=0")
                    .header("Authorization", "Bearer ${ep.token}")
                    .post(body)
                    .build()

                http.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) error("Upload failed (${res.code})")
                }
                item = item.copy(status = "completed", transferredBytes = total)
                transfers[id] = item
            } catch (e: Exception) {
                if (!cancelledOrPaused.contains(id)) {
                    item = item.copy(status = "failed", error = e.message)
                    transfers[id] = item
                }
            } finally {
                cancelledOrPaused.remove(id)
                onTransfersUpdated(getTransfers())
            }
            item
        }

    private fun apiGet(path: String): JSONObject {
        val ep = endpoint ?: error("Not connected to PC")
        val req = Request.Builder()
            .url("${ep.baseUrl}$path")
            .header("Authorization", "Bearer ${ep.token}")
            .get()
            .build()
        http.newCall(req).execute().use { res ->
            val obj = JSONObject(res.body?.string() ?: "{}")
            if (!res.isSuccessful) error(obj.optString("error", "Request failed (${res.code})"))
            return obj
        }
    }

    private fun apiPost(path: String, json: JSONObject): JSONObject {
        val ep = endpoint ?: error("Not connected to PC")
        val req = Request.Builder()
            .url("${ep.baseUrl}$path")
            .header("Authorization", "Bearer ${ep.token}")
            .post(json.toString().toRequestBody("application/json".toMediaType()))
            .build()
        http.newCall(req).execute().use { res ->
            val obj = JSONObject(res.body?.string() ?: "{}")
            if (!res.isSuccessful) error(obj.optString("error", "Request failed (${res.code})"))
            return obj
        }
    }

    private fun parseEntries(arr: JSONArray): List<FileEntry> =
        (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            FileEntry(
                name = o.getString("name"),
                path = o.getString("path"),
                isDir = o.getBoolean("isDir"),
                size = o.optLong("size", 0L),
                mtimeMs = o.optLong("mtimeMs", 0L),
                ext = o.optString("ext", ""),
                mimeCategory = o.optString("mimeCategory", "other"),
                hidden = o.optBoolean("hidden", false)
            )
        }
}
