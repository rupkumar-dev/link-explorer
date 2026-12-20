package com.zebbuild.linkexplorer.transports

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothDevice
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.p2p.WifiP2pDevice
import android.os.Binder
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.zebbuild.linkexplorer.MainActivity
import com.zebbuild.linkexplorer.data.ConfigStore
import com.zebbuild.linkexplorer.data.LocalFsService
import com.zebbuild.linkexplorer.model.AppSettings
import com.zebbuild.linkexplorer.model.ConnectedEndpoint
import com.zebbuild.linkexplorer.model.DiscoveredDevice
import com.zebbuild.linkexplorer.model.HardwareState
import com.zebbuild.linkexplorer.model.PairedDevice
import com.zebbuild.linkexplorer.model.TransferItem
import com.zebbuild.linkexplorer.model.TransportCapability
import com.zebbuild.linkexplorer.model.TransportType
import com.zebbuild.linkexplorer.network.LinkHttpServer
import com.zebbuild.linkexplorer.network.RelayClient
import com.zebbuild.linkexplorer.network.RemotePcClient
import com.zebbuild.linkexplorer.network.WakeOnLan
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File

data class ServiceUiState(
    val settings: AppSettings,
    val localIp: String = "127.0.0.1",
    val activePin: String? = null,
    val discoveredDevices: List<DiscoveredDevice> = emptyList(),
    val pairedDevices: List<PairedDevice> = emptyList(),
    val connectedPc: ConnectedEndpoint? = null,
    val transfers: List<TransferItem> = emptyList(),
    val capabilities: List<TransportCapability> = emptyList(),
    val wifiDirectPeers: List<WifiP2pDevice> = emptyList(),
    val bondedBtDevices: List<BluetoothDevice> = emptyList(),
    val bleLastSeen: String? = null,
    val statusNote: String = "Ready",
    val screenMirrorActive: Boolean = false,
    val cameraStreamActive: Boolean = false,
    val cameraUseFront: Boolean = false
)

class LinkExplorerService : Service() {
    inner class LocalBinder : Binder() {
        fun getService(): LinkExplorerService = this@LinkExplorerService
    }

    private val binder = LocalBinder()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    lateinit var store: ConfigStore
        private set
    lateinit var fsService: LocalFsService
        private set
    lateinit var server: LinkHttpServer
        private set
    lateinit var remoteClient: RemotePcClient
        private set
    lateinit var lanDiscovery: LanDiscoveryManager
        private set
    lateinit var bleProximity: BleProximityManager
        private set
    lateinit var btClassic: BluetoothClassicManager
        private set
    lateinit var wifiDirect: WifiDirectManager
        private set
    lateinit var screenMirror: ScreenMirrorManager
        private set
    lateinit var cameraStream: CameraStreamManager
        private set
    lateinit var instantSync: InstantSyncWatcher
        private set
    private val relayClient = RelayClient()

    private var usbProbeJob: Job? = null
    private lateinit var _state: MutableStateFlow<ServiceUiState>
    val state: StateFlow<ServiceUiState> get() = _state.asStateFlow()

    override fun onCreate() {
        super.onCreate()
        store = ConfigStore(this)
        fsService = LocalFsService(this)
        val initialSettings = store.getSettings()
        _state = MutableStateFlow(
            ServiceUiState(
                settings = initialSettings,
                pairedDevices = store.getPairedDevices()
            )
        )

        remoteClient = RemotePcClient(
            onTransfersUpdated = { list -> updateState { copy(transfers = list) } },
            onClipboardFromPc = { clip ->
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("LinkExplorer", clip))
                updateState { copy(statusNote = "Clipboard synced from PC") }
            }
        )

        server = LinkHttpServer(
            context = this,
            store = store,
            fsService = fsService,
            screenFrameProvider = { screenMirror.latestJpeg },
            cameraFrameProvider = { cameraStream.latestJpeg },
            onCameraControl = { action, front ->
                when (action) {
                    "start" -> startCameraStream(front)
                    "stop" -> {
                        stopCameraStream()
                        Result.success(Unit)
                    }
                    else -> Result.success(Unit)
                }
            },
            onPaired = { refreshSnapshot() },
            onClipboardUpdated = { updateState { copy(statusNote = "Clipboard updated from PC") } }
        )

        lanDiscovery = LanDiscoveryManager(this, store) { list ->
            mergeDiscoveredLan(list)
        }

        bleProximity = BleProximityManager(this) { name, rssi ->
            updateState { copy(bleLastSeen = "$name (${rssi} dBm)") }
            lanDiscovery.start()
        }

        val incomingBtDir = File(getExternalFilesDir(null) ?: filesDir, "BluetoothIncoming")
        btClassic = BluetoothClassicManager(this, incomingBtDir) { file ->
            updateState { copy(statusNote = "Received via Bluetooth: ${file.name}") }
        }

        wifiDirect = WifiDirectManager(
            context = this,
            onGroupOwnerIp = { ip ->
                if (!ip.isNullOrBlank()) {
                    val dev = DiscoveredDevice(
                        deviceId = "wifi-direct-$ip",
                        deviceName = "Wi-Fi Direct Peer ($ip)",
                        platform = "windows",
                        host = ip,
                        port = 47471,
                        transport = TransportType.WIFI_DIRECT,
                        paired = false
                    )
                    updateState {
                        val next = (discoveredDevices.filterNot { it.transport == TransportType.WIFI_DIRECT } + dev)
                        copy(discoveredDevices = next, statusNote = "Wi-Fi Direct ready at $ip")
                    }
                }
            },
            onPeersUpdated = { peers -> updateState { copy(wifiDirectPeers = peers) } }
        )

        screenMirror = ScreenMirrorManager(this)
        cameraStream = CameraStreamManager(this)
        instantSync = InstantSyncWatcher(remoteClient) { fileName ->
            updateState { copy(statusNote = "Instant synced: $fileName") }
        }
        instantSync.updateRules(store.getSyncRules())

        startForegroundNotification()
        server.start(initialSettings.port)
        lanDiscovery.start()
        bleProximity.setRangeMode(initialSettings.bleProximityRange)
        if (initialSettings.autoBleProximity) bleProximity.start(initialSettings.deviceName)
        btClassic.startServer()
        wifiDirect.register()
        startUsbLoopbackMonitor()
        refreshSnapshot()
        activeInstance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onDestroy() {
        activeInstance = null
        usbProbeJob?.cancel()
        lanDiscovery.stop()
        bleProximity.stop()
        btClassic.stopServer()
        wifiDirect.unregister()
        screenMirror.stop()
        cameraStream.stop()
        instantSync.stopAll()
        relayClient.stop()
        server.stop()
        remoteClient.disconnect()
        super.onDestroy()
    }

    fun generatePairingPin(): String {
        val pin = server.generatePairingPin()
        updateState { copy(activePin = pin) }
        return pin
    }

    fun updateSettings(transform: (AppSettings) -> AppSettings) {
        val next = store.updateSettings(transform)
        bleProximity.setRangeMode(next.bleProximityRange)
        if (next.autoBleProximity) bleProximity.start(next.deviceName) else bleProximity.stop()
        refreshSnapshot()
    }

    fun refreshSnapshot() {
        val s = store.getSettings()
        val ip = lanDiscovery.getLocalIpAddress()
        val caps = buildCapabilities(s, ip)
        updateState {
            copy(
                settings = s,
                localIp = ip,
                pairedDevices = store.getPairedDevices(),
                connectedPc = remoteClient.endpoint,
                bondedBtDevices = btClassic.getBondedDevices(),
                capabilities = caps,
                screenMirrorActive = screenMirror.isRunning,
                cameraStreamActive = cameraStream.isRunning,
                cameraUseFront = cameraStream.useFrontCamera
            )
        }
    }

    private fun buildCapabilities(s: AppSettings, ip: String): List<TransportCapability> {
        val disc = _state.value.discoveredDevices
        val ep = remoteClient.endpoint
        return listOf(
            TransportCapability(
                type = TransportType.USB,
                label = "USB Cable (ADB Tunnel)",
                hardware = HardwareState.AVAILABLE,
                active = ep?.transport == TransportType.USB,
                detail = if (ep?.transport == TransportType.USB) {
                    "Connected via USB loopback (127.0.0.1)"
                } else {
                    "Plug USB cable into PC (USB Debugging ON) for offline auto-connect"
                }
            ),
            TransportCapability(
                type = TransportType.PROXIMITY,
                label = "BLE Proximity Auto-Trigger",
                hardware = bleProximity.getHardwareState(),
                active = s.autoBleProximity && bleProximity.getHardwareState() == HardwareState.AVAILABLE,
                detail = "Range: ${s.bleProximityRange.uppercase()} • ${_state.value.bleLastSeen ?: "Listening nearby"}"
            ),
            TransportCapability(
                type = TransportType.LAN,
                label = "Local Network (Wi-Fi / Router)",
                hardware = HardwareState.AVAILABLE,
                active = ep?.transport == TransportType.LAN || disc.any { it.transport == TransportType.LAN },
                detail = "Phone IP: $ip:${s.port}"
            ),
            TransportCapability(
                type = TransportType.WIFI_DIRECT,
                label = "Wi-Fi Direct (No Router)",
                hardware = if (wifiDirect.isSupported()) HardwareState.AVAILABLE else HardwareState.NO_HARDWARE,
                active = ep?.transport == TransportType.WIFI_DIRECT,
                detail = "Direct P2P Wi-Fi without router"
            ),
            TransportCapability(
                type = TransportType.BT_CLASSIC,
                label = "Bluetooth Classic Fallback",
                hardware = btClassic.getHardwareState(),
                active = false,
                detail = "Bonded devices: ${btClassic.getBondedDevices().size} (offline RFCOMM send)"
            ),
            TransportCapability(
                type = TransportType.REMOTE,
                label = "Remote Relay (Off-Network)",
                hardware = if (s.remoteRelayEnabled && s.remoteRelayUrl.isNotBlank()) HardwareState.AVAILABLE else HardwareState.DISABLED,
                active = ep?.transport == TransportType.REMOTE,
                detail = if (s.remoteRelayUrl.isNotBlank()) s.remoteRelayUrl else "Optional custom relay URL"
            )
        )
    }

    private fun startUsbLoopbackMonitor() {
        usbProbeJob = scope.launch {
            val usbReversePort = 47473
            while (isActive) {
                try {
                    val settings = store.getSettings()
                    val baseUrl = "http://127.0.0.1:$usbReversePort"
                    val ping = remoteClient.ping(baseUrl)
                    if (ping.optString("platform") == "windows") {
                        val pcId = ping.optString("deviceId")
                        val pcName = ping.optString("deviceName", "Windows PC (USB)")
                        var paired = store.findById(pcId)
                        if (paired == null && settings.usbAutoTrust) {
                            val res = runCatching {
                                remoteClient.pairUsbAuto(baseUrl, settings.deviceId, settings.deviceName)
                            }.getOrNull()
                            if (res != null) {
                                paired = store.upsertPairedDevice(
                                    PairedDevice(
                                        deviceId = res.optString("serverDeviceId", pcId),
                                        deviceName = res.optString("serverDeviceName", pcName),
                                        platform = "windows",
                                        token = res.getString("token"),
                                        pairedAt = System.currentTimeMillis(),
                                        lastSeenAt = System.currentTimeMillis(),
                                        lastHost = "127.0.0.1",
                                        lastPort = usbReversePort
                                    )
                                )
                            }
                        }
                        val usbDev = DiscoveredDevice(
                            deviceId = pcId,
                            deviceName = "$pcName (USB)",
                            platform = "windows",
                            host = "127.0.0.1",
                            port = usbReversePort,
                            transport = TransportType.USB,
                            paired = paired != null
                        )
                        mergeTransportDevice(usbDev)
                        if (settings.autoMode && paired != null) {
                            autoConnectIfPaired(usbDev)
                        }
                    }
                } catch (_: Exception) {
                    val current = _state.value.discoveredDevices
                    if (current.any { it.transport == TransportType.USB }) {
                        updateState {
                            copy(discoveredDevices = current.filterNot { it.transport == TransportType.USB })
                        }
                    }
                }
                delay(3500L)
            }
        }
    }

    private fun mergeDiscoveredLan(lanList: List<DiscoveredDevice>) {
        val nonLan = _state.value.discoveredDevices.filterNot { it.transport == TransportType.LAN }
        val combined = (nonLan + lanList).sortedBy { it.transport.priority }
        updateState { copy(discoveredDevices = combined) }
        if (store.getSettings().autoMode) {
            combined.firstOrNull { it.paired }?.let { dev ->
                scope.launch { autoConnectIfPaired(dev) }
            }
        }
    }

    private fun mergeTransportDevice(dev: DiscoveredDevice) {
        val filtered = _state.value.discoveredDevices.filterNot {
            it.transport == dev.transport && it.deviceId == dev.deviceId
        }
        updateState {
            copy(discoveredDevices = (filtered + dev).sortedBy { it.transport.priority })
        }
    }

    private suspend fun autoConnectIfPaired(dev: DiscoveredDevice) {
        val paired = store.findById(dev.deviceId) ?: return
        val current = remoteClient.endpoint
        if (current != null && current.deviceId == dev.deviceId &&
            dev.transport.priority >= current.transport.priority
        ) {
            return
        }
        val settings = store.getSettings()
        if (settings.manualTransport != null && dev.transport != settings.manualTransport) return
        remoteClient.connect(
            ConnectedEndpoint(
                deviceId = paired.deviceId,
                deviceName = paired.deviceName,
                baseUrl = "http://${dev.host}:${dev.port}",
                token = paired.token,
                transport = dev.transport
            )
        )
        refreshSnapshot()
    }

    suspend fun connectToDevice(
        host: String,
        port: Int,
        pin: String?,
        transport: TransportType
    ): Result<ConnectedEndpoint> = runCatching {
        val baseUrl = "http://${host.trim()}:$port"
        val ping = remoteClient.ping(baseUrl)
        val pcId = ping.optString("deviceId").ifBlank { "$host:$port" }
        val pcName = ping.optString("deviceName", host)
        val macAddress = ping.optString("macAddress", "")
        var paired = store.findById(pcId)

        if (paired == null || !pin.isNullOrBlank()) {
            val usePin = pin?.trim().orEmpty()
            require(usePin.isNotBlank()) { "PIN_REQUIRED" }
            val settings = store.getSettings()
            val res = remoteClient.pairWithPin(baseUrl, settings.deviceId, settings.deviceName, usePin)
            val token = res.getString("token")
            paired = store.upsertPairedDevice(
                PairedDevice(
                    deviceId = res.optString("serverDeviceId", pcId),
                    deviceName = res.optString("serverDeviceName", pcName),
                    platform = "windows",
                    token = token,
                    pairedAt = System.currentTimeMillis(),
                    lastSeenAt = System.currentTimeMillis(),
                    lastHost = host,
                    lastPort = port,
                    macAddress = macAddress
                )
            )
        } else if (macAddress.isNotBlank() && paired.macAddress != macAddress) {
            paired = store.upsertPairedDevice(paired.copy(macAddress = macAddress, lastHost = host, lastPort = port))
        }

        val ep = ConnectedEndpoint(
            deviceId = paired.deviceId,
            deviceName = paired.deviceName,
            baseUrl = baseUrl,
            token = paired.token,
            transport = transport
        )
        remoteClient.connect(ep)
        refreshSnapshot()
        ep
    }

    suspend fun connectViaRelay(paired: PairedDevice, relayUrl: String): Result<ConnectedEndpoint> = runCatching {
        require(relayUrl.isNotBlank()) { "Enter Relay WebSocket URL (e.g. wss://...)" }
        val proxyPort = relayClient.startProxy(relayUrl.trim(), paired.deviceId)
        val ep = ConnectedEndpoint(
            deviceId = paired.deviceId,
            deviceName = "${paired.deviceName} (Relay)",
            baseUrl = "http://127.0.0.1:$proxyPort",
            token = paired.token,
            transport = TransportType.REMOTE
        )
        remoteClient.connect(ep)
        refreshSnapshot()
        ep
    }

    suspend fun wakePairedPc(paired: PairedDevice): Result<Unit> {
        if (paired.macAddress.isBlank()) {
            return Result.failure(IllegalStateException("MAC address not saved yet — connect via LAN once first"))
        }
        return WakeOnLan.send(paired.macAddress)
    }

    fun startScreenMirror(resultCode: Int, data: Intent) {
        startForegroundNotification(includeMediaProjection = true)
        screenMirror.start(resultCode, data)
        refreshSnapshot()
    }

    fun stopScreenMirror() {
        screenMirror.stop()
        startForegroundNotification(includeMediaProjection = false)
        refreshSnapshot()
    }

    fun startCameraStream(front: Boolean): Result<Unit> {
        val res = cameraStream.start(front)
        refreshSnapshot()
        return res
    }

    fun stopCameraStream() {
        cameraStream.stop()
        refreshSnapshot()
    }

    fun reloadSyncWatchers() {
        instantSync.updateRules(store.getSyncRules())
    }

    private fun startForegroundNotification(includeMediaProjection: Boolean = false) {
        val channelId = "linkexplorer_bridge"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(channelId, "LinkExplorer Bridge", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val pi = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val notif: Notification = NotificationCompat.Builder(this, channelId)
            .setContentTitle("LinkExplorer Active")
            .setContentText("Auto-connect ready (USB, LAN, BLE, Wi-Fi Direct)")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setContentIntent(pi)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            var types = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            if (includeMediaProjection) {
                types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            }
            startForeground(101, notif, types)
        } else {
            startForeground(101, notif)
        }
    }

    private inline fun updateState(block: ServiceUiState.() -> ServiceUiState) {
        _state.value = _state.value.block()
    }

    fun forwardNotification(appName: String, title: String, text: String, otpCode: String?, timestamp: Long) {
        scope.launch {
            runCatching {
                remoteClient.pushNotification(appName, title, text, otpCode, timestamp)
            }
        }
    }

    companion object {
        @Volatile
        private var activeInstance: LinkExplorerService? = null

        fun dispatchNotification(appName: String, title: String, text: String, otpCode: String?, timestamp: Long) {
            activeInstance?.forwardNotification(appName, title, text, otpCode, timestamp)
        }
    }
}
