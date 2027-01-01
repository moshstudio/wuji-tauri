use super::http::{transfer_plan, validate_length, Transfer};
use super::utils::{map_to_header_map, normalize_url, set_collection_item_mtime};
use crate::download_manager::error::{Error, Result};
use crate::download_manager::task::{Category, TaskStatus};
use crate::download_manager::DownloadManager;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::fs;
use tokio::io::AsyncWriteExt;

pub(crate) fn get_temp_dir(save_path: &std::path::Path) -> Result<std::path::PathBuf> {
    // 这里的 save_path 对于合集任务通常是一个目录 (Comic/Music) 或者一个文件 (Book)
    // 我们统一在它的父目录下 (如果是文件) 或其内部 (如果是目录) 创建 .tmp_ 文件夹
    let (parent, folder_name) = if save_path.is_file() || save_path.to_string_lossy().contains('.')
    {
        (
            save_path
                .parent()
                .ok_or_else(|| Error::Other("无效的任务路径".into()))?,
            save_path.file_name().unwrap_or_default().to_string_lossy(),
        )
    } else {
        (
            save_path,
            save_path.file_name().unwrap_or_default().to_string_lossy(),
        )
    };

    Ok(parent.join(format!(".tmp_{}", folder_name)))
}

fn get_collection_item_filename(title: &str, category: &Category, index: u32) -> String {
    if title.is_empty() {
        return match category {
            Category::Music => format!("{:03}.mp3", index + 1),
            Category::Video => format!("{:03}.mp4", index + 1),
            _ => format!("{:05}.jpg", index + 1),
        };
    }

    let title_lower = title.to_lowercase();
    let has_ext = match category {
        Category::Music => [
            ".mp3", ".wav", ".flac", ".m4a", ".ogg", ".aac", ".mka", ".dsf", ".dff",
        ]
        .iter()
        .any(|ext| title_lower.ends_with(ext)),
        Category::Image | Category::Comic => [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"]
            .iter()
            .any(|ext| title_lower.ends_with(ext)),
        Category::Video => [
            ".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm", ".ts",
        ]
        .iter()
        .any(|ext| title_lower.ends_with(ext)),
        _ => title.contains('.'),
    };

    if !has_ext {
        match category {
            Category::Music => format!("{}.mp3", title),
            Category::Image | Category::Comic => format!("{}.jpg", title),
            Category::Video => format!("{}.mp4", title),
            Category::Book => {
                let sanitized_title =
                    title.replace(|c: char| !c.is_alphanumeric() && c != '_' && c != '-', "_");
                format!("{:04}.{}.txt", index + 1, sanitized_title)
            }
        }
    } else {
        title.to_string()
    }
}

fn item_path(root: &Path, category: &Category, index: u32, title: &str) -> Result<PathBuf> {
    let base = match category {
        Category::Book => return Ok(get_temp_dir(root)?.join(format!("{index:06}.chunk"))),
        Category::Comic if index >= 1_000_000 => get_temp_dir(root)?,
        _ => root.to_path_buf(),
    };
    let filename = get_collection_item_filename(title, category, index);
    if Path::new(&filename)
        .components()
        .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return Err(Error::PathError(filename));
    }
    Ok(base.join(filename))
}

async fn open_part(path: &Path) -> Result<(PathBuf, fs::File)> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).await?;
    }
    let part = path.with_file_name(format!(".{}.part", uuid::Uuid::new_v4()));
    let file = fs::File::create_new(&part).await?;
    Ok((part, file))
}

async fn commit_part(
    mut file: fs::File,
    part: &Path,
    path: &Path,
    expected: Option<u64>,
) -> Result<()> {
    file.flush().await?;
    validate_length(file.metadata().await?.len(), expected)?;
    drop(file);
    fs::rename(part, path).await?;
    Ok(())
}

async fn record_chunk<R: Runtime>(
    app: &AppHandle<R>,
    manager: &DownloadManager,
    id: &str,
    index: u32,
    added: u64,
    path: &Path,
) -> Result<()> {
    let mut inner = manager.lock().await;
    let now = std::time::Instant::now();
    let emit = inner
        .last_update_times
        .get(id)
        .is_none_or(|t| t.elapsed().as_millis() >= 500);
    let task = inner.get_task_mut(id).ok_or(Error::TaskStopped)?;
    if task.status != TaskStatus::Downloading {
        return Err(Error::TaskStopped);
    }
    if index < 1_000_000 && task.category != Category::Book {
        task.record_output(index, path);
    }
    task.chunk_progress.remove(&index);
    if index >= 1_000_000 || task.completed_chunks.insert(index) {
        task.downloaded_size += added;
    }
    // 高频的漫画图片与章节合并上报，暂停和收尾仍会立即保存。
    if emit || (index < 1_000_000 && task.category != Category::Book) {
        let snapshot = task.clone();
        inner.last_update_times.insert(id.to_owned(), now);
        inner.save_tasks();
        drop(inner);
        app.emit("download-progress", snapshot)?;
    }
    Ok(())
}

pub async fn append_collection_chunk<R: Runtime>(
    app: AppHandle<R>,
    manager: DownloadManager,
    task_id: String,
    index: u32,
    title: String,
    data: Option<Vec<u8>>,
    cache_file: Option<String>,
) -> Result<()> {
    let (path, category) = {
        let inner = manager.lock().await;
        let task = inner.tasks.get(&task_id).ok_or(Error::TaskStopped)?;
        if task.status != TaskStatus::Downloading {
            return Err(Error::TaskStopped);
        }
        (
            item_path(&task.save_path, &task.category, index, &title)?,
            task.category.clone(),
        )
    };
    if let Some(name) = cache_file {
        if category != Category::Music || data.is_some() {
            return Err(Error::Other("歌曲缓存参数无效".into()));
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).await?;
        }
        let source = app.path().app_cache_dir()?.join("song_cache");
        let bytes = super::http::copy_cached_song(&source, &name, &path).await?;
        set_collection_item_mtime(&path, index);
        return record_chunk(&app, &manager, &task_id, index, bytes, &path).await;
    }
    let data = data.ok_or_else(|| Error::Other("缺少分片数据".into()))?;
    let (part, mut file) = open_part(&path).await?;
    let result = async {
        file.write_all(&data).await?;
        commit_part(file, &part, &path, Some(data.len() as u64)).await
    }
    .await;
    if let Err(err) = result {
        let _ = fs::remove_file(&part).await;
        return Err(err);
    }
    set_collection_item_mtime(&path, index);
    record_chunk(&app, &manager, &task_id, index, data.len() as u64, &path).await
}

pub async fn download_remote_chunk<R: Runtime>(
    app: AppHandle<R>,
    manager: DownloadManager,
    task_id: String,
    index: u32,
    title: String,
    url: String,
    headers: std::collections::HashMap<String, String>,
) -> Result<()> {
    let (path, client) = {
        let inner = manager.lock().await;
        let task = inner.tasks.get(&task_id).ok_or(Error::TaskStopped)?;
        if task.status != TaskStatus::Downloading {
            return Err(Error::TaskStopped);
        }
        (
            item_path(&task.save_path, &task.category, index, &title)?,
            inner.shared_client.clone(),
        )
    };
    // 只复用已原子提交的文件，不把 .part 当成完整分片。
    if let Ok(meta) = fs::metadata(&path).await {
        if meta.is_file() && meta.len() > 0 {
            return record_chunk(&app, &manager, &task_id, index, meta.len(), &path).await;
        }
    }
    for attempt in 0..=3 {
        if attempt > 0 {
            tokio::time::sleep(std::time::Duration::from_secs(attempt)).await;
        }
        if !super::utils::is_task_downloading(&manager, &task_id).await {
            return Err(Error::TaskStopped);
        }
        let (part, mut file) = open_part(&path).await?;
        let mut received = 0;
        let result: Result<()> = async {
            let mut response = client
                .get(normalize_url(&url))
                .headers(map_to_header_map(&headers, Some(&url)))
                .send()
                .await?;
            let Transfer::Write { total, .. } = transfer_plan(
                response.status(),
                response
                    .headers()
                    .get(reqwest::header::CONTENT_RANGE)
                    .and_then(|h| h.to_str().ok()),
                response.content_length(),
                0,
                0,
            )?
            else {
                return Err(Error::Other("无效的下载响应".into()));
            };
            while let Some(chunk) = response.chunk().await? {
                file.write_all(&chunk).await?;
                let mut inner = manager.lock().await;
                let now = std::time::Instant::now();
                let emit = inner
                    .last_update_times
                    .get(&task_id)
                    .is_none_or(|t| t.elapsed().as_millis() >= 500);
                let task = inner.get_task_mut(&task_id).ok_or(Error::TaskStopped)?;
                if task.status != TaskStatus::Downloading {
                    return Err(Error::TaskStopped);
                }
                received += chunk.len() as u64;
                task.downloaded_size += chunk.len() as u64;
                if let Some(size) = total.filter(|n| *n > 0) {
                    task.chunk_progress
                        .insert(index, received as f64 / size as f64);
                }
                if emit {
                    let snapshot = task.clone();
                    inner.last_update_times.insert(task_id.clone(), now);
                    drop(inner);
                    let _ = app.emit("download-progress", snapshot);
                }
            }
            if !super::utils::is_task_downloading(&manager, &task_id).await {
                return Err(Error::TaskStopped);
            }
            commit_part(file, &part, &path, total).await
        }
        .await;
        match result {
            Ok(()) => {
                set_collection_item_mtime(&path, index);
                return record_chunk(&app, &manager, &task_id, index, 0, &path).await;
            }
            Err(err) => {
                let _ = fs::remove_file(&part).await;
                let mut inner = manager.lock().await;
                if let Some(task) = inner.get_task_mut(&task_id) {
                    task.downloaded_size = task.downloaded_size.saturating_sub(received);
                    task.chunk_progress.remove(&index);
                    if task.status != TaskStatus::Downloading {
                        inner.save_tasks();
                    }
                }
                if attempt == 3 || matches!(err, Error::TaskStopped | Error::Io(_)) {
                    return Err(err);
                }
                log::warn!("分片 {index} 下载失败: {err}");
            }
        }
    }
    unreachable!()
}

fn validate_collection(total: u32, completed: &std::collections::HashSet<u32>) -> Result<()> {
    if total == 0 {
        return Err(Error::Other("没有可下载的内容".into()));
    }
    let missing = (0..total).filter(|i| !completed.contains(i)).count();
    if missing > 0 {
        return Err(Error::Other(format!(
            "{missing}/{total} 项未完成，可继续下载"
        )));
    }
    Ok(())
}

async fn merge_book(root: &Path, temp: &Path, total: u32) -> Result<()> {
    let (part, mut out) = open_part(root).await?;
    let result = async {
        for i in 0..total {
            let bytes = fs::read(temp.join(format!("{i:06}.chunk"))).await?;
            validate_length(bytes.len() as u64, None)?;
            out.write_all(&bytes).await?;
            out.write_all(b"\n\n").await?;
        }
        commit_part(out, &part, root, None).await
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(part).await;
    }
    result
}

pub async fn finalize_collection_download<R: Runtime>(
    app: AppHandle<R>,
    manager: DownloadManager,
    task_id: String,
) -> Result<()> {
    log::info!("[Backend] finalize_collection_download: {}", task_id);

    let (save_path, category, total) = {
        let inner = manager.lock().await;
        let task = inner.tasks.get(&task_id).ok_or(Error::TaskStopped)?;
        if task.status != TaskStatus::Downloading {
            return Err(Error::TaskStopped);
        }
        validate_collection(task.total_chunks, &task.completed_chunks)?;
        (
            task.save_path.clone(),
            task.category.clone(),
            task.total_chunks,
        )
    };
    let temp_dir = get_temp_dir(&save_path)?;
    if category == Category::Book {
        merge_book(&save_path, &temp_dir, total).await?;
    }
    let mut inner = manager.lock().await;
    let task = inner.get_task_mut(&task_id).ok_or(Error::TaskStopped)?;
    if task.status != TaskStatus::Downloading {
        return Err(Error::TaskStopped);
    }
    validate_collection(task.total_chunks, &task.completed_chunks)?;
    task.status = TaskStatus::Completed;
    task.chunk_progress.clear();
    if task.total_size == 0 {
        task.total_size = task.downloaded_size;
    }
    let task_clone = task.clone();
    inner.save_tasks();
    inner.last_update_times.remove(&task_id);
    drop(inner);

    // 清理临时目录
    if matches!(category, Category::Book | Category::Comic) && temp_dir.exists() {
        let mut retry = 0;
        while retry < 3 {
            if let Ok(_) = fs::remove_dir_all(&temp_dir).await {
                log::info!("[Backend] Temp dir removed: {:?}", temp_dir);
                break;
            }
            log::warn!(
                "[Backend] Failed to remove temp dir, retrying... ({}/3)",
                retry + 1
            );
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            retry += 1;
        }
    }

    app.emit("download-progress", task_clone.clone())?;

    // 发送完成通知
    #[cfg(target_os = "android")]
    {
        let inner = manager.lock().await;
        inner.send_notification(&app, "下载已完成", &task_clone.title);
    }
    #[cfg(not(target_os = "android"))]
    app.emit(
        "showSuccessToast",
        format!("下载已完成: {}", task_clone.title),
    )
    .unwrap_or_default();

    log::info!("[Backend] Task {} finalized successfully", task_id);

    Ok(())
}

pub async fn package_to_cbz<R: Runtime>(
    _app: AppHandle<R>,
    manager: DownloadManager,
    task_id: String,
    subdir_name: String,
    expected_pages: Option<usize>,
) -> Result<()> {
    let (save_path, category) = {
        let inner = manager.lock().await;
        let task = inner
            .tasks
            .get(&task_id)
            .ok_or_else(|| Error::TaskNotFound(task_id.clone()))?;
        (task.save_path.clone(), task.category.clone())
    };

    if category != Category::Comic {
        return Err(Error::Other("只有漫画任务支持打包为 CBZ".into()));
    }

    if Path::new(&subdir_name).file_name().and_then(|s| s.to_str()) != Some(subdir_name.as_str()) {
        return Err(Error::PathError(subdir_name));
    }
    let temp_dir = get_temp_dir(&save_path)?;
    let src_dir = temp_dir.join(&subdir_name);
    let target_file = save_path.join(format!("{}.cbz", subdir_name));

    log::info!(
        "[Backend] Packaging CBZ: src={:?}, target={:?}",
        src_dir,
        target_file
    );

    if !src_dir.exists() {
        log::error!(
            "[Backend] Package failed: source directory {:?} does not exist",
            src_dir
        );
        return Err(Error::Other(format!("源目录 {} 不存在", subdir_name)));
    }

    // 确保目标文件的父目录存在
    if let Some(parent) = target_file.parent() {
        if !parent.exists() {
            log::info!("[Backend] Creating target parent directory: {:?}", parent);
            fs::create_dir_all(parent).await?;
        }
    }

    // 转换为阻塞任务进行压缩处理（因为 zip 库通常是同步的）
    tokio::task::spawn_blocking(move || -> Result<()> {
        use zip::write::SimpleFileOptions;

        let part = target_file.with_extension("cbz.part");
        let file = std::fs::File::create(&part)?;
        let mut zip = zip::ZipWriter::new(file);
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored); // 漫画通常不压缩以提高加载速度

        let mut paths = std::fs::read_dir(&src_dir)?.collect::<std::io::Result<Vec<_>>>()?;

        // 排序确保顺序正确
        paths.sort_by_key(|p| p.file_name());

        let mut count = 0;

        for entry in paths {
            let path = entry.path();
            if path.is_file() && path.extension().is_none_or(|ext| ext != "part") {
                let name = path.file_name().unwrap().to_string_lossy();
                log::info!("[Backend] Zipping file: {}", name);
                zip.start_file(name, options)?;
                let mut f = std::fs::File::open(path)?;
                let written = std::io::copy(&mut f, &mut zip)?;
                validate_length(written, None)?;
                count += 1;
            }
        }

        if count == 0 || expected_pages.is_some_and(|expected| expected != count) {
            return Err(Error::Other("漫画章节图片数量与预期不符".into()));
        }
        drop(zip.finish()?);
        std::fs::rename(&part, &target_file)?;
        log::info!("[Backend] CBZ created successfully: {:?}", target_file);

        // 打包成功后删除原始文件夹
        log::info!("[Backend] Removing source directory: {:?}", src_dir);
        let _ = std::fs::remove_dir_all(src_dir);

        Ok(())
    })
    .await
    .map_err(|e| {
        log::error!("[Backend] Zip Task Error: {}", e);
        Error::Other(e.to_string())
    })?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collection_requires_every_expected_index() {
        assert!(validate_collection(2, &[0, 2].into()).is_err());
        assert!(validate_collection(0, &Default::default()).is_err());
        assert!(validate_collection(2, &[0, 1].into()).is_ok());
    }

    #[tokio::test]
    async fn book_merge_preserves_existing_file_until_every_chapter_is_ready() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let book = root.join("book.txt");
        let temp = get_temp_dir(&book).unwrap();
        fs::create_dir_all(&temp).await.unwrap();
        fs::write(&book, b"old").await.unwrap();
        fs::write(temp.join("000001.chunk"), b"two").await.unwrap();
        assert!(merge_book(&book, &temp, 2).await.is_err());
        assert_eq!(fs::read(&book).await.unwrap(), b"old");
        fs::write(temp.join("000000.chunk"), b"one").await.unwrap();
        merge_book(&book, &temp, 2).await.unwrap();
        assert_eq!(
            fs::read(&book).await.unwrap(),
            b"one

two

"
        );
        fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn video_is_published_only_after_successful_write() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let path = item_path(&root, &Category::Video, 0, "episode").unwrap();
        assert_eq!(path, root.join("episode.mp4"));
        let (part, mut file) = open_part(&path).await.unwrap();
        file.write_all(b"short").await.unwrap();
        assert!(commit_part(file, &part, &path, Some(10)).await.is_err());
        assert!(!path.exists());
        let (part, mut file) = open_part(&path).await.unwrap();
        file.write_all(b"video").await.unwrap();
        commit_part(file, &part, &path, Some(5)).await.unwrap();
        assert_eq!(fs::read(path).await.unwrap(), b"video");
        assert!(!part.exists());
        fs::remove_dir_all(root).await.unwrap();
    }
}
