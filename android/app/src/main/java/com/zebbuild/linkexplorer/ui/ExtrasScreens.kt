package com.zebbuild.linkexplorer.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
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
import com.zebbuild.linkexplorer.model.StorageRoot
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
                        service.reloadSyncWatchers()
                        rules = next
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent)
                ) {
                    Text("Save Sync Rule")
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        name = "Instant Screenshots"
                        sourcePath = "/storage/emulated/0/Pictures/Screenshots"
                    }) { Text("Preset: Screenshots", fontSize = 11.sp) }
                    OutlinedButton(onClick = {
                        name = "Instant Camera"
                        sourcePath = "/storage/emulated/0/DCIM/Camera"
                    }) { Text("Preset: Camera", fontSize = 11.sp) }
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
                        service.reloadSyncWatchers()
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
    palette: LinkPalette,
    onStartScreenMirror: () -> Unit = {}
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

        // Screen Mirror & Camera Webcam Bridge
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(palette.bgSurface)
                .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("Screen Mirror & PC Webcam Camera", fontWeight = FontWeight.Bold, fontSize = 14.sp)
            Text(
                "Stream phone screen or camera directly to your connected Windows PC.",
                fontSize = 12.sp,
                color = palette.textSecondary
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        if (state.screenMirrorActive) service.stopScreenMirror()
                        else onStartScreenMirror()
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (state.screenMirrorActive) palette.danger else palette.accent
                    )
                ) {
                    Text(if (state.screenMirrorActive) "Stop Screen Mirror" else "Start Screen Mirror", fontSize = 12.sp)
                }
                OutlinedButton(onClick = {
                    if (state.cameraStreamActive) {
                        service.stopCameraStream()
                    } else {
                        val res = service.startCameraStream(front = state.cameraUseFront)
                        if (res.isFailure) feedback = res.exceptionOrNull()?.message
                    }
                }) {
                    Text(if (state.cameraStreamActive) "Stop Camera" else "Start Camera Stream", fontSize = 12.sp)
                }
            }
            if (state.cameraStreamActive) {
                OutlinedButton(onClick = {
                    service.startCameraStream(front = !state.cameraUseFront)
                }) {
                    Text(if (state.cameraUseFront) "Switch to Back Camera" else "Switch to Front Camera", fontSize = 12.sp)
                }
            }
        }

        // Offline Bluetooth Classic & Notification Access
        val hasNotifListener = remember {
            runCatching {
                context.packageManager.getServiceInfo(
                    android.content.ComponentName(
                        context,
                        com.zebbuild.linkexplorer.notifications.LinkNotificationListener::class.java
                    ),
                    0
                )
            }.isSuccess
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
            Text("Notification Mirror & Auto-OTP", fontWeight = FontWeight.Bold, fontSize = 14.sp)
            if (hasNotifListener) {
                Text(
                    "Forward Android notifications & automatically copy OTP codes to your connected Windows PC.",
                    fontSize = 12.sp,
                    color = palette.textSecondary
                )
                OutlinedButton(onClick = {
                    context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                }) {
                    Text("Grant Notification Mirror Access", fontSize = 12.sp)
                }
            } else {
                Text(
                    "Play-Protect-Safe Standard Edition: Notification Listener permission is excluded so Chrome/Files can install smoothly. Use Universal Clipboard Sync above, or install the Full-ADB APK via USB for Auto-OTP.",
                    fontSize = 12.sp,
                    color = palette.textSecondary
                )
            }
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
    entries: List<FileEntry>,
    side: String,
    service: LinkExplorerService,
    onSelectEntry: (FileEntry) -> Unit,
    onDismiss: () -> Unit
) {
    var textPreview by remember { mutableStateOf<String?>(null) }
    var imagePreview by remember { mutableStateOf<ImageBitmap?>(null) }

    val previewable = entries.filter { !it.isDir }
    val idx = previewable.indexOfFirst { it.path == entry.path }
    val hasPrev = idx > 0
    val hasNext = idx >= 0 && idx < previewable.lastIndex

    LaunchedEffect(entry.path) {
        textPreview = null
        imagePreview = null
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
        } else if (entry.mimeCategory == "image" && entry.size <= 16 * 1024 * 1024L) {
            imagePreview = withContext(Dispatchers.IO) {
                runCatching {
                    val bmp = if (side == "local") {
                        val opts = BitmapFactory.Options().apply { inSampleSize = if (entry.size > 4_000_000) 2 else 1 }
                        BitmapFactory.decodeFile(entry.path, opts)
                    } else {
                        val url = service.remoteClient.getPreviewUrl(entry.path)
                        OkHttpClient().newCall(Request.Builder().url(url).build()).execute().use { res ->
                            res.body?.bytes()?.let { b -> BitmapFactory.decodeByteArray(b, 0, b.size) }
                        }
                    }
                    bmp?.asImageBitmap()
                }.getOrNull()
            }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Column {
                Text(entry.name, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                if (idx >= 0) {
                    Text("${idx + 1} / ${previewable.size} • ${formatBytes(entry.size)}", fontSize = 11.sp)
                }
            }
        },
        text = {
            Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                if (imagePreview != null) {
                    Image(
                        bitmap = imagePreview!!,
                        contentDescription = entry.name,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(260.dp)
                            .clip(RoundedCornerShape(8.dp))
                    )
                    Spacer(Modifier.height(8.dp))
                } else if (textPreview != null) {
                    Text(textPreview!!, fontSize = 11.sp)
                } else {
                    Text("Size: ${formatBytes(entry.size)}", fontSize = 12.sp)
                    Text("Path: ${entry.path}", fontSize = 11.sp)
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Use Download / Send to transfer this ${entry.mimeCategory} file between Phone and PC.",
                        fontSize = 12.sp
                    )
                }
            }
        },
        dismissButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(enabled = hasPrev, onClick = { if (hasPrev) onSelectEntry(previewable[idx - 1]) }) {
                    Text("Prev")
                }
                TextButton(enabled = hasNext, onClick = { if (hasNext) onSelectEntry(previewable[idx + 1]) }) {
                    Text("Next")
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Close") }
        }
    )
}

@Composable
fun AnalyzerScreen(
    service: LinkExplorerService,
    state: ServiceUiState,
    localRoots: List<StorageRoot>,
    remoteRoots: List<StorageRoot>,
    palette: LinkPalette
) {
    val scope = rememberCoroutineScope()
    var targetSide by remember { mutableStateOf("local") }
    var reportJson by remember { mutableStateOf<org.json.JSONObject?>(null) }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    val roots = if (targetSide == "local") localRoots else remoteRoots
    val targetPath = roots.firstOrNull()?.path ?: ""

    fun runScan() {
        if (targetPath.isBlank()) return
        scope.launch {
            loading = true
            errorMsg = null
            runCatching {
                if (targetSide == "local") {
                    withContext(Dispatchers.IO) { service.fsService.analyzeStorage(targetPath) }
                } else {
                    service.remoteClient.analyzeStorage(targetPath)
                }
            }.onSuccess { reportJson = it }
                .onFailure { errorMsg = it.message }
            loading = false
        }
    }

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
                Text("Storage Analyzer & Duplicate Finder", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { targetSide = "local"; reportJson = null }) {
                        Text(if (targetSide == "local") "• This Phone" else "This Phone", fontSize = 12.sp)
                    }
                    OutlinedButton(
                        enabled = state.connectedPc != null,
                        onClick = { targetSide = "remote"; reportJson = null }
                    ) {
                        Text(if (targetSide == "remote") "• Connected PC" else "Connected PC", fontSize = 12.sp)
                    }
                }
                Button(
                    enabled = !loading && targetPath.isNotBlank(),
                    onClick = { runScan() },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent)
                ) {
                    Text(if (loading) "Scanning..." else "Analyze Storage & Find Duplicates")
                }
                errorMsg?.let { Text(it, color = palette.danger, fontSize = 12.sp) }
            }
        }

        reportJson?.let { rep ->
            item {
                val totalFiles = rep.optInt("totalFiles", 0)
                val totalBytes = rep.optLong("totalBytes", 0L)
                val cats = rep.optJSONArray("categories")
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.bgSurface)
                        .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text("Breakdown ($totalFiles files • ${formatBytes(totalBytes)})", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    if (cats != null) {
                        for (i in 0 until cats.length()) {
                            val c = cats.getJSONObject(i)
                            val catBytes = c.optLong("bytes", 0L)
                            val pct = if (totalBytes > 0) (catBytes.toFloat() / totalBytes.toFloat()).coerceIn(0f, 1f) else 0f
                            Text("${c.optString("category")}: ${c.optInt("count")} files (${formatBytes(catBytes)})", fontSize = 12.sp)
                            LinearProgressIndicator(progress = { pct }, modifier = Modifier.fillMaxWidth())
                        }
                    }
                }
            }

            item {
                val dups = rep.optJSONArray("duplicateGroups")
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(palette.bgSurface)
                        .border(1.dp, palette.border, RoundedCornerShape(10.dp))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text("Duplicate Groups (${dups?.length() ?: 0})", fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    if (dups == null || dups.length() == 0) {
                        Text("No duplicate files found.", color = palette.textSecondary, fontSize = 12.sp)
                    } else {
                        for (i in 0 until minOf(dups.length(), 15)) {
                            val grp = dups.getJSONObject(i)
                            val arr = grp.getJSONArray("paths")
                            val extra = (1 until arr.length()).map { arr.getString(it) }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    "${formatBytes(grp.optLong("size"))} × ${arr.length()} (${File(arr.getString(0)).name})",
                                    fontSize = 12.sp,
                                    modifier = Modifier.weight(1f)
                                )
                                TextButton(onClick = {
                                    scope.launch {
                                        if (targetSide == "local") withContext(Dispatchers.IO) { service.fsService.deleteEntries(extra) }
                                        else service.remoteClient.deletePaths(extra)
                                        runScan()
                                    }
                                }) {
                                    Text("Clean (${extra.size})", color = palette.danger, fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
