package com.zebbuild.linkexplorer.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.zebbuild.linkexplorer.model.DiscoveredDevice
import com.zebbuild.linkexplorer.model.HardwareState
import com.zebbuild.linkexplorer.model.TransportType
import com.zebbuild.linkexplorer.transports.LinkExplorerService
import com.zebbuild.linkexplorer.transports.ServiceUiState
import kotlinx.coroutines.launch

@Composable
fun ConnectionsScreen(
    service: LinkExplorerService,
    state: ServiceUiState,
    palette: LinkPalette,
    onLaunchQrScanner: () -> Unit,
    onRequestPermissions: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var manualHost by remember { mutableStateOf("192.168.1.") }
    var manualPort by remember { mutableStateOf("47471") }
    var manualPin by remember { mutableStateOf("") }
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var pinDialogDevice by remember { mutableStateOf<DiscoveredDevice?>(null) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgBase)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(palette.bgSurface)
                    .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("Auto & Manual Connection Control", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                Text("Phone IP: ${state.localIp}:${state.settings.port}", fontSize = 12.sp, color = palette.textSecondary)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Auto-Connect Priority Mode", fontSize = 13.sp)
                    Switch(
                        checked = state.settings.autoMode,
                        onCheckedChange = { checked ->
                            service.updateSettings { it.copy(autoMode = checked, manualTransport = if (checked) null else it.manualTransport) }
                        }
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = onLaunchQrScanner,
                        colors = ButtonDefaults.buttonColors(containerColor = palette.accent)
                    ) {
                        Text("Scan PC QR Code", fontSize = 12.sp)
                    }
                    OutlinedButton(onClick = { service.generatePairingPin() }) {
                        Text("Show Phone PIN", fontSize = 12.sp)
                    }
                    OutlinedButton(onClick = onRequestPermissions) {
                        Text("Grant Permissions", fontSize = 12.sp)
                    }
                }
                state.activePin?.let { pin ->
                    Text(
                        "Enter this PIN on PC: $pin",
                        fontWeight = FontWeight.Bold,
                        fontSize = 18.sp,
                        color = palette.success
                    )
                }
                statusMessage?.let {
                    Text(it, color = palette.accent, fontSize = 12.sp)
                }
            }
        }

        // BLE Proximity & Wireless Controls
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(palette.bgSurface)
                    .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("BLE Proximity Range & Wi-Fi Direct", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("near" to "Near (~1m)", "desk" to "Desk (~2m)", "room" to "Room (~5m)").forEach { (id, lbl) ->
                        val active = state.settings.bleProximityRange == id
                        OutlinedButton(
                            onClick = { service.updateSettings { it.copy(bleProximityRange = id) } },
                            colors = ButtonDefaults.outlinedButtonColors(
                                containerColor = if (active) palette.accentSoft else palette.bgElevated
                            )
                        ) {
                            Text(lbl, fontSize = 11.sp)
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        service.wifiDirect.discoverPeers { _, msg -> statusMessage = msg }
                    }) {
                        Text("Scan Wi-Fi Direct", fontSize = 12.sp)
                    }
                    OutlinedButton(onClick = {
                        service.wifiDirect.createGroup { _, msg -> statusMessage = msg }
                    }) {
                        Text("Create Wi-Fi Direct Group", fontSize = 12.sp)
                    }
                }
            }
        }

        // Manual IP Connect
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(palette.bgSurface)
                    .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("Manual Direct Connect (Any IP / USB / Wi-Fi Direct)", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = manualHost,
                        onValueChange = { manualHost = it },
                        label = { Text("PC IP") },
                        singleLine = true,
                        modifier = Modifier.weight(2f)
                    )
                    OutlinedTextField(
                        value = manualPort,
                        onValueChange = { manualPort = it },
                        label = { Text("Port") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                }
                OutlinedTextField(
                    value = manualPin,
                    onValueChange = { manualPin = it },
                    label = { Text("6-Digit PIN (if first time)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            scope.launch {
                                val res = service.connectToDevice(
                                    host = manualHost,
                                    port = manualPort.toIntOrNull() ?: 47471,
                                    pin = manualPin.ifBlank { null },
                                    transport = TransportType.LAN
                                )
                                statusMessage = res.fold(
                                    onSuccess = { "Connected to ${it.deviceName}" },
                                    onFailure = { it.message ?: "Connection failed" }
                                )
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.accent)
                    ) {
                        Text("Connect Now")
                    }
                    if (state.connectedPc != null) {
                        OutlinedButton(onClick = {
                            service.remoteClient.disconnect()
                            service.refreshSnapshot()
                            statusMessage = "Disconnected"
                        }) {
                            Text("Disconnect", color = palette.danger)
                        }
                    }
                }
            }
        }

        // Discovered Devices
        item {
            Text(
                "Discovered PCs (${state.discoveredDevices.size})",
                fontWeight = FontWeight.Bold,
                fontSize = 14.sp
            )
        }
        items(state.discoveredDevices) { dev ->
            val isConnected = state.connectedPc?.deviceId == dev.deviceId && state.connectedPc?.transport == dev.transport
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(palette.bgSurface)
                    .border(1.dp, palette.border, RoundedCornerShape(8.dp))
                    .padding(10.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("${dev.deviceName} [${dev.transport.label}]", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    Text("${dev.host}:${dev.port}", fontSize = 11.sp, color = palette.textSecondary)
                }
                Button(
                    onClick = {
                        scope.launch {
                            val res = service.connectToDevice(dev.host, dev.port, null, dev.transport)
                            res.onFailure { err ->
                                if (err.message?.contains("PIN_REQUIRED") == true) {
                                    pinDialogDevice = dev
                                } else {
                                    statusMessage = err.message
                                }
                            }.onSuccess {
                                statusMessage = "Connected to ${it.deviceName}"
                            }
                        }
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (isConnected) palette.success else palette.accent
                    )
                ) {
                    Text(if (isConnected) "Connected" else "Connect", fontSize = 12.sp)
                }
            }
        }

        // Paired PCs: Wake-on-LAN & Remote Relay
        if (state.pairedDevices.isNotEmpty()) {
            item {
                var relayUrlDraft by remember { mutableStateOf(state.settings.remoteRelayUrl) }
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.bgSurface)
                        .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text("Paired PCs — Wake-on-LAN & Remote Relay", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    OutlinedTextField(
                        value = relayUrlDraft,
                        onValueChange = {
                            relayUrlDraft = it
                            service.updateSettings { s -> s.copy(remoteRelayUrl = it, remoteRelayEnabled = it.isNotBlank()) }
                        },
                        label = { Text("Relay WebSocket URL (wss://... or ws://...)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    state.pairedDevices.forEach { p ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(p.deviceName, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                Text(
                                    if (p.macAddress.isNotBlank()) "MAC: ${p.macAddress}" else "MAC not captured yet",
                                    fontSize = 11.sp,
                                    color = palette.textSecondary
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                OutlinedButton(onClick = {
                                    scope.launch {
                                        val res = service.wakePairedPc(p)
                                        statusMessage = res.fold(
                                            onSuccess = { "Magic Wake-on-LAN packet sent to ${p.deviceName}" },
                                            onFailure = { it.message }
                                        )
                                    }
                                }) {
                                    Text("Wake PC", fontSize = 11.sp)
                                }
                                Button(onClick = {
                                    scope.launch {
                                        val res = service.connectViaRelay(p, relayUrlDraft)
                                        statusMessage = res.fold(
                                            onSuccess = { "Connected via Relay to ${it.deviceName}" },
                                            onFailure = { it.message }
                                        )
                                    }
                                }) {
                                    Text("Relay", fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
            }
        }

        // Capabilities Matrix
        item {
            Text("All Transport Capabilities", fontWeight = FontWeight.Bold, fontSize = 14.sp)
        }
        items(state.capabilities) { cap ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(palette.bgSurface)
                    .border(1.dp, palette.border, RoundedCornerShape(8.dp))
                    .padding(10.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(cap.label, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    Text(cap.detail, fontSize = 11.sp, color = palette.textSecondary)
                }
                val badgeText = when {
                    cap.active -> "Active"
                    cap.hardware == HardwareState.AVAILABLE -> "Ready"
                    cap.hardware == HardwareState.DISABLED -> "Disabled"
                    else -> "No Hardware"
                }
                Text(
                    badgeText,
                    fontSize = 11.sp,
                    color = if (cap.active) palette.success else palette.accent
                )
            }
        }

        item { Spacer(Modifier.height(12.dp)) }
    }

    pinDialogDevice?.let { dev ->
        var pinInput by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { pinDialogDevice = null },
            title = { Text("Pair with ${dev.deviceName}") },
            text = {
                OutlinedTextField(
                    value = pinInput,
                    onValueChange = { pinInput = it },
                    label = { Text("6-Digit PIN shown on PC") },
                    singleLine = true
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    val entered = pinInput.trim()
                    pinDialogDevice = null
                    scope.launch {
                        val res = service.connectToDevice(dev.host, dev.port, entered, dev.transport)
                        statusMessage = res.fold(
                            onSuccess = { "Paired & connected to ${it.deviceName}" },
                            onFailure = { it.message ?: "Pairing failed" }
                        )
                    }
                }) { Text("Pair") }
            },
            dismissButton = {
                TextButton(onClick = { pinDialogDevice = null }) { Text("Cancel") }
            }
        )
    }
}
