package com.zebbuild.linkexplorer.network

import android.util.Base64
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class RelayClient {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val client = OkHttpClient.Builder().readTimeout(0, TimeUnit.MILLISECONDS).build()
    private var ws: WebSocket? = null
    private var proxyServer: ServerSocket? = null
    private var acceptJob: Job? = null
    private val pending = ConcurrentHashMap<String, CompletableFuture<JSONObject>>()

    var localProxyPort: Int = 0
        private set

    fun startProxy(relayUrl: String, targetDeviceId: String): Int {
        stop()
        val ss = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
        proxyServer = ss
        localProxyPort = ss.localPort

        val req = Request.Builder().url(relayUrl).build()
        ws = client.newWebSocket(
            req,
            object : WebSocketListener() {
                override fun onMessage(webSocket: WebSocket, text: String) {
                    runCatching {
                        val obj = JSONObject(text)
                        if (obj.optString("type") == "http-res") {
                            pending.remove(obj.optString("reqId"))?.complete(obj)
                        }
                    }
                }
            }
        )

        acceptJob = scope.launch {
            while (isActive && !ss.isClosed) {
                try {
                    val sock = ss.accept()
                    launch { forwardSocketOverRelay(sock, targetDeviceId) }
                } catch (_: Exception) {
                    break
                }
            }
        }
        return localProxyPort
    }

    fun stop() {
        acceptJob?.cancel()
        acceptJob = null
        ws?.close(1000, "closed")
        ws = null
        runCatching { proxyServer?.close() }
        proxyServer = null
        localProxyPort = 0
        pending.clear()
    }

    private fun forwardSocketOverRelay(socket: Socket, targetDeviceId: String) {
        socket.use { sock ->
            val input = BufferedInputStream(sock.getInputStream())
            val output = BufferedOutputStream(sock.getOutputStream())
            val reqLine = readLine(input) ?: return
            val parts = reqLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0]
            val path = parts[1]

            val headers = JSONObject()
            var contentLength = 0
            while (true) {
                val line = readLine(input) ?: break
                if (line.isEmpty()) break
                val idx = line.indexOf(':')
                if (idx > 0) {
                    val k = line.substring(0, idx).trim()
                    val v = line.substring(idx + 1).trim()
                    if (!k.equals("host", ignoreCase = true)) headers.put(k, v)
                    if (k.equals("content-length", ignoreCase = true)) contentLength = v.toIntOrNull() ?: 0
                }
            }

            val bodyBytes = if (contentLength > 0) {
                val b = ByteArray(contentLength)
                var off = 0
                while (off < contentLength) {
                    val n = input.read(b, off, contentLength - off)
                    if (n <= 0) break
                    off += n
                }
                b
            } else ByteArray(0)

            val reqId = "${System.currentTimeMillis()}-${System.nanoTime()}"
            val future = CompletableFuture<JSONObject>()
            pending[reqId] = future

            val frame = JSONObject().apply {
                put("type", "http-req")
                put("reqId", reqId)
                put("targetDeviceId", targetDeviceId)
                put("method", method)
                put("path", path)
                put("headers", headers)
                if (bodyBytes.isNotEmpty()) {
                    put("bodyBase64", Base64.encodeToString(bodyBytes, Base64.NO_WRAP))
                }
            }
            ws?.send(frame.toString())

            val resp = try {
                future.get(25, TimeUnit.SECONDS)
            } catch (_: Exception) {
                pending.remove(reqId)
                output.write("HTTP/1.1 504 Gateway Timeout\r\nContent-Length: 0\r\n\r\n".toByteArray())
                output.flush()
                return
            }

            val status = resp.optInt("status", 502)
            val respBytes = Base64.decode(resp.optString("bodyBase64", ""), Base64.DEFAULT)
            val respHeaders = resp.optJSONObject("headers") ?: JSONObject()
            val sb = StringBuilder("HTTP/1.1 $status OK\r\n")
            val keys = respHeaders.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                if (!k.equals("content-length", true) && !k.equals("connection", true)) {
                    sb.append("$k: ${respHeaders.optString(k)}\r\n")
                }
            }
            sb.append("Content-Length: ${respBytes.size}\r\nConnection: close\r\n\r\n")
            output.write(sb.toString().toByteArray())
            output.write(respBytes)
            output.flush()
        }
    }

    private fun readLine(input: BufferedInputStream): String? {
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
}
