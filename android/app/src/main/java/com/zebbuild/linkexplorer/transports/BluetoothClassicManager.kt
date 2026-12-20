package com.zebbuild.linkexplorer.transports

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import com.zebbuild.linkexplorer.model.HardwareState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID

class BluetoothClassicManager(
    private val context: Context,
    private val incomingDir: File,
    private val onFileReceived: (File) -> Unit = {}
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter? get() = btManager?.adapter
    private var serverSocket: BluetoothServerSocket? = null
    private var acceptJob: Job? = null

    fun getHardwareState(): HardwareState {
        val ad = adapter ?: return HardwareState.NO_HARDWARE
        return if (ad.isEnabled) HardwareState.AVAILABLE else HardwareState.DISABLED
    }

    fun hasConnectPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    @SuppressLint("MissingPermission")
    fun getBondedDevices(): List<BluetoothDevice> {
        val ad = adapter ?: return emptyList()
        if (!ad.isEnabled || !hasConnectPermission()) return emptyList()
        return ad.bondedDevices?.toList() ?: emptyList()
    }

    @SuppressLint("MissingPermission")
    fun startServer() {
        val ad = adapter ?: return
        if (!ad.isEnabled || !hasConnectPermission() || acceptJob != null) return
        try {
            val ss = ad.listenUsingRfcommWithServiceRecord("LinkExplorerBT", RFCOMM_UUID)
            serverSocket = ss
            acceptJob = scope.launch {
                while (isActive) {
                    try {
                        val sock = ss.accept()
                        launch { receiveViaSocket(sock) }
                    } catch (_: Exception) {
                        break
                    }
                }
            }
        } catch (_: Exception) {
        }
    }

    fun stopServer() {
        acceptJob?.cancel()
        acceptJob = null
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
    }

    @SuppressLint("MissingPermission")
    suspend fun sendFile(device: BluetoothDevice, file: File): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            require(hasConnectPermission()) { "Bluetooth permission required" }
            val sock: BluetoothSocket = device.createRfcommSocketToServiceRecord(RFCOMM_UUID)
            sock.use { s ->
                s.connect()
                val dos = DataOutputStream(s.outputStream)
                dos.writeUTF(file.name)
                dos.writeLong(file.length())
                FileInputStream(file).use { fis ->
                    val buf = ByteArray(16384)
                    while (true) {
                        val n = fis.read(buf)
                        if (n < 0) break
                        dos.write(buf, 0, n)
                    }
                }
                dos.flush()
            }
        }
    }

    private fun receiveViaSocket(sock: BluetoothSocket) {
        sock.use { s ->
            val dis = DataInputStream(s.inputStream)
            val fileName = File(dis.readUTF()).name
            val size = dis.readLong().coerceAtLeast(0L)
            incomingDir.mkdirs()
            val outFile = File(incomingDir, fileName)
            FileOutputStream(outFile).use { fos ->
                val buf = ByteArray(16384)
                var rem = size
                while (rem > 0) {
                    val n = dis.read(buf, 0, minOf(buf.size.toLong(), rem).toInt())
                    if (n < 0) break
                    fos.write(buf, 0, n)
                    rem -= n
                }
            }
            onFileReceived(outFile)
        }
    }

    companion object {
        val RFCOMM_UUID: UUID = UUID.fromString("8e7c2d90-5c11-4a34-9b7a-44c0a12b0002")
    }
}
