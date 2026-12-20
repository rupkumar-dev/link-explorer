package com.zebbuild.linkexplorer.transports

import android.content.Context
import android.net.wifi.WifiManager
import com.zebbuild.linkexplorer.data.ConfigStore
import com.zebbuild.linkexplorer.model.DiscoveredDevice
import com.zebbuild.linkexplorer.model.TransportType
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.util.concurrent.ConcurrentHashMap

class LanDiscoveryManager(
    private val context: Context,
    private val store: ConfigStore,
    private val onDevicesChanged: (List<DiscoveredDevice>) -> Unit
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var socket: DatagramSocket? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var listenJob: Job? = null
    private var beaconJob: Job? = null
    private val discovered = ConcurrentHashMap<String, DiscoveredDevice>()

    fun start() {
        if (listenJob != null) return
        val settings = store.getSettings()
        try {
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            multicastLock = wifi.createMulticastLock("linkexplorer-lan").apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {
        }

        try {
            socket = DatagramSocket(settings.discoveryPort).apply {
                reuseAddress = true
                broadcast = true
            }
        } catch (_: Exception) {
            socket = DatagramSocket().apply { broadcast = true }
        }

        listenJob = scope.launch {
            val buf = ByteArray(4096)
            val sock = socket ?: return@launch
            while (isActive && !sock.isClosed) {
                try {
                    val packet = DatagramPacket(buf, buf.size)
                    sock.receive(packet)
                    val json = JSONObject(String(packet.data, 0, packet.length, Charsets.UTF_8))
                    if (json.optString("protocol") != "linkexplorer-v1") continue
                    val devId = json.optString("deviceId")
                    if (devId.isBlank() || devId == store.getSettings().deviceId) continue
                    val host = packet.address.hostAddress ?: continue
                    val capsArr = json.optJSONArray("capabilities") ?: JSONArray()
                    val caps = (0 until capsArr.length()).map { capsArr.getString(it) }
                    val item = DiscoveredDevice(
                        deviceId = devId,
                        deviceName = json.optString("deviceName", host),
                        platform = json.optString("platform", "windows"),
                        host = host,
                        port = json.optInt("port", 47471),
                        transport = TransportType.LAN,
                        capabilities = caps,
                        paired = store.findById(devId) != null,
                        lastSeenAt = System.currentTimeMillis()
                    )
                    discovered["lan:$devId"] = item
                    onDevicesChanged(getDiscovered())
                } catch (_: Exception) {
                    if (sock.isClosed) break
                }
            }
        }

        beaconJob = scope.launch {
            while (isActive) {
                val s = store.getSettings()
                if (s.autoLanDiscovery) {
                    sendBeacon(s.deviceId, s.deviceName, s.port, s.discoveryPort)
                }
                val cutoff = System.currentTimeMillis() - 20_000L
                val removed = discovered.entries.removeIf { it.value.lastSeenAt < cutoff }
                if (removed) onDevicesChanged(getDiscovered())
                delay(3500L)
            }
        }
    }

    fun stop() {
        listenJob?.cancel()
        beaconJob?.cancel()
        listenJob = null
        beaconJob = null
        try {
            socket?.close()
        } catch (_: Exception) {
        }
        socket = null
        try {
            if (multicastLock?.isHeld == true) multicastLock?.release()
        } catch (_: Exception) {
        }
        multicastLock = null
    }

    fun getDiscovered(): List<DiscoveredDevice> = discovered.values.toList()

    fun getLocalIpAddress(): String {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces()
            for (intf in interfaces) {
                if (!intf.isUp || intf.isLoopback) continue
                for (addr in intf.inetAddresses) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        return addr.hostAddress ?: continue
                    }
                }
            }
            "127.0.0.1"
        } catch (_: Exception) {
            "127.0.0.1"
        }
    }

    private fun sendBeacon(deviceId: String, deviceName: String, port: Int, discoveryPort: Int) {
        val sock = socket ?: return
        val payload = JSONObject().apply {
            put("protocol", "linkexplorer-v1")
            put("deviceId", deviceId)
            put("deviceName", deviceName)
            put("platform", "android")
            put("port", port)
            put("wsPort", port)
            put("capabilities", JSONArray(listOf("lan", "usb", "ble", "wifi_direct", "bt_classic", "clipboard")))
            put("timestamp", System.currentTimeMillis())
        }.toString().toByteArray(Charsets.UTF_8)

        val targets = mutableSetOf(InetAddress.getByName("255.255.255.255"))
        try {
            for (intf in NetworkInterface.getNetworkInterfaces()) {
                if (!intf.isUp || intf.isLoopback) continue
                for (ia in intf.interfaceAddresses) {
                    ia.broadcast?.let { targets.add(it) }
                }
            }
        } catch (_: Exception) {
        }

        for (target in targets) {
            try {
                sock.send(DatagramPacket(payload, payload.size, target, discoveryPort))
            } catch (_: Exception) {
            }
        }
    }
}
