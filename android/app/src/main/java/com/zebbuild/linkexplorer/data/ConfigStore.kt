package com.zebbuild.linkexplorer.data

import android.content.Context
import android.os.Build
import com.zebbuild.linkexplorer.model.AppSettings
import com.zebbuild.linkexplorer.model.DevicePermissions
import com.zebbuild.linkexplorer.model.PairedDevice
import com.zebbuild.linkexplorer.model.SyncRule
import com.zebbuild.linkexplorer.model.TransportType
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID

class ConfigStore(context: Context) {
    private val prefs = context.getSharedPreferences("linkexplorer_prefs", Context.MODE_PRIVATE)
    private val rng = SecureRandom()

    @Synchronized
    fun getSettings(): AppSettings {
        var deviceId = prefs.getString("device_id", null)
        if (deviceId.isNullOrBlank()) {
            deviceId = UUID.randomUUID().toString()
            prefs.edit().putString("device_id", deviceId).apply()
        }
        val defaultName = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifBlank { "Android-Phone" }
        val manualRaw = prefs.getString("manual_transport", null)
        return AppSettings(
            deviceId = deviceId,
            deviceName = prefs.getString("device_name", defaultName) ?: defaultName,
            port = prefs.getInt("port", 47471),
            discoveryPort = prefs.getInt("discovery_port", 47470),
            autoMode = prefs.getBoolean("auto_mode", true),
            manualTransport = manualRaw?.let { TransportType.fromId(it) },
            autoClipboardSync = prefs.getBoolean("auto_clipboard", true),
            autoLanDiscovery = prefs.getBoolean("auto_lan", true),
            autoBleProximity = prefs.getBoolean("auto_ble", true),
            usbAutoTrust = prefs.getBoolean("usb_auto_trust", true),
            bleProximityRange = prefs.getString("ble_range", "desk") ?: "desk",
            remoteRelayUrl = prefs.getString("remote_relay_url", "") ?: "",
            remoteRelayEnabled = prefs.getBoolean("remote_relay_enabled", false),
            darkTheme = prefs.getBoolean("dark_theme", true)
        )
    }

    @Synchronized
    fun updateSettings(transform: (AppSettings) -> AppSettings): AppSettings {
        val next = transform(getSettings())
        prefs.edit()
            .putString("device_name", next.deviceName)
            .putInt("port", next.port)
            .putInt("discovery_port", next.discoveryPort)
            .putBoolean("auto_mode", next.autoMode)
            .putString("manual_transport", next.manualTransport?.id)
            .putBoolean("auto_clipboard", next.autoClipboardSync)
            .putBoolean("auto_lan", next.autoLanDiscovery)
            .putBoolean("auto_ble", next.autoBleProximity)
            .putBoolean("usb_auto_trust", next.usbAutoTrust)
            .putString("ble_range", next.bleProximityRange)
            .putString("remote_relay_url", next.remoteRelayUrl)
            .putBoolean("remote_relay_enabled", next.remoteRelayEnabled)
            .putBoolean("dark_theme", next.darkTheme)
            .apply()
        return next
    }

    @Synchronized
    fun getPairedDevices(): List<PairedDevice> {
        val raw = prefs.getString("paired_devices_json", "[]") ?: "[]"
        val arr = JSONArray(raw)
        val out = mutableListOf<PairedDevice>()
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            val permsObj = o.optJSONObject("permissions") ?: JSONObject()
            out.add(
                PairedDevice(
                    deviceId = o.getString("deviceId"),
                    deviceName = o.getString("deviceName"),
                    platform = o.optString("platform", "windows"),
                    token = o.getString("token"),
                    pairedAt = o.optLong("pairedAt", 0L),
                    lastSeenAt = o.optLong("lastSeenAt", 0L),
                    lastHost = o.optString("lastHost", ""),
                    lastPort = o.optInt("lastPort", 47471),
                    macAddress = o.optString("macAddress", ""),
                    permissions = DevicePermissions(
                        readOnly = permsObj.optBoolean("readOnly", false),
                        allowFullDrives = permsObj.optBoolean("allowFullDrives", true),
                        allowClipboard = permsObj.optBoolean("allowClipboard", true),
                        allowRemotePower = permsObj.optBoolean("allowRemotePower", false)
                    )
                )
            )
        }
        return out
    }

    @Synchronized
    private fun savePairedDevices(list: List<PairedDevice>) {
        val arr = JSONArray()
        for (d in list) {
            arr.put(
                JSONObject().apply {
                    put("deviceId", d.deviceId)
                    put("deviceName", d.deviceName)
                    put("platform", d.platform)
                    put("token", d.token)
                    put("pairedAt", d.pairedAt)
                    put("lastSeenAt", d.lastSeenAt)
                    put("lastHost", d.lastHost)
                    put("lastPort", d.lastPort)
                    put("macAddress", d.macAddress)
                    put(
                        "permissions",
                        JSONObject().apply {
                            put("readOnly", d.permissions.readOnly)
                            put("allowFullDrives", d.permissions.allowFullDrives)
                            put("allowClipboard", d.permissions.allowClipboard)
                            put("allowRemotePower", d.permissions.allowRemotePower)
                        }
                    )
                }
            )
        }
        prefs.edit().putString("paired_devices_json", arr.toString()).apply()
    }

    @Synchronized
    fun upsertPairedDevice(device: PairedDevice): PairedDevice {
        val current = getPairedDevices().toMutableList()
        val idx = current.indexOfFirst { it.deviceId == device.deviceId }
        if (idx >= 0) current[idx] = device else current.add(device)
        savePairedDevices(current)
        return device
    }

    @Synchronized
    fun removePairedDevice(deviceId: String) {
        savePairedDevices(getPairedDevices().filterNot { it.deviceId == deviceId })
    }

    fun findById(deviceId: String): PairedDevice? =
        getPairedDevices().firstOrNull { it.deviceId == deviceId }

    fun findByToken(token: String?): PairedDevice? {
        if (token.isNullOrBlank()) return null
        val targetBytes = token.toByteArray()
        return getPairedDevices().firstOrNull {
            MessageDigest.isEqual(it.token.toByteArray(), targetBytes)
        }
    }

    @Synchronized
    fun getSyncRules(): List<SyncRule> {
        val raw = prefs.getString("sync_rules_json", "[]") ?: "[]"
        val arr = JSONArray(raw)
        val out = mutableListOf<SyncRule>()
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            out.add(
                SyncRule(
                    id = o.getString("id"),
                    name = o.getString("name"),
                    sourceSide = o.getString("sourceSide"),
                    sourcePath = o.getString("sourcePath"),
                    destPath = o.getString("destPath"),
                    enabled = o.optBoolean("enabled", true),
                    autoOnConnect = o.optBoolean("autoOnConnect", true)
                )
            )
        }
        return out
    }

    @Synchronized
    fun saveSyncRules(rules: List<SyncRule>) {
        val arr = JSONArray()
        for (r in rules) {
            arr.put(
                JSONObject().apply {
                    put("id", r.id)
                    put("name", r.name)
                    put("sourceSide", r.sourceSide)
                    put("sourcePath", r.sourcePath)
                    put("destPath", r.destPath)
                    put("enabled", r.enabled)
                    put("autoOnConnect", r.autoOnConnect)
                }
            )
        }
        prefs.edit().putString("sync_rules_json", arr.toString()).apply()
    }

    fun generatePin(): String = (100000 + rng.nextInt(900000)).toString()

    fun generateToken(): String {
        val bytes = ByteArray(32)
        rng.nextBytes(bytes)
        return bytes.joinToString("") { "%02x".format(it) }
    }
}
