package com.zebbuild.linkexplorer.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Archive
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.AudioFile
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.DriveFileRenameOutline
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.InsertDriveFile
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.TableRows
import androidx.compose.material.icons.filled.VideoFile
import androidx.compose.material.icons.filled.ViewList
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.zebbuild.linkexplorer.data.LocalFsService
import com.zebbuild.linkexplorer.model.FileEntry
import com.zebbuild.linkexplorer.model.StorageRoot
import com.zebbuild.linkexplorer.model.formatBytes
import com.zebbuild.linkexplorer.network.RemotePcClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ExplorerPane(
    side: String, // "local" | "remote"
    title: String,
    connected: Boolean,
    currentPath: String,
    roots: List<StorageRoot>,
    otherSidePath: String,
    fsService: LocalFsService,
    remoteClient: RemotePcClient,
    palette: LinkPalette,
    refreshNonce: Int,
    onPathChange: (String) -> Unit,
    onTransferToOther: suspend (List<FileEntry>) -> Unit,
    onPreview: (FileEntry, String, List<FileEntry>) -> Unit,
    modifier: Modifier = Modifier
) {
    val scope = rememberCoroutineScope()
    var entries by remember { mutableStateOf<List<FileEntry>>(emptyList()) }
    var parentPath by remember { mutableStateOf<String?>(null) }
    val history = remember { mutableStateListOf<String>() }
    var selectedPaths by remember { mutableStateOf<Set<String>>(emptySet()) }
    var viewMode by remember { mutableStateOf("details") } // details | grid | compact
    var searchQuery by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var showNewFolderDialog by remember { mutableStateOf(false) }
    var showRenameDialog by remember { mutableStateOf<FileEntry?>(null) }
    var showDeleteConfirm by remember { mutableStateOf(false) }

    suspend fun reload(targetPath: String, pushHistory: Boolean = false) {
        if (side == "remote" && !connected) {
            entries = emptyList()
            errorMsg = null
            return
        }
        loading = true
        errorMsg = null
        try {
            val (resolved, parent, list) = if (side == "local") {
                withContext(Dispatchers.IO) {
                    fsService.listDirectory(targetPath)
                }
            } else {
                remoteClient.listDirectory(targetPath)
            }
            entries = list
            parentPath = parent
            selectedPaths = emptySet()
            if (resolved != currentPath) onPathChange(resolved)
            if (pushHistory && history.lastOrNull() != resolved) {
                history.add(resolved)
            } else if (history.isEmpty()) {
                history.add(resolved)
            }
        } catch (e: Exception) {
            errorMsg = e.message ?: "Failed to open folder"
        } finally {
            loading = false
        }
    }

    LaunchedEffect(currentPath, connected, refreshNonce, roots.size) {
        val target = currentPath.ifBlank { roots.firstOrNull()?.path ?: "" }
        if (target.isNotBlank() || side == "local") {
            reload(target, false)
        }
    }

    val selectedEntries = entries.filter { selectedPaths.contains(it.path) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(palette.bgBase)
    ) {
        // Header Bar (Matches Windows ExplorerPane)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(palette.bgSurface)
                .border(1.dp, palette.border)
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(title, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = palette.textPrimary)
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    IconButton(onClick = { viewMode = "details" }, modifier = Modifier.size(32.dp)) {
                        Icon(
                            Icons.Default.TableRows,
                            "Details",
                            tint = if (viewMode == "details") palette.accent else palette.textSecondary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    IconButton(onClick = { viewMode = "grid" }, modifier = Modifier.size(32.dp)) {
                        Icon(
                            Icons.Default.GridView,
                            "Grid",
                            tint = if (viewMode == "grid") palette.accent else palette.textSecondary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    IconButton(onClick = { viewMode = "compact" }, modifier = Modifier.size(32.dp)) {
                        Icon(
                            Icons.Default.ViewList,
                            "Compact",
                            tint = if (viewMode == "compact") palette.accent else palette.textSecondary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }

            // Navigation & Breadcrumb row
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                IconButton(
                    enabled = history.size > 1,
                    onClick = {
                        if (history.size > 1) {
                            history.removeAt(history.lastIndex)
                            val prev = history.last()
                            onPathChange(prev)
                            scope.launch { reload(prev, false) }
                        }
                    },
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", modifier = Modifier.size(18.dp))
                }
                IconButton(
                    enabled = parentPath != null,
                    onClick = {
                        parentPath?.let { p ->
                            onPathChange(p)
                            scope.launch { reload(p, true) }
                        }
                    },
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(Icons.Default.ArrowUpward, "Up", modifier = Modifier.size(18.dp))
                }
                IconButton(
                    onClick = { scope.launch { reload(currentPath, false) } },
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(Icons.Default.Refresh, "Refresh", modifier = Modifier.size(18.dp))
                }

                Row(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(6.dp))
                        .background(palette.bgBase)
                        .border(1.dp, palette.border, RoundedCornerShape(6.dp))
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    val segs = currentPath.split('/', '\\').filter { it.isNotEmpty() }
                    if (segs.isEmpty()) {
                        Text("/", color = palette.textSecondary, fontSize = 12.sp)
                    } else {
                        segs.forEachIndexed { idx, seg ->
                            if (idx > 0) Text(" / ", color = palette.textSecondary, fontSize = 12.sp)
                            Text(
                                seg,
                                color = palette.textPrimary,
                                fontSize = 12.sp,
                                modifier = Modifier.combinedClickable(onClick = {
                                    val target = if (currentPath.contains("\\")) {
                                        val p = segs.take(idx + 1)
                                        if (p.size == 1 && p[0].endsWith(":")) "${p[0]}\\" else p.joinToString("\\")
                                    } else {
                                        "/" + segs.take(idx + 1).joinToString("/")
                                    }
                                    onPathChange(target)
                                    scope.launch { reload(target, true) }
                                })
                            )
                        }
                    }
                }
            }

            // Root Quick Chips
            if (roots.isNotEmpty()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    roots.forEach { r ->
                        val active = currentPath == r.path
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(if (active) palette.accentSoft else palette.bgElevated)
                                .border(1.dp, if (active) palette.accent else palette.border, RoundedCornerShape(6.dp))
                                .combinedClickable(onClick = {
                                    onPathChange(r.path)
                                    scope.launch { reload(r.path, true) }
                                })
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                        ) {
                            Text(
                                r.label,
                                fontSize = 11.sp,
                                color = if (active) palette.accent else palette.textPrimary
                            )
                        }
                    }
                }
            }

            // Search + Action Bar
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = { searchQuery = it },
                    placeholder = { Text("Search...", fontSize = 12.sp) },
                    singleLine = true,
                    modifier = Modifier
                        .weight(1f)
                        .height(48.dp)
                )
                IconButton(
                    onClick = {
                        scope.launch {
                            if (searchQuery.isBlank()) {
                                reload(currentPath, false)
                            } else {
                                loading = true
                                try {
                                    entries = if (side == "local") {
                                        withContext(Dispatchers.IO) {
                                            fsService.searchDirectory(currentPath, searchQuery)
                                        }
                                    } else {
                                        remoteClient.searchDirectory(currentPath, searchQuery)
                                    }
                                } catch (e: Exception) {
                                    errorMsg = e.message
                                } finally {
                                    loading = false
                                }
                            }
                        }
                    }
                ) {
                    Icon(Icons.Default.Search, "Search")
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Button(
                    enabled = selectedEntries.isNotEmpty() && otherSidePath.isNotBlank(),
                    onClick = { scope.launch { onTransferToOther(selectedEntries) } },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    modifier = Modifier.height(34.dp)
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, null, modifier = Modifier.size(14.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(
                        if (side == "local") "Send to PC (${selectedEntries.size})" else "Download (${selectedEntries.size})",
                        fontSize = 12.sp
                    )
                }
                IconButton(
                    enabled = side == "local" || connected,
                    onClick = { showNewFolderDialog = true },
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(Icons.Default.CreateNewFolder, "New Folder", modifier = Modifier.size(18.dp))
                }
                IconButton(
                    enabled = selectedEntries.size == 1,
                    onClick = { showRenameDialog = selectedEntries.firstOrNull() },
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(Icons.Default.DriveFileRenameOutline, "Rename", modifier = Modifier.size(18.dp))
                }
                IconButton(
                    enabled = selectedEntries.isNotEmpty(),
                    onClick = { showDeleteConfirm = true },
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(Icons.Default.Delete, "Delete", tint = palette.danger, modifier = Modifier.size(18.dp))
                }
                IconButton(
                    onClick = {
                        selectedPaths = if (selectedPaths.size == entries.size) emptySet()
                        else entries.map { it.path }.toSet()
                    },
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(Icons.Default.CheckBox, "Select All", modifier = Modifier.size(18.dp))
                }
            }
        }

        // File Content Area
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when {
                errorMsg != null -> {
                    Text(
                        errorMsg!!,
                        color = palette.warning,
                        modifier = Modifier.padding(16.dp)
                    )
                }
                side == "remote" && !connected -> {
                    Text(
                        "PC not connected. Open Connections tab to connect via USB Cable, LAN Wi-Fi, BLE, Wi-Fi Direct, or Manual IP.",
                        color = palette.textSecondary,
                        modifier = Modifier.padding(16.dp)
                    )
                }
                loading -> {
                    Text("Loading...", color = palette.textSecondary, modifier = Modifier.padding(16.dp))
                }
                entries.isEmpty() -> {
                    Text("Folder is empty.", color = palette.textSecondary, modifier = Modifier.padding(16.dp))
                }
                viewMode == "grid" -> {
                    LazyVerticalGrid(
                        columns = GridCells.Adaptive(minSize = 110.dp),
                        modifier = Modifier.fillMaxSize().padding(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(entries, key = { it.path }) { entry ->
                            val isSel = selectedPaths.contains(entry.path)
                            Column(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (isSel) palette.accentSoft else palette.bgSurface)
                                    .border(1.dp, if (isSel) palette.accent else palette.border, RoundedCornerShape(8.dp))
                                    .combinedClickable(
                                        onClick = {
                                            if (selectedPaths.isNotEmpty()) {
                                                selectedPaths = if (isSel) selectedPaths - entry.path else selectedPaths + entry.path
                                            } else if (entry.isDir) {
                                                onPathChange(entry.path)
                                                scope.launch { reload(entry.path, true) }
                                            } else {
                                                onPreview(entry, side, entries)
                                            }
                                        },
                                        onLongClick = {
                                            selectedPaths = if (isSel) selectedPaths - entry.path else selectedPaths + entry.path
                                        }
                                    )
                                    .padding(10.dp),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                EntryThumb(entry, side, fsService, remoteClient)
                                Spacer(Modifier.height(6.dp))
                                Text(entry.name, maxLines = 2, overflow = TextOverflow.Ellipsis, fontSize = 12.sp)
                                Text(
                                    if (entry.isDir) "Folder" else formatBytes(entry.size),
                                    fontSize = 10.sp,
                                    color = palette.textSecondary
                                )
                            }
                        }
                    }
                }
                else -> {
                    val sdf = remember { SimpleDateFormat("dd MMM yyyy HH:mm", Locale.getDefault()) }
                    LazyColumn(modifier = Modifier.fillMaxSize()) {
                        items(entries, key = { it.path }) { entry ->
                            val isSel = selectedPaths.contains(entry.path)
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(if (isSel) palette.accentSoft else Color.Transparent)
                                    .combinedClickable(
                                        onClick = {
                                            if (selectedPaths.isNotEmpty()) {
                                                selectedPaths = if (isSel) selectedPaths - entry.path else selectedPaths + entry.path
                                            } else if (entry.isDir) {
                                                onPathChange(entry.path)
                                                scope.launch { reload(entry.path, true) }
                                            } else {
                                                onPreview(entry, side, entries)
                                            }
                                        },
                                        onLongClick = {
                                            selectedPaths = if (isSel) selectedPaths - entry.path else selectedPaths + entry.path
                                        }
                                    )
                                    .padding(horizontal = 12.dp, vertical = if (viewMode == "compact") 6.dp else 10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                EntryIcon(entry, 22.dp)
                                Spacer(Modifier.width(10.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(entry.name, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 13.sp)
                                    if (viewMode == "details") {
                                        Text(
                                            "${if (entry.isDir) "Folder" else formatBytes(entry.size)} • ${sdf.format(Date(entry.mtimeMs))}",
                                            fontSize = 11.sp,
                                            color = palette.textSecondary
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Footer
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(palette.bgSurface)
                .border(1.dp, palette.border)
                .padding(horizontal = 12.dp, vertical = 5.dp),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text("${entries.size} item(s) • ${selectedPaths.size} selected", fontSize = 11.sp, color = palette.textSecondary)
            Text("Long-press to multi-select", fontSize = 11.sp, color = palette.textSecondary)
        }
    }

    if (showNewFolderDialog) {
        var folderName by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showNewFolderDialog = false },
            title = { Text("Create New Folder") },
            text = {
                OutlinedTextField(
                    value = folderName,
                    onValueChange = { folderName = it },
                    label = { Text("Folder name") },
                    singleLine = true
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    val clean = folderName.trim()
                    showNewFolderDialog = false
                    if (clean.isNotEmpty()) {
                        scope.launch {
                            val sep = if (currentPath.contains("\\")) "\\" else "/"
                            val base = if (currentPath.endsWith(sep)) currentPath else "$currentPath$sep"
                            if (side == "local") withContext(Dispatchers.IO) { fsService.makeDirectory("$base$clean") }
                            else remoteClient.mkdir("$base$clean")
                            reload(currentPath, false)
                        }
                    }
                }) { Text("Create") }
            },
            dismissButton = {
                TextButton(onClick = { showNewFolderDialog = false }) { Text("Cancel") }
            }
        )
    }

    showRenameDialog?.let { target ->
        var nextName by remember { mutableStateOf(target.name) }
        AlertDialog(
            onDismissRequest = { showRenameDialog = null },
            title = { Text("Rename") },
            text = {
                OutlinedTextField(
                    value = nextName,
                    onValueChange = { nextName = it },
                    singleLine = true
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    val clean = nextName.trim()
                    showRenameDialog = null
                    if (clean.isNotEmpty() && clean != target.name) {
                        scope.launch {
                            val sep = if (target.path.contains("\\")) "\\" else "/"
                            val parent = target.path.substringBeforeLast(sep)
                            val newPath = "$parent$sep$clean"
                            if (side == "local") withContext(Dispatchers.IO) { fsService.renameEntry(target.path, newPath) }
                            else remoteClient.rename(target.path, newPath)
                            reload(currentPath, false)
                        }
                    }
                }) { Text("Rename") }
            },
            dismissButton = {
                TextButton(onClick = { showRenameDialog = null }) { Text("Cancel") }
            }
        )
    }

    if (showDeleteConfirm) {
        AlertDialog(
            onDismissRequest = { showDeleteConfirm = false },
            title = { Text("Delete ${selectedEntries.size} item(s)?") },
            text = { Text("This action cannot be undone.") },
            confirmButton = {
                TextButton(onClick = {
                    showDeleteConfirm = false
                    scope.launch {
                        val targets = selectedEntries.map { it.path }
                        if (side == "local") withContext(Dispatchers.IO) { fsService.deleteEntries(targets) }
                        else remoteClient.deletePaths(targets)
                        reload(currentPath, false)
                    }
                }) { Text("Delete", color = palette.danger) }
            },
            dismissButton = {
                TextButton(onClick = { showDeleteConfirm = false }) { Text("Cancel") }
            }
        )
    }
}

private val androidThumbCache = LruCache<String, ImageBitmap>(120)
private val thumbHttp = OkHttpClient()

@Composable
private fun EntryThumb(
    entry: FileEntry,
    side: String,
    fsService: LocalFsService,
    remoteClient: RemotePcClient
) {
    val isMedia = !entry.isDir && (entry.mimeCategory == "image" || entry.mimeCategory == "video")
    val key = "$side:${entry.path}:${entry.mtimeMs}"
    var bitmap by remember(key) { mutableStateOf(if (isMedia) androidThumbCache.get(key) else null) }

    LaunchedEffect(key) {
        if (!isMedia || bitmap != null) return@LaunchedEffect
        val loaded = withContext(Dispatchers.IO) {
            runCatching {
                val bmp = if (side == "local") {
                    fsService.getOrCreateThumbnail(entry.path, 240)?.let {
                        BitmapFactory.decodeFile(it.absolutePath)
                    }
                } else {
                    val url = remoteClient.getThumbnailUrl(entry.path, 240)
                    thumbHttp.newCall(Request.Builder().url(url).build()).execute().use { res ->
                        if (res.isSuccessful) {
                            res.body?.bytes()?.let { bytes -> BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }
                        } else null
                    }
                }
                bmp?.asImageBitmap()
            }.getOrNull()
        }
        if (loaded != null) {
            androidThumbCache.put(key, loaded)
            bitmap = loaded
        }
    }

    if (bitmap != null) {
        Image(
            bitmap = bitmap!!,
            contentDescription = entry.name,
            contentScale = ContentScale.Crop,
            modifier = Modifier
                .size(width = 84.dp, height = 64.dp)
                .clip(RoundedCornerShape(6.dp))
        )
    } else {
        EntryIcon(entry, 32.dp)
    }
}

@Composable
private fun EntryIcon(entry: FileEntry, size: androidx.compose.ui.unit.Dp) {
    val (icon, tint) = when {
        entry.isDir -> Icons.Default.Folder to Color(0xFFF59E0B)
        entry.mimeCategory == "image" -> Icons.Default.Image to Color(0xFF38BDF8)
        entry.mimeCategory == "video" -> Icons.Default.VideoFile to Color(0xFFA855F7)
        entry.mimeCategory == "audio" -> Icons.Default.AudioFile to Color(0xFF10B981)
        entry.mimeCategory == "pdf" || entry.mimeCategory == "text" -> Icons.Default.Description to Color(0xFF60A5FA)
        entry.mimeCategory == "archive" -> Icons.Default.Archive to Color(0xFFFB923C)
        else -> Icons.Default.InsertDriveFile to Color(0xFF94A3B8)
    }
    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(size))
}
