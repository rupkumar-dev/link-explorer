package com.zebbuild.linkexplorer.model

enum class TransportType(val id: String, val label: String, val priority: Int) {
    USB("usb", "USB Cable", 1),
    PROXIMITY("proximity", "BLE + Wi-Fi", 2),
    WIFI_DIRECT("wifi_direct", "Wi-Fi Direct", 3),
    LAN("lan", "LAN / Wi-Fi", 4),
    BT_CLASSIC("bt_classic", "Bluetooth", 5),
    REMOTE("remote", "Remote Relay", 6);

    companion object {
        fun fromId(id: String?): TransportType =
            entries.firstOrNull { it.id == id } ?: LAN
    }
}

enum class HardwareState { AVAILABLE, DISABLED, NO_HARDWARE, UNKNOWN }

data class TransportCapability(
    val type: TransportType,
    val label: String,
    val hardware: HardwareState,
    val active: Boolean,
    val detail: String
)

data class StorageRoot(
    val id: String,
    val label: String,
    val path: String,
    val kind: String,
    val totalBytes: Long = 0L,
    val freeBytes: Long = 0L
)

data class FileEntry(
    val name: String,
    val path: String,
    val isDir: Boolean,
    val size: Long,
    val mtimeMs: Long,
    val ext: String,
    val mimeCategory: String,
    val hidden: Boolean
)

data class DevicePermissions(
    val readOnly: Boolean = false,
    val allowFullDrives: Boolean = true,
    val allowClipboard: Boolean = true,
    val allowRemotePower: Boolean = false
)

data class PairedDevice(
    val deviceId: String,
    val deviceName: String,
    val platform: String,
    val token: String,
    val pairedAt: Long,
    val lastSeenAt: Long,
    val lastHost: String = "",
    val lastPort: Int = 47471,
    val macAddress: String = "",
    val permissions: DevicePermissions = DevicePermissions()
)

data class DiscoveredDevice(
    val deviceId: String,
    val deviceName: String,
    val platform: String,
    val host: String,
    val port: Int,
    val transport: TransportType,
    val capabilities: List<String> = emptyList(),
    val paired: Boolean = false,
    val lastSeenAt: Long = System.currentTimeMillis(),
    val rssi: Int? = null
)

data class ConnectedEndpoint(
    val deviceId: String,
    val deviceName: String,
    val baseUrl: String,
    val token: String,
    val transport: TransportType
)

data class TransferItem(
    val id: String,
    val direction: String, // "upload" | "download"
    val fileName: String,
    val sourcePath: String,
    val destPath: String,
    val totalBytes: Long,
    val transferredBytes: Long,
    val status: String, // "queued" | "running" | "paused" | "completed" | "failed" | "cancelled"
    val error: String? = null,
    val transport: TransportType,
    val speedBps: Long = 0L
)

data class SyncRule(
    val id: String,
    val name: String,
    val sourceSide: String, // "local" | "remote"
    val sourcePath: String,
    val destPath: String,
    val enabled: Boolean = true,
    val autoOnConnect: Boolean = true
)

data class SystemStats(
    val deviceName: String,
    val platform: String,
    val cpuPercent: Int,
    val memoryUsedBytes: Long,
    val memoryTotalBytes: Long,
    val uptimeSeconds: Long,
    val batteryPercent: Int? = null,
    val isCharging: Boolean? = null
)

data class AppSettings(
    val deviceId: String,
    val deviceName: String,
    val port: Int = 47471,
    val discoveryPort: Int = 47470,
    val autoMode: Boolean = true,
    val manualTransport: TransportType? = null,
    val autoClipboardSync: Boolean = true,
    val autoLanDiscovery: Boolean = true,
    val autoBleProximity: Boolean = true,
    val usbAutoTrust: Boolean = true,
    val bleProximityRange: String = "desk", // "near" | "desk" | "room"
    val remoteRelayUrl: String = "",
    val remoteRelayEnabled: Boolean = false,
    val darkTheme: Boolean = true
)

fun formatBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 B"
    val units = arrayOf("B", "KB", "MB", "GB", "TB")
    var valNum = bytes.toDouble()
    var idx = 0
    while (valNum >= 1024.0 && idx < units.lastIndex) {
        valNum /= 1024.0
        idx++
    }
    return if (idx == 0 || valNum >= 100) "${valNum.toLong()} ${units[idx]}" else String.format("%.1f %s", valNum, units[idx])
}
