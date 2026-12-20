package com.zebbuild.linkexplorer.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.media.ThumbnailUtils
import android.os.Build
import android.os.Environment
import android.os.StatFs
import android.util.Size
import com.zebbuild.linkexplorer.model.FileEntry
import com.zebbuild.linkexplorer.model.StorageRoot
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest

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

    fun analyzeStorage(rootPath: String, maxFiles: Int = 20000): JSONObject {
        val root = resolveSafePath(rootPath.ifBlank { getPrimaryStoragePath() })
        val categoryCounts = mutableMapOf<String, Int>()
        val categoryBytes = mutableMapOf<String, Long>()
        val allFiles = mutableListOf<Triple<File, String, Long>>()
        val sizeBuckets = mutableMapOf<Long, MutableList<File>>()

        val queue = ArrayDeque<Pair<File, Int>>()
        queue.add(root to 0)
        var totalFiles = 0
        var totalBytes = 0L
        var truncated = false

        while (queue.isNotEmpty()) {
            val (dir, depth) = queue.removeFirst()
            val children = dir.listFiles() ?: continue
            for (f in children) {
                if (totalFiles >= maxFiles) {
                    truncated = true
                    break
                }
                if (f.isDirectory) {
                    if (depth < 8 && !f.name.startsWith(".")) queue.add(f to (depth + 1))
                } else if (f.isFile) {
                    val sz = f.length()
                    totalFiles++
                    totalBytes += sz
                    val cat = classifyMime(false, if (f.extension.isEmpty()) "" else ".${f.extension}")
                    categoryCounts[cat] = (categoryCounts[cat] ?: 0) + 1
                    categoryBytes[cat] = (categoryBytes[cat] ?: 0L) + sz
                    allFiles.add(Triple(f, cat, sz))
                    if (sz in 1L..(128L * 1024L * 1024L)) {
                        sizeBuckets.getOrPut(sz) { mutableListOf() }.add(f)
                    }
                }
            }
            if (truncated) break
        }

        val catsArr = JSONArray()
        for ((cat, bytes) in categoryBytes.entries.sortedByDescending { it.value }) {
            catsArr.put(JSONObject().apply {
                put("category", cat)
                put("count", categoryCounts[cat] ?: 0)
                put("bytes", bytes)
            })
        }

        val largestArr = JSONArray()
        for ((f, cat, sz) in allFiles.sortedByDescending { it.third }.take(25)) {
            largestArr.put(JSONObject().apply {
                put("name", f.name)
                put("path", f.canonicalPath)
                put("size", sz)
                put("category", cat)
            })
        }

        val dupsArr = JSONArray()
        for ((sz, list) in sizeBuckets) {
            if (list.size < 2) continue
            val byHash = mutableMapOf<String, MutableList<String>>()
            for (f in list) {
                val h = runCatching { sha256(f) }.getOrNull() ?: continue
                byHash.getOrPut(h) { mutableListOf() }.add(f.canonicalPath)
            }
            for ((hash, paths) in byHash) {
                if (paths.size >= 2) {
                    dupsArr.put(JSONObject().apply {
                        put("hash", hash)
                        put("size", sz)
                        put("paths", JSONArray(paths))
                    })
                }
            }
        }

        return JSONObject().apply {
            put("rootPath", root.canonicalPath)
            put("totalFiles", totalFiles)
            put("totalBytes", totalBytes)
            put("truncated", truncated)
            put("categories", catsArr)
            put("largestFiles", largestArr)
            put("duplicateGroups", dupsArr)
        }
    }

    private fun sha256(file: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { fis ->
            val buf = ByteArray(32768)
            while (true) {
                val n = fis.read(buf)
                if (n <= 0) break
                md.update(buf, 0, n)
            }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    fun getOrCreateThumbnail(filePath: String, maxSize: Int = 240): File? {
        val target = resolveSafePath(filePath)
        if (!target.exists() || target.isDirectory) return null
        val category = classifyMime(false, target.extension.let { if (it.isEmpty()) "" else ".$it" })
        if (category != "image" && category != "video") return null

        val thumbsDir = File(context.cacheDir, "thumbs").apply { mkdirs() }
        val keyBytes = MessageDigest.getInstance("SHA-1")
            .digest("${target.canonicalPath}|${target.lastModified()}|$maxSize".toByteArray())
        val key = keyBytes.joinToString("") { "%02x".format(it) }
        val cachedFile = File(thumbsDir, "$key.jpg")
        if (cachedFile.exists() && cachedFile.length() > 0L) return cachedFile

        val bmp: Bitmap = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                if (category == "video") {
                    ThumbnailUtils.createVideoThumbnail(target, Size(maxSize, maxSize), null)
                } else {
                    ThumbnailUtils.createImageThumbnail(target, Size(maxSize, maxSize), null)
                }
            } else {
                if (category == "video") {
                    val mmr = MediaMetadataRetriever()
                    try {
                        mmr.setDataSource(target.absolutePath)
                        mmr.frameAtTime
                    } finally {
                        mmr.release()
                    }
                } else {
                    val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeFile(target.absolutePath, opts)
                    var sample = 1
                    while (opts.outWidth / sample > maxSize * 2 || opts.outHeight / sample > maxSize * 2) {
                        sample *= 2
                    }
                    BitmapFactory.decodeFile(
                        target.absolutePath,
                        BitmapFactory.Options().apply { inSampleSize = sample }
                    )
                }
            }
        } catch (_: Exception) {
            null
        } ?: return null

        return try {
            FileOutputStream(cachedFile).use { fos ->
                bmp.compress(Bitmap.CompressFormat.JPEG, 80, fos)
            }
            bmp.recycle()
            cachedFile
        } catch (_: Exception) {
            null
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
