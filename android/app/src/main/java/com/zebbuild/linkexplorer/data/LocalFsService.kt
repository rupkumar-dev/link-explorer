package com.zebbuild.linkexplorer.data

import android.content.Context
import android.os.Build
import android.os.Environment
import android.os.StatFs
import com.zebbuild.linkexplorer.model.FileEntry
import com.zebbuild.linkexplorer.model.StorageRoot
import java.io.File

class LocalFsService(private val context: Context) {

    fun hasFullStoragePermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            true
        }
    }

    fun getPrimaryStoragePath(): String {
        val ext = Environment.getExternalStorageDirectory()
        return if (ext != null && ext.exists() && ext.canRead()) {
            ext.absolutePath
        } else {
            (context.getExternalFilesDir(null) ?: context.filesDir).absolutePath
        }
    }

    fun getStorageRoots(): List<StorageRoot> {
        val roots = mutableListOf<StorageRoot>()
        val primary = Environment.getExternalStorageDirectory()
        if (primary != null && primary.exists()) {
            val stats = safeStatFs(primary.absolutePath)
            roots.add(
                StorageRoot(
                    id = "internal",
                    label = "Internal Storage",
                    path = primary.absolutePath,
                    kind = "internal",
                    totalBytes = stats.first,
                    freeBytes = stats.second
                )
            )
            val quickFolders = listOf(
                "Downloads" to Environment.DIRECTORY_DOWNLOADS,
                "DCIM / Camera" to Environment.DIRECTORY_DCIM,
                "Pictures" to Environment.DIRECTORY_PICTURES,
                "Documents" to Environment.DIRECTORY_DOCUMENTS,
                "Movies" to Environment.DIRECTORY_MOVIES,
                "Music" to Environment.DIRECTORY_MUSIC
            )
            for ((label, dirName) in quickFolders) {
                val f = File(primary, dirName)
                if (f.exists() && f.isDirectory) {
                    roots.add(
                        StorageRoot(
                            id = "quick-${dirName.lowercase()}",
                            label = label,
                            path = f.absolutePath,
                            kind = "quick"
                        )
                    )
                }
            }
        }

        // Detect removable SD cards via external files dirs
        val extDirs = context.getExternalFilesDirs(null)
        extDirs.drop(1).forEachIndexed { idx, appDir ->
            if (appDir != null) {
                val rootPath = appDir.absolutePath.substringBefore("/Android/data")
                val f = File(rootPath)
                if (f.exists() && f.canRead()) {
                    val stats = safeStatFs(f.absolutePath)
                    roots.add(
                        StorageRoot(
                            id = "sdcard-$idx",
                            label = "SD Card ${idx + 1}",
                            path = f.absolutePath,
                            kind = "sdcard",
                            totalBytes = stats.first,
                            freeBytes = stats.second
                        )
                    )
                }
            }
        }

        val appSandbox = context.getExternalFilesDir(null) ?: context.filesDir
        roots.add(
            StorageRoot(
                id = "app-files",
                label = "App Received Files",
                path = appSandbox.absolutePath,
                kind = "quick"
            )
        )
        return roots
    }

    fun resolveSafePath(requestedPath: String): File {
        require(!requestedPath.contains('\u0000')) { "Invalid path" }
        val canonical = File(requestedPath).canonicalFile
        val allowedBases = mutableListOf(
            (context.filesDir).canonicalPath,
            (context.getExternalFilesDir(null) ?: context.filesDir).canonicalPath
        )
        Environment.getExternalStorageDirectory()?.let { allowedBases.add(it.canonicalPath) }
        context.getExternalFilesDirs(null).filterNotNull().forEach {
            val base = it.absolutePath.substringBefore("/Android/data")
            allowedBases.add(File(base).canonicalPath)
        }
        val ok = allowedBases.any { base ->
            canonical.path == base || canonical.path.startsWith("$base/")
        }
        if (!ok) {
            throw SecurityException("Path outside allowed storage roots: ${canonical.path}")
        }
        return canonical
    }

    fun listDirectory(
        dirPath: String,
        sort: String = "name",
        order: String = "asc",
        showHidden: Boolean = false
    ): Triple<String, String?, List<FileEntry>> {
        val target = resolveSafePath(dirPath.ifBlank { getPrimaryStoragePath() })
        val children = target.listFiles() ?: emptyArray()
        val entries = children.mapNotNull { file ->
            if (!showHidden && file.name.startsWith(".")) return@mapNotNull null
            toFileEntry(file)
        }.toMutableList()

        val mul = if (order == "desc") -1 else 1
        entries.sortWith { a, b ->
            if (a.isDir != b.isDir) {
                if (a.isDir) -1 else 1
            } else {
                val cmp = when (sort) {
                    "size" -> a.size.compareTo(b.size)
                    "mtime" -> a.mtimeMs.compareTo(b.mtimeMs)
                    "type" -> a.ext.compareTo(b.ext, ignoreCase = true).let {
                        if (it != 0) it else a.name.compareTo(b.name, ignoreCase = true)
                    }
                    else -> a.name.compareTo(b.name, ignoreCase = true)
                }
                cmp * mul
            }
        }

        val primaryRoot = Environment.getExternalStorageDirectory()?.canonicalPath ?: "/"
        val parentPath = if (target.canonicalPath == primaryRoot || target.parentFile == null) {
            null
        } else {
            target.parentFile?.canonicalPath
        }
        return Triple(target.canonicalPath, parentPath, entries)
    }

    fun searchDirectory(rootPath: String, query: String, limit: Int = 120): List<FileEntry> {
        val needle = query.trim().lowercase()
        if (needle.isEmpty()) return emptyList()
        val root = resolveSafePath(rootPath.ifBlank { getPrimaryStoragePath() })
        val results = mutableListOf<FileEntry>()
        val queue = ArrayDeque<Pair<File, Int>>()
        queue.add(root to 0)

        while (queue.isNotEmpty() && results.size < limit) {
            val (dir, depth) = queue.removeFirst()
            val files = dir.listFiles() ?: continue
            for (f in files) {
                if (results.size >= limit) break
                if (f.name.lowercase().contains(needle)) {
                    results.add(toFileEntry(f))
                }
                if (f.isDirectory && depth < 6 && !f.name.startsWith(".")) {
                    queue.add(f to (depth + 1))
                }
            }
        }
        return results
    }

    fun makeDirectory(dirPath: String): String {
        val target = resolveSafePath(dirPath)
        if (!target.exists() && !target.mkdirs()) {
            throw IllegalStateException("Failed to create folder: ${target.path}")
        }
        return target.canonicalPath
    }

    fun renameEntry(fromPath: String, toPath: String): String {
        val src = resolveSafePath(fromPath)
        val dst = resolveSafePath(toPath)
        if (!src.renameTo(dst)) {
            throw IllegalStateException("Failed to rename ${src.name}")
        }
        return dst.canonicalPath
    }

    fun copyOrMove(sources: List<String>, destDir: String, move: Boolean): List<String> {
        val dstFolder = resolveSafePath(destDir)
        dstFolder.mkdirs()
        val created = mutableListOf<String>()
        for (s in sources) {
            val src = resolveSafePath(s)
            val target = resolveSafePath(File(dstFolder, src.name).path)
            if (src.canonicalPath == target.canonicalPath) continue
            if (move) {
                if (!src.renameTo(target)) {
                    src.copyRecursively(target, overwrite = true)
                    src.deleteRecursively()
                }
            } else {
                src.copyRecursively(target, overwrite = true)
            }
            created.add(target.canonicalPath)
        }
        return created
    }

    fun deleteEntries(paths: List<String>) {
        val protected = Environment.getExternalStorageDirectory()?.canonicalPath
        for (p in paths) {
            val target = resolveSafePath(p)
            if (target.canonicalPath == protected || target.canonicalPath == "/") {
                throw SecurityException("Refusing to delete storage root")
            }
            target.deleteRecursively()
        }
    }

    fun toFileEntry(file: File): FileEntry {
        val isDir = file.isDirectory
        val ext = if (isDir) "" else file.extension.let { if (it.isEmpty()) "" else ".$it" }
        return FileEntry(
            name = file.name,
            path = file.canonicalPath,
            isDir = isDir,
            size = if (isDir) 0L else file.length(),
            mtimeMs = file.lastModified(),
            ext = ext,
            mimeCategory = classifyMime(isDir, ext),
            hidden = file.name.startsWith(".")
        )
    }

    private fun safeStatFs(path: String): Pair<Long, Long> {
        return try {
            val s = StatFs(path)
            s.totalBytes to s.availableBytes
        } catch (_: Exception) {
            0L to 0L
        }
    }

    companion object {
        private val IMAGES = setOf(".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".heic")
        private val VIDEOS = setOf(".mp4", ".mkv", ".webm", ".mov", ".avi", ".3gp")
        private val AUDIOS = setOf(".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac")
        private val TEXTS = setOf(".txt", ".md", ".json", ".xml", ".csv", ".log", ".kt", ".js", ".ts", ".py", ".html")
        private val ARCHIVES = setOf(".zip", ".rar", ".7z", ".tar", ".gz")

        fun classifyMime(isDir: Boolean, ext: String): String {
            if (isDir) return "folder"
            return when (ext.lowercase()) {
                in IMAGES -> "image"
                in VIDEOS -> "video"
                in AUDIOS -> "audio"
                ".pdf" -> "pdf"
                in TEXTS -> "text"
                in ARCHIVES -> "archive"
                else -> "other"
            }
        }

        fun getMimeType(fileName: String): String {
            val ext = fileName.substringAfterLast('.', "").lowercase()
            return when (ext) {
                "jpg", "jpeg" -> "image/jpeg"
                "png" -> "image/png"
                "gif" -> "image/gif"
                "webp" -> "image/webp"
                "mp4" -> "video/mp4"
                "webm" -> "video/webm"
                "mkv" -> "video/x-matroska"
                "mp3" -> "audio/mpeg"
                "wav" -> "audio/wav"
                "m4a" -> "audio/mp4"
                "pdf" -> "application/pdf"
                "json" -> "application/json"
                "txt", "md", "log" -> "text/plain; charset=utf-8"
                else -> "application/octet-stream"
            }
        }
    }
}
