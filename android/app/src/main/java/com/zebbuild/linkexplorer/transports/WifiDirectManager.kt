package com.zebbuild.linkexplorer.transports

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.wifi.p2p.WifiP2pConfig
import android.net.wifi.p2p.WifiP2pDevice
import android.net.wifi.p2p.WifiP2pManager
import android.os.Build
import android.os.Looper
import androidx.core.content.ContextCompat

class WifiDirectManager(
    private val context: Context,
    private val onGroupOwnerIp: (String?) -> Unit,
    private val onPeersUpdated: (List<WifiP2pDevice>) -> Unit
) {
    private val manager = context.getSystemService(Context.WIFI_P2P_SERVICE) as? WifiP2pManager
    private var channel: WifiP2pManager.Channel? = null
    private var receiverRegistered = false

    private val receiver = object : BroadcastReceiver() {
        @SuppressLint("MissingPermission")
        override fun onReceive(ctx: Context, intent: Intent) {
            when (intent.action) {
                WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION -> {
                    val ch = channel ?: return
                    if (!hasWifiDirectPermission()) return
                    manager?.requestPeers(ch) { peers ->
                        onPeersUpdated(peers.deviceList.toList())
                    }
                }
                WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION -> {
                    val ch = channel ?: return
                    manager?.requestConnectionInfo(ch) { info ->
                        if (info.groupFormed) {
                            onGroupOwnerIp(info.groupOwnerAddress?.hostAddress)
                        } else {
                            onGroupOwnerIp(null)
                        }
                    }
                }
            }
        }
    }

    fun isSupported(): Boolean = manager != null

    fun hasWifiDirectPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.NEARBY_WIFI_DEVICES) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
                PackageManager.PERMISSION_GRANTED
        }
    }

    fun register() {
        if (manager == null || receiverRegistered) return
        channel = manager.initialize(context, Looper.getMainLooper(), null)
        val filter = IntentFilter().apply {
            addAction(WifiP2pManager.WIFI_P2P_STATE_CHANGED_ACTION)
            addAction(WifiP2pManager.WIFI_P2P_PEERS_CHANGED_ACTION)
            addAction(WifiP2pManager.WIFI_P2P_CONNECTION_CHANGED_ACTION)
        }
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        receiverRegistered = true
    }

    fun unregister() {
        if (receiverRegistered) {
            try {
                context.unregisterReceiver(receiver)
            } catch (_: Exception) {
            }
            receiverRegistered = false
        }
    }

    @SuppressLint("MissingPermission")
    fun discoverPeers(onResult: (Boolean, String) -> Unit = { _, _ -> }) {
        val ch = channel ?: return onResult(false, "Wi-Fi Direct not supported")
        if (!hasWifiDirectPermission()) return onResult(false, "Nearby Wi-Fi permission required")
        manager?.discoverPeers(
            ch,
            object : WifiP2pManager.ActionListener {
                override fun onSuccess() = onResult(true, "Scanning Wi-Fi Direct peers...")
                override fun onFailure(reason: Int) = onResult(false, "Wi-Fi Direct scan error ($reason)")
            }
        )
    }

    @SuppressLint("MissingPermission")
    fun createGroup(onResult: (Boolean, String) -> Unit) {
        val ch = channel ?: return onResult(false, "Wi-Fi Direct not supported")
        if (!hasWifiDirectPermission()) return onResult(false, "Nearby Wi-Fi permission required")
        manager?.createGroup(
            ch,
            object : WifiP2pManager.ActionListener {
                override fun onSuccess() = onResult(true, "Wi-Fi Direct Group active (IP 192.168.49.1)")
                override fun onFailure(reason: Int) = onResult(false, "Failed to create Wi-Fi Direct group ($reason)")
            }
        )
    }

    @SuppressLint("MissingPermission")
    fun connectToPeer(device: WifiP2pDevice, onResult: (Boolean, String) -> Unit) {
        val ch = channel ?: return onResult(false, "Wi-Fi Direct not supported")
        if (!hasWifiDirectPermission()) return onResult(false, "Nearby Wi-Fi permission required")
        val config = WifiP2pConfig().apply { deviceAddress = device.deviceAddress }
        manager?.connect(
            ch,
            config,
            object : WifiP2pManager.ActionListener {
                override fun onSuccess() = onResult(true, "Connecting to ${device.deviceName}...")
                override fun onFailure(reason: Int) = onResult(false, "Connect failed ($reason)")
            }
        )
    }
}
