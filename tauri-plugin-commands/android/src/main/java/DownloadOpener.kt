package tauri.plugin.commands

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.DocumentsContract
import android.webkit.MimeTypeMap
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File

internal class DownloadOpener(private val activity: Activity) {
    private val storage = Environment.getExternalStorageDirectory().canonicalFile

    private fun isPrivateDownload(file: File): Boolean {
        val external = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
        return file.startsWith(File(activity.dataDir, "downloads").canonicalFile) ||
            (external != null && file.startsWith(external.canonicalFile))
    }

    fun open(target: File, openFile: Boolean) {
        val file = target.canonicalFile
        val isPublic = file.startsWith(File(storage, Environment.DIRECTORY_DOWNLOADS))
        require(isPublic || isPrivateDownload(file))

        if (openFile) {
            require(file.isFile && file.canRead())
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
            activity.startActivity(downloadFileIntent(uri, file.extension))
            return
        }

        require(file.isDirectory)
        if (isPublic) {
            try {
                activity.startActivity(downloadDirectoryIntent(file.relativeTo(storage).path))
                return
            } catch (_: ActivityNotFoundException) {
                // 部分系统未提供能浏览文档目录的文件管理器。
            } catch (_: SecurityException) {
                // 部分厂商限制第三方应用启动系统文件管理器。
            }
        }
        browseDirectory(file)
    }

    // 私有下载目录无法通过系统文档提供程序浏览，只向外部应用授权用户选中的单个文件。
    private fun browseDirectory(directory: File) {
        val entries = directory.listFiles()?.sortedBy { it.name } ?: error("无法读取目录")
        val names = entries.map { if (it.isDirectory) "${it.name}/" else it.name }
        val dialog = AlertDialog.Builder(activity)
            .setTitle(directory.name)
            .setNegativeButton("关闭", null)
        if (entries.isEmpty()) {
            dialog.setMessage("目录为空")
        } else {
            dialog.setItems(names.toTypedArray()) { _, index ->
                val entry = entries[index]
                try {
                    open(entry, !entry.isDirectory)
                } catch (_: Exception) {
                    Toast.makeText(activity, "无法打开所选项目", Toast.LENGTH_SHORT).show()
                }
            }
        }
        dialog.show()
    }
}

internal fun downloadFileIntent(uri: Uri, extension: String): Intent {
    val mime = when (val ext = extension.lowercase()) {
        "ts" -> "video/mp2t"
        "cbz" -> "application/vnd.comicbook+zip"
        "mka" -> "audio/x-matroska"
        "dsf", "dff" -> "audio/*"
        else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
    }
    return Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, mime)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
}

internal fun downloadDirectoryIntent(relativePath: String): Intent {
    val uri = DocumentsContract.buildDocumentUri(
        "com.android.externalstorage.documents", "primary:$relativePath"
    )
    return Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, DocumentsContract.Document.MIME_TYPE_DIR)
        // 避免系统文件管理器复用已离开目标目录的窗口。
        addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT or Intent.FLAG_ACTIVITY_MULTIPLE_TASK or
            Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS)
    }
}
