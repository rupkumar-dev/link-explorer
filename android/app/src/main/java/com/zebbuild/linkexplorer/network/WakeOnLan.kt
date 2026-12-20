package com.zebbuild.linkexplorer.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

object WakeOnLan {
    fun buildMagicPacket(macAddress: String): ByteArray {
        val clean = macAddress.replace(Regex("[^0-9a-fA-F]"), "")
        require(clean.length == 12) { "Invalid MAC address" }
        val mac = ByteArray(6) { i -> clean.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
        val packet = ByteArray(6 + 16 * 6)
        for (i in 0 until 6) packet[i] = 0xFF.toByte()
        for (i in 0 until 16) {
            System.arraycopy(mac, 0, packet, 6 + i * 6, 6)
        }
        return packet
    }

    suspend fun send(macAddress: String, broadcastIp: String = "255.255.255.255", port: Int = 9): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                val packetBytes = buildMagicPacket(macAddress)
                DatagramSocket().use { sock ->
                    sock.broadcast = true
                    val addr = InetAddress.getByName(broadcastIp)
                    sock.send(DatagramPacket(packetBytes, packetBytes.size, addr, port))
                }
            }
        }
}
