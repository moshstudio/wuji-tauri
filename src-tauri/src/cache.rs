use std::fs;
use std::io;
use std::path::Path;
use tauri::Manager;

#[derive(serde::Serialize)]
pub(crate) struct CacheUsage {
    music: Option<u64>,
    chapters: Option<u64>,
}

fn directory_size(root: &Path) -> io::Result<u64> {
    let mut stack = vec![root.to_path_buf()];
    let mut size = 0_u64;
    while let Some(path) = stack.pop() {
        let meta = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e),
        };
        if meta.is_symlink() {
            continue;
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            // Skip directory junctions as well as symbolic links.
            if meta.file_attributes() & 0x400 != 0 {
                continue;
            }
        }
        if meta.is_dir() {
            for entry in fs::read_dir(path)? {
                stack.push(entry?.path());
            }
        } else if meta.is_file() {
            size = size.saturating_add(meta.len());
        }
    }
    Ok(size)
}

fn measure(root: &Path) -> CacheUsage {
    CacheUsage {
        music: directory_size(&root.join("song_cache")).ok(),
        chapters: directory_size(&root.join("book_cache")).ok(),
    }
}

#[tauri::command]
pub(crate) async fn cache_usage(app: tauri::AppHandle) -> Result<CacheUsage, String> {
    let root = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || measure(&root))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_only_cache_files_in_each_category() -> io::Result<()> {
        let root = std::env::temp_dir().join(format!("wuji-usage-{}", std::process::id()));
        fs::create_dir(&root)?;
        assert_eq!(measure(&root).music, Some(0));
        fs::create_dir_all(root.join("book_cache/abc"))?;
        fs::create_dir(root.join("song_cache"))?;
        fs::write(root.join("book_cache/abc/page"), b"1234")?;
        fs::write(root.join("book_cache/books.json"), b"[]")?;
        fs::write(root.join("song_cache/track"), b"123")?;
        fs::write(root.join("download.mp4"), b"12345678")?;
        #[cfg(unix)]
        std::os::unix::fs::symlink(&root, root.join("song_cache/link"))?;
        let usage = measure(&root);
        fs::remove_dir_all(&root)?;
        assert_eq!(usage.music, Some(3));
        assert_eq!(usage.chapters, Some(6));
        Ok(())
    }
}
