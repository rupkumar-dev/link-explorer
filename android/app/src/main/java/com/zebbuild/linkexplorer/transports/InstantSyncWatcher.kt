package com.zebbuild.linkexplorer.transports

import android.os.Build
import android.os.FileObserver
import com.zebbuild.linkexplorer.model.SyncRule
import com.zebbuild.linkexplorer.network.RemotePcClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.File
import java.util.concurrent.ConcurrentHashMap

class InstantSyncWatcher(
    private val remoteClient: RemotePcClient,
    private val onSynced: (String) -> Unit = {}
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val observers = mutableListOf<FileObserver>()
    private val pendingJobs = ConcurrentHashMap<String, Job>()

    @Synchronized
    fun updateRules(rules: List<SyncRule>) {
        stopAll()
        for (rule in rules) {
            if (!rule.enabled || rule.sourceSide != "local") continue
            val folder = File(rule.sourcePath)
            if (!folder.exists() || !folder.isDirectory) continue
            val obs = createObserver(folder, rule)
            obs.startWatching()
            observers.add(obs)
        }
    }

    @Synchronized
    fun stopAll() {
        observers.forEach { runCatching { it.stopWatching() } }
        observers.clear()
        pendingJobs.values.forEach { it.cancel() }
        pendingJobs.clear()
    }

    @Suppress("DEPRECATION")
    private fun createObserver(folder: File, rule: SyncRule): FileObserver {
        val mask = FileObserver.CLOSE_WRITE or FileObserver.MOVED_TO
        val handler: (Int, String?) -> Unit = { _, fileName ->
            if (!fileName.isNullOrBlank() &&
                !fileName.startsWith(".") &&
                !fileName.startsWith(".pending") &&
                !fileName.endsWith(".tmp")
            ) {
                val targetFile = File(folder, fileName)
                scheduleUpload(targetFile, rule.destPath)
            }
        }
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            object : FileObserver(folder, mask) {
                override fun onEvent(event: Int, path: String?) = handler(event, path)
            }
        } else {
            object : FileObserver(folder.absolutePath, mask) {
                override fun onEvent(event: Int, path: String?) = handler(event, path)
            }
        }
    }

    private fun scheduleUpload(file: File, remoteDestDir: String) {
        val key = file.absolutePath
        pendingJobs[key]?.cancel()
        pendingJobs[key] = scope.launch {
            delay(800L)
            pendingJobs.remove(key)
            if (remoteClient.endpoint != null && file.exists() && file.isFile && file.length() > 0L) {
                runCatching {
                    remoteClient.uploadFile(file, remoteDestDir)
                    onSynced(file.name)
                }
            }
        }
    }
}
