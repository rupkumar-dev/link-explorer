package com.zebbuild.linkexplorer.transports

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.ParcelUuid
import androidx.core.content.ContextCompat
import com.zebbuild.linkexplorer.model.HardwareState
import java.util.UUID

class BleProximityManager(
    private val context: Context,
    private val onProximityTriggered: (deviceName: String, rssi: Int) -> Unit
) {
    private val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter? get() = btManager?.adapter
    private var scanner: BluetoothLeScanner? = null
    private var advertiser: BluetoothLeAdvertiser? = null
    private var scanning = false
    private var advertising = false
    private var thresholdDbm = -72 // "desk" default (~1-2m)

    fun setRangeMode(range: String) {
        thresholdDbm = when (range) {
            "near" -> -58
            "room" -> -85
            else -> -72
        }
    }

    fun getHardwareState(): HardwareState {
        val ad = adapter ?: return HardwareState.NO_HARDWARE
        return if (ad.isEnabled) HardwareState.AVAILABLE else HardwareState.DISABLED
    }

    fun hasBlePermissions(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            hasPerm(Manifest.permission.BLUETOOTH_SCAN) &&
                hasPerm(Manifest.permission.BLUETOOTH_ADVERTISE) &&
                hasPerm(Manifest.permission.BLUETOOTH_CONNECT)
        } else {
            hasPerm(Manifest.permission.ACCESS_FINE_LOCATION)
        }
    }

    private fun hasPerm(p: String): Boolean =
        ContextCompat.checkSelfPermission(context, p) == PackageManager.PERMISSION_GRANTED

    private val scanCallback = object : ScanCallback() {
        @SuppressLint("MissingPermission")
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            if (result.rssi >= thresholdDbm) {
                val name = result.device?.name ?: "LinkExplorer-Peer"
                onProximityTriggered(name, result.rssi)
            }
        }
    }

    private val advertiseCallback = object : AdvertiseCallback() {}

    @SuppressLint("MissingPermission")
    fun start(deviceName: String) {
        val ad = adapter ?: return
        if (!ad.isEnabled || !hasBlePermissions()) return

        if (!scanning) {
            scanner = ad.bluetoothLeScanner
            val filter = ScanFilter.Builder().setServiceUuid(SERVICE_UUID).build()
            val settings = ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_POWER)
                .build()
            try {
                scanner?.startScan(listOf(filter), settings, scanCallback)
                scanning = true
            } catch (_: Exception) {
            }
        }

        if (!advertising && ad.isMultipleAdvertisementSupported) {
            advertiser = ad.bluetoothLeAdvertiser
            val advSettings = AdvertiseSettings.Builder()
                .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_POWER)
                .setConnectable(false)
                .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
                .build()
            val data = AdvertiseData.Builder()
                .setIncludeDeviceName(false)
                .addServiceUuid(SERVICE_UUID)
                .addServiceData(SERVICE_UUID, deviceName.take(12).toByteArray(Charsets.UTF_8))
                .build()
            try {
                advertiser?.startAdvertising(advSettings, data, advertiseCallback)
                advertising = true
            } catch (_: Exception) {
            }
        }
    }

    @SuppressLint("MissingPermission")
    fun stop() {
        if (!hasBlePermissions()) return
        try {
            if (scanning) scanner?.stopScan(scanCallback)
            if (advertising) advertiser?.stopAdvertising(advertiseCallback)
        } catch (_: Exception) {
        }
        scanning = false
        advertising = false
    }

    companion object {
        val SERVICE_UUID: ParcelUuid = ParcelUuid(UUID.fromString("8e7c2d90-5c11-4a34-9b7a-44c0a12b0001"))
    }
}
