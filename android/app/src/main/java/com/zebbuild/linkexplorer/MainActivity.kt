package com.zebbuild.linkexplorer

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.IBinder
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Brightness4
import androidx.compose.material.icons.filled.Brightness7
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderCopy
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.PieChart
import androidx.compose.material.icons.filled.SettingsEthernet
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.filled.Wifi
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.zebbuild.linkexplorer.model.FileEntry
import com.zebbuild.linkexplorer.model.StorageRoot
import com.zebbuild.linkexplorer.model.TransportType
import com.zebbuild.linkexplorer.transports.LinkExplorerService
import com.zebbuild.linkexplorer.ui.AnalyzerScreen
import com.zebbuild.linkexplorer.ui.ConnectionsScreen
import com.zebbuild.linkexplorer.ui.ContinuityScreen
import com.zebbuild.linkexplorer.ui.ExplorerPane
import com.zebbuild.linkexplorer.ui.FilePreviewDialog
import com.zebbuild.linkexplorer.ui.LinkExplorerTheme
import com.zebbuild.linkexplorer.ui.SyncScreen
import com.zebbuild.linkexplorer.ui.TransfersScreen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File

class MainActivity : ComponentActivity() {
    private var serviceRef by mutableStateOf<LinkExplorerService?>(null)
    private var hasAllFilesAccess by mutableStateOf(false)
    private var resumeNonce by mutableIntStateOf(0)
    private var bound = false

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
            val svc = (binder as LinkExplorerService.LocalBinder).getService()
            serviceRef = svc
            bound = true
            handleIncomingShareIntent(intent)
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            serviceRef = null
            bound = false
        }
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        serviceRef?.refreshSnapshot()
    }

    private val screenMirrorLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            serviceRef?.startScreenMirror(result.resultCode, result.data!!)
            Toast.makeText(this, "Screen Mirror stream started", Toast.LENGTH_SHORT).show()
        }
    }

    private val qrLauncher = registerForActivityResult(ScanContract()) { result ->
        val raw = result.contents ?: return@registerForActivityResult
        val svc = serviceRef ?: return@registerForActivityResult
        try {
            val obj = JSONObject(raw)
            if (obj.optString("protocol") == "linkexplorer-v1") {
                val host = obj.getString("host")
                val port = obj.optInt("port", 47471)
                val pin = obj.optString("pin")
                kotlinx.coroutines.MainScope().launch {
                    val res = svc.connectToDevice(host, port, pin, TransportType.LAN)
                    Toast.makeText(
                        this@MainActivity,
                        res.fold(
                            onSuccess = { "Paired with ${it.deviceName}" },
                            onFailure = { it.message ?: "QR Pairing failed" }
                        ),
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
        } catch (_: Exception) {
            Toast.makeText(this, "Invalid LinkExplorer QR code", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        hasAllFilesAccess = checkAllFilesAccess()
        val svcIntent = Intent(this, LinkExplorerService::class.java)
        ContextCompat.startForegroundService(this, svcIntent)
        bindService(svcIntent, connection, Context.BIND_AUTO_CREATE)
        requestRuntimePermissions()

        setContent {
            val svc = serviceRef
            if (svc == null) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Text("Starting LinkExplorer...")
                }
            } else {
                LinkExplorerApp(
                    service = svc,
                    hasAllFilesAccess = hasAllFilesAccess,
                    externalRefreshNonce = resumeNonce,
                    onLaunchQr = {
                        val opts = ScanOptions().apply {
                            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                            setPrompt("Scan QR code shown on LinkExplorer Windows PC")
                            setBeepEnabled(false)
                        }
                        qrLauncher.launch(opts)
                    },
                    onRequestPermissions = {
                        requestRuntimePermissions()
                        requestAllFilesAccess()
                    },
                    onRequestAllFilesAccess = { requestAllFilesAccess() },
                    onStartScreenMirror = {
                        val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                        screenMirrorLauncher.launch(mgr.createScreenCaptureIntent())
                    }
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        val next = checkAllFilesAccess()
        if (next != hasAllFilesAccess) {
            hasAllFilesAccess = next
        }
        resumeNonce++
    }

    private fun checkAllFilesAccess(): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager() else true

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingShareIntent(intent)
    }

    override fun onDestroy() {
        if (bound) {
            unbindService(connection)
            bound = false
        }
        super.onDestroy()
    }

    private fun handleIncomingShareIntent(intent: Intent?) {
        val svc = serviceRef ?: return
        val action = intent?.action ?: return
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return
        val ep = svc.remoteClient.endpoint ?: run {
            Toast.makeText(this, "Connect a PC first to send shared files.", Toast.LENGTH_LONG).show()
            return
        }
        val uris = if (action == Intent.ACTION_SEND) {
            listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
        } else {
            intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) ?: emptyList()
        }
        if (uris.isEmpty()) return

        kotlinx.coroutines.MainScope().launch(Dispatchers.IO) {
            val roots = runCatching { svc.remoteClient.getRoots() }.getOrNull()
            val dest = roots?.firstOrNull { it.label == "Downloads" }?.path ?: roots?.firstOrNull()?.path ?: return@launch
            for (uri in uris) {
                val temp = File(cacheDir, "share_${System.currentTimeMillis()}")
                contentResolver.openInputStream(uri)?.use { input ->
                    temp.outputStream().use { out -> input.copyTo(out) }
                }
                if (temp.exists()) {
                    svc.remoteClient.uploadFile(temp, dest)
                    temp.delete()
                }
            }
            withContext(Dispatchers.Main) {
                Toast.makeText(this@MainActivity, "Sent ${uris.size} shared file(s) to ${ep.deviceName}", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun requestRuntimePermissions() {
        val perms = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
            perms.add(Manifest.permission.NEARBY_WIFI_DEVICES)
        } else {
            perms.add(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            perms.add(Manifest.permission.BLUETOOTH_SCAN)
            perms.add(Manifest.permission.BLUETOOTH_ADVERTISE)
            perms.add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.S_V2) {
            perms.add(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        perms.add(Manifest.permission.CAMERA)
        permissionLauncher.launch(perms.toTypedArray())
    }

    private fun requestAllFilesAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
            val intent = Intent(
                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                Uri.parse("package:$packageName")
            )
            startActivity(intent)
        }
    }
}

@Composable
private fun LinkExplorerApp(
    service: LinkExplorerService,
    hasAllFilesAccess: Boolean,
    externalRefreshNonce: Int,
    onLaunchQr: () -> Unit,
    onRequestPermissions: () -> Unit,
    onRequestAllFilesAccess: () -> Unit,
    onStartScreenMirror: () -> Unit
) {
    val state by service.state.collectAsState()
    val scope = rememberCoroutineScope()
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val isWideScreen = LocalConfiguration.current.screenWidthDp >= 720

    var activeSection by remember { mutableStateOf("explorer") } // explorer | connections | transfers | sync | continuity
    var explorerSubPane by remember { mutableStateOf("phone") } // phone | pc | split
    var localRoots by remember { mutableStateOf<List<StorageRoot>>(emptyList()) }
    var remoteRoots by remember { mutableStateOf<List<StorageRoot>>(emptyList()) }
    var localPath by remember { mutableStateOf(service.fsService.getPrimaryStoragePath()) }
    var remotePath by remember { mutableStateOf("") }
    var refreshNonce by remember { mutableIntStateOf(0) }
    var previewTarget by remember { mutableStateOf<Triple<FileEntry, String, List<FileEntry>>?>(null) }

    LaunchedEffect(externalRefreshNonce, hasAllFilesAccess) {
        localRoots = withContext(Dispatchers.IO) { service.fsService.getStorageRoots() }
        if (localRoots.isNotEmpty() && localPath.isBlank()) localPath = localRoots.first().path
        refreshNonce++
    }

    LaunchedEffect(state.connectedPc) {
        if (state.connectedPc != null) {
            remoteRoots = runCatching { service.remoteClient.getRoots() }.getOrDefault(emptyList())
            if (remotePath.isBlank() && remoteRoots.isNotEmpty()) {
                remotePath = remoteRoots.first().path
            }
        } else {
            remoteRoots = emptyList()
        }
    }

    LinkExplorerTheme(darkTheme = state.settings.darkTheme) { palette ->
        ModalNavigationDrawer(
            drawerState = drawerState,
            drawerContent = {
                ModalDrawerSheet(drawerContainerColor = palette.bgSurface) {
                    Text(
                        "LinkExplorer",
                        fontWeight = FontWeight.Bold,
                        fontSize = 18.sp,
                        modifier = Modifier.padding(16.dp)
                    )
                    NavigationDrawerItem(
                        label = { Text("File Explorer") },
                        selected = activeSection == "explorer",
                        onClick = { activeSection = "explorer"; scope.launch { drawerState.close() } },
                        icon = { Icon(Icons.Default.FolderCopy, null) }
                    )
                    NavigationDrawerItem(
                        label = { Text("Connections (${state.discoveredDevices.size})") },
                        selected = activeSection == "connections",
                        onClick = { activeSection = "connections"; scope.launch { drawerState.close() } },
                        icon = { Icon(Icons.Default.Wifi, null) }
                    )
                    NavigationDrawerItem(
                        label = { Text("Transfer Queue (${state.transfers.size})") },
                        selected = activeSection == "transfers",
                        onClick = { activeSection = "transfers"; scope.launch { drawerState.close() } },
                        icon = { Icon(Icons.Default.SwapHoriz, null) }
                    )
                    NavigationDrawerItem(
                        label = { Text("Auto Folder Sync") },
                        selected = activeSection == "sync",
                        onClick = { activeSection = "sync"; scope.launch { drawerState.close() } },
                        icon = { Icon(Icons.Default.Sync, null) }
                    )
                    NavigationDrawerItem(
                        label = { Text("Clipboard & PC Controls") },
                        selected = activeSection == "continuity",
                        onClick = { activeSection = "continuity"; scope.launch { drawerState.close() } },
                        icon = { Icon(Icons.Default.SettingsEthernet, null) }
                    )
                    NavigationDrawerItem(
                        label = { Text("Storage Analyzer") },
                        selected = activeSection == "analyzer",
                        onClick = { activeSection = "analyzer"; scope.launch { drawerState.close() } },
                        icon = { Icon(Icons.Default.PieChart, null) }
                    )
                }
            }
        ) {
            Surface(modifier = Modifier.fillMaxSize(), color = palette.bgBase) {
                Column(modifier = Modifier.fillMaxSize()) {
                    // Unified Top Bar (Matches Windows Topbar)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(palette.bgSurface)
                            .border(1.dp, palette.border)
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(onClick = { scope.launch { drawerState.open() } }) {
                                Icon(Icons.Default.Menu, "Menu")
                            }
                            Text("LinkExplorer", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        }

                        // Connection Status Pill
                        val pc = state.connectedPc
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(palette.bgElevated)
                                .border(1.dp, palette.border, RoundedCornerShape(999.dp))
                                .clickable { activeSection = "connections" }
                                .padding(horizontal = 10.dp, vertical = 5.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(if (pc != null) palette.success else palette.textSecondary)
                            )
                            Text(
                                if (pc != null) "${pc.deviceName} • ${pc.transport.label}" else "Tap to Connect PC",
                                fontSize = 11.sp
                            )
                        }

                        IconButton(onClick = { service.updateSettings { it.copy(darkTheme = !it.darkTheme) } }) {
                            Icon(
                                if (state.settings.darkTheme) Icons.Default.Brightness7 else Icons.Default.Brightness4,
                                "Theme"
                            )
                        }
                    }

                    if (!hasAllFilesAccess) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(palette.accentSoft)
                                .clickable(onClick = onRequestAllFilesAccess)
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                "Enable All Files Access to browse phone folders & SD card",
                                fontSize = 12.sp,
                                color = palette.accent,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier.weight(1f)
                            )
                            Text("Allow", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = palette.accent)
                        }
                    }

                    // Phone / PC / Split Switcher when in Explorer (Matches PC Only / Phone Only / Split View)
                    if (activeSection == "explorer") {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(palette.bgElevated)
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            PaneTabChip(
                                label = "This Phone",
                                icon = { Icon(Icons.Default.PhoneAndroid, null, modifier = Modifier.size(15.dp)) },
                                selected = explorerSubPane == "phone",
                                palette = palette,
                                onClick = { explorerSubPane = "phone" },
                                modifier = Modifier.weight(1f)
                            )
                            PaneTabChip(
                                label = state.connectedPc?.deviceName ?: "PC Drives",
                                icon = { Icon(Icons.Default.Computer, null, modifier = Modifier.size(15.dp)) },
                                selected = explorerSubPane == "pc",
                                palette = palette,
                                onClick = { explorerSubPane = "pc" },
                                modifier = Modifier.weight(1f)
                            )
                            if (isWideScreen) {
                                PaneTabChip(
                                    label = "Split",
                                    icon = { Icon(Icons.Default.Folder, null, modifier = Modifier.size(15.dp)) },
                                    selected = explorerSubPane == "split",
                                    palette = palette,
                                    onClick = { explorerSubPane = "split" },
                                    modifier = Modifier.weight(0.7f)
                                )
                            }
                        }
                    }

                    // Main Content
                    Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                        when (activeSection) {
                            "explorer" -> {
                                val showPhone = explorerSubPane == "phone" || explorerSubPane == "split"
                                val showPc = explorerSubPane == "pc" || explorerSubPane == "split"
                                Row(modifier = Modifier.fillMaxSize()) {
                                    if (showPhone) {
                                        ExplorerPane(
                                            side = "local",
                                            title = "This Phone (Android)",
                                            connected = true,
                                            currentPath = localPath,
                                            roots = localRoots,
                                            otherSidePath = if (state.connectedPc != null) remotePath else "",
                                            fsService = service.fsService,
                                            remoteClient = service.remoteClient,
                                            palette = palette,
                                            refreshNonce = refreshNonce,
                                            onPathChange = { localPath = it },
                                            onTransferToOther = { entries ->
                                                for (e in entries.filter { !it.isDir }) {
                                                    service.remoteClient.uploadFile(File(e.path), remotePath)
                                                }
                                                refreshNonce++
                                            },
                                            onPreview = { entry, side, list -> previewTarget = Triple(entry, side, list) },
                                            modifier = Modifier.weight(1f)
                                        )
                                    }
                                    if (showPc) {
                                        ExplorerPane(
                                            side = "remote",
                                            title = state.connectedPc?.let { "PC (${it.deviceName})" } ?: "PC (Disconnected)",
                                            connected = state.connectedPc != null,
                                            currentPath = remotePath,
                                            roots = remoteRoots,
                                            otherSidePath = localPath,
                                            fsService = service.fsService,
                                            remoteClient = service.remoteClient,
                                            palette = palette,
                                            refreshNonce = refreshNonce,
                                            onPathChange = { remotePath = it },
                                            onTransferToOther = { entries ->
                                                val destDir = File(localPath)
                                                for (e in entries.filter { !it.isDir }) {
                                                    service.remoteClient.downloadFile(e.path, destDir, e.name, e.size)
                                                }
                                                refreshNonce++
                                            },
                                            onPreview = { entry, side, list -> previewTarget = Triple(entry, side, list) },
                                            modifier = Modifier.weight(1f)
                                        )
                                    }
                                }
                            }

                            "connections" -> ConnectionsScreen(
                                service = service,
                                state = state,
                                palette = palette,
                                onLaunchQrScanner = onLaunchQr,
                                onRequestPermissions = onRequestPermissions
                            )

                            "transfers" -> TransfersScreen(
                                transfers = state.transfers,
                                service = service,
                                palette = palette
                            )

                            "sync" -> SyncScreen(service = service, palette = palette)
                            "continuity" -> ContinuityScreen(
                                service = service,
                                state = state,
                                palette = palette,
                                onStartScreenMirror = onStartScreenMirror
                            )
                            "analyzer" -> AnalyzerScreen(
                                service = service,
                                state = state,
                                localRoots = localRoots,
                                remoteRoots = remoteRoots,
                                palette = palette
                            )
                        }
                    }
                }
            }
        }
    }

    previewTarget?.let { (entry, side, list) ->
        FilePreviewDialog(
            entry = entry,
            entries = list,
            side = side,
            service = service,
            onSelectEntry = { next -> previewTarget = Triple(next, side, list) },
            onDismiss = { previewTarget = null }
        )
    }
}

@Composable
private fun PaneTabChip(
    label: String,
    icon: @Composable () -> Unit,
    selected: Boolean,
    palette: com.zebbuild.linkexplorer.ui.LinkPalette,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) palette.accentSoft else palette.bgSurface)
            .border(1.dp, if (selected) palette.accent else palette.border, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center
    ) {
        icon()
        Spacer(Modifier.width(6.dp))
        Text(
            label,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            color = if (selected) palette.accent else palette.textPrimary
        )
    }
}
