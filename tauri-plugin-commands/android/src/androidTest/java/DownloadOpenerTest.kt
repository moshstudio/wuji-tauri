package tauri.plugin.commands

import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import org.junit.Assert.assertEquals
import org.junit.Test

class DownloadOpenerTest {
    @Test
    fun viewFileGrantsOnlyReadAccessAndUsesMediaType() {
        val uri = Uri.parse("content://example.fileprovider/downloads/test.mp4")
        val intent = downloadFileIntent(uri, "MP4")
        assertEquals(Intent.ACTION_VIEW, intent.action)
        assertEquals(uri, intent.data)
        assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, intent.flags)
        assertEquals("video/mp4", intent.type)
        assertEquals("video/mp2t", downloadFileIntent(uri, "ts").type)
        assertEquals("application/vnd.comicbook+zip", downloadFileIntent(uri, "cbz").type)
    }

    @Test
    fun viewDirectoryPreservesNestedNamesAsOneDocumentId() {
        for (path in listOf("Download", "Download/合集 #1/第 2 集 + 50%")) {
            val intent = downloadDirectoryIntent(path)
            assertEquals(Intent.ACTION_VIEW, intent.action)
            val newWindow = Intent.FLAG_ACTIVITY_NEW_DOCUMENT or Intent.FLAG_ACTIVITY_MULTIPLE_TASK
            assertEquals(newWindow, intent.flags and newWindow)
            assertEquals(DocumentsContract.Document.MIME_TYPE_DIR, intent.type)
            assertEquals("com.android.externalstorage.documents", intent.data?.authority)
            assertEquals("primary:$path", DocumentsContract.getDocumentId(intent.data!!))
        }
    }
}
