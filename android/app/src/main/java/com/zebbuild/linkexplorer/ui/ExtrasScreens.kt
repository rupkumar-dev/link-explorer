package com.zebbuild.linkexplorer.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.zebbuild.linkexplorer.model.FileEntry
import com.zebbuild.linkexplorer.model.SyncRule
import com.zebbuild.linkexplorer.model.SystemStats
import com.zebbuild.linkexplorer.model.TransferItem
import com.zebbuild.linkexplorer.model.formatBytes
import com.zebbuild.linkexplorer.transports.LinkExplorerService
import com.zebbuild.linkexplorer.transports.ServiceUiState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File

@Composable
fun TransfersScreen(
    transfers: List<TransferItem>,
    service: LinkExplorerService,
    palette: LinkPalette
) {
    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgBase)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            Text("Transfer Queue (${transfers.size})", fontWeight = FontWeight.Bold, fontSize = 15.sp)
        }
        if (transfers.isEmpty()) {
            item {
                Text(
                    "No active or recent transfers yet. Long-press files in Explorer to send or download.",
                    color = palette.textSecondary,
                    fontSize = 13.sp
                )
            }
        }
        items(transfers, key = { it.id }) { t ->
            val pct = if (t.totalBytes > 0L) (t.transferredBytes.toFloat() / t.totalBytes.toFloat()).coerceIn(0f, 1f) else 1f
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(palette.bgSurface)
                    .border(1.dp, palette.border, RoundedCornerShape(8.dp))
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(t.fileName, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    Text(t.transport.label, fontSize = 11.sp, color = palette.accent)
                }
                LinearProgressIndicator(progress = { pct }, modifier = Modifier.fillMaxWidth())
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(
                        "${t.status} • ${formatBytes(t.transferredBytes)} / ${formatBytes(t.totalBytes)}",
                        fontSize = 11.sp,
                        color = palette.textSecondary
                    )
                    if (t.status == "running") {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            TextButton(onClick = { service.remoteClient.pauseOrCancel(t.id, cancel = false) }) {
                                Text("Pause", fontSize = 11.sp)
                            }
                            TextButton(onClick = { service.remoteClient.pauseOrCancel(t.id, cancel = true) }) {
                                Text("Cancel", color = palette.danger, fontSize = 11.sp)
                            }
                        }
                    }
                }
                t.error?.let { Text(it, color = palette.danger, fontSize = 11.sp) }
            }
        }
    }
}

@Composable
fun SyncScreen(
    service: LinkExplorerService,
    palette: LinkPalette
) {
    val scope = rememberCoroutineScope()
    var rules by remember { mutableStateOf(service.store.getSyncRules()) }
    var name by remember { mutableStateOf("Camera Backup") }
    var sourcePath by remember { mutableStateOf("/storage/emulated/0/DCIM/Camera") }
    var destPath by remember { mutableStateOf("C:\\Users\\Public\\PhoneBackup") }
    var syncStatus by remember { mutableStateOf<String?>(null) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgBase)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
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
                Text("Add Auto Sync Rule (Phone → PC)", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Rule Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = sourcePath, onValueChange = { sourcePath = it }, label = { Text("Phone Folder") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = destPath, onValueChange = { destPath = it }, label = { Text("PC Destination Folder") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Button(
                    onClick = {
                        val next = rules + SyncRule(
                            id = System.currentTimeMillis().toString(),
                            name = name,
                            sourceSide = "local",
                            sourcePath = sourcePath,
                            destPath = destPath
                        )
                        service.store.saveSyncRules(next)
                        rules = next
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent)
                ) {
                    Text("Save Sync Rule")
                }
                syncStatus?.let { Text(it, color = palette.success, fontSize = 12.sp) }
            }
        }

        items(rules, key = { it.id }) { r ->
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
                    Text(r.name, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    Text("${r.sourcePath} → ${r.destPath}", fontSize = 11.sp, color = palette.textSecondary)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Button(
                        onClick = {
                            scope.launch {
                                val folder = File(r.sourcePath)
                                val files = folder.listFiles()?.filter { it.isFile } ?: emptyList()
                                var count = 0
                                for (f in files) {
                                    service.remoteClient.uploadFile(f, r.destPath)
                                    count++
                                }
                                syncStatus = "Synced $count files for ${r.name}"
                            }
                        }
                    ) { Text("Sync", fontSize = 11.sp) }
                    TextButton(onClick = {
                        val next = rules.filterNot { it.id == r.id }
                        service.store.saveSyncRules(next)
                        rules = next
                    }) { Text("Del", color = palette.danger, fontSize = 11.sp) }
                }
            }
        }
    }
}

@Composable
fun ContinuityScreen(
    service: LinkExplorerService,
    state: ServiceUiState,
    palette: LinkPalette
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var clipDraft by remember { mutableStateOf("") }
    var pcStats by remember { mutableStateOf<SystemStats?>(null) }
    var feedback by remember { mutableStateOf<String?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgBase)
            .verticalScroll(rememberScrollState())
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(palette.bgSurface)
                .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("Universal Clipboard Sync", fontWeight = FontWeight.Bold, fontSize = 14.sp)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Auto-sync clipboard with PC", fontSize = 13.sp)
                Switch(
                    checked = state.settings.autoClipboardSync,
                    onCheckedChange = { checked -> service.updateSettings { it.copy(autoClipboardSync = checked) } }
                )
            }
            OutlinedTextField(
                value = clipDraft,
                onValueChange = { clipDraft = it },
                label = { Text("Text to send to PC clipboard") },
                modifier = Modifier.fillMaxWidth()
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        scope.launch {
                            runCatching { service.remoteClient.pushClipboard(clipDraft) }
                                .onSuccess { feedback = "Clipboard sent to PC!" }
                                .onFailure { feedback = it.message }
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent)
                ) { Text("Send to PC") }
                OutlinedButton(onClick = {
                    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    clipDraft = cm.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString() ?: ""
                }) { Text("Load Phone Clipboard") }
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(palette.bgSurface)
                .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("Connected PC Status & Controls", fontWeight = FontWeight.Bold, fontSize = 14.sp)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = {
                    scope.launch {
                        runCatching { service.remoteClient.getStats() }
                            .onSuccess { pcStats = it; feedback = null }
                            .onFailure { feedback = it.message }
                    }
                }) { Text("Refresh PC Stats", fontSize = 12.sp) }
                OutlinedButton(onClick = {
                    scope.launch {
                        runCatching { service.remoteClient.sendPowerAction("lock") }
                            .onSuccess { feedback = "PC Lock triggered" }
                            .onFailure { feedback = it.message }
                    }
                }) { Text("Lock PC", fontSize = 12.sp) }
            }
            pcStats?.let { st ->
                Text("PC: ${st.deviceName} • CPU: ${st.cpuPercent}%", fontSize = 12.sp)
                Text(
                    "RAM: ${formatBytes(st.memoryUsedBytes)} / ${formatBytes(st.memoryTotalBytes)}",
                    fontSize = 12.sp,
                    color = palette.textSecondary
                )
            }
            feedback?.let { Text(it, color = palette.accent, fontSize = 12.sp) }
        }

        // Offline Bluetooth Classic Quick Send
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(palette.bgSurface)
                .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Text("USB & Offline Security", fontWeight = FontWeight.Bold, fontSize = 14.sp)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Auto-trust USB ADB cable loopback", fontSize = 13.sp)
                Switch(
                    checked = state.settings.usbAutoTrust,
                    onCheckedChange = { checked -> service.updateSettings { it.copy(usbAutoTrust = checked) } }
                )
            }
        }
    }
}

@Composable
fun FilePreviewDialog(
    entry: FileEntry,
    side: String,
    service: LinkExplorerService,
    onDismiss: () -> Unit
) {
    var textPreview by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(entry.path) {
        if (entry.mimeCategory == "text" && entry.size <= 256 * 1024L) {
            textPreview = withContext(Dispatchers.IO) {
                runCatching {
                    if (side == "local") {
                        File(entry.path).readText()
                    } else {
                        val url = service.remoteClient.getPreviewUrl(entry.path)
                        OkHttpClient().newCall(Request.Builder().url(url).build()).execute().use {
                            it.body?.string() ?: ""
                        }
                    }
                }.getOrElse { "Unable to load preview: ${it.message}" }
            }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(entry.name, fontSize = 15.sp, fontWeight = FontWeight.Bold) },
        text = {
            Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                Text("Size: ${formatBytes(entry.size)}", fontSize = 12.sp)
                Text("Path: ${entry.path}", fontSize = 11.sp)
                Spacer(Modifier.height(8.dp))
                if (textPreview != null) {
                    Text(textPreview!!, fontSize = 11.sp)
                } else {
                    Text(
                        "Use Download / Send to transfer this ${entry.mimeCategory} file between Phone and PC.",
                        fontSize = 12.sp
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Close") }
        }
    )
}
