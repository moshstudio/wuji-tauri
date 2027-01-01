use super::destination::available_path;
use crate::download_manager::task::{Category, DownloadTask, TaskStatus};
use crate::download_manager::{
    error::{Error, Result},
    DownloadManager,
};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

#[tauri::command]
pub async fn get_tasks(manager: State<'_, DownloadManager>) -> Result<Vec<DownloadTask>> {
    let inner = manager.lock().await;
    Ok(inner.tasks.values().cloned().collect())
}

#[tauri::command]
pub async fn get_download_dir(manager: State<'_, DownloadManager>) -> Result<String> {
    let inner = manager.lock().await;
    Ok(inner.downloads_dir.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn set_download_dir(manager: State<'_, DownloadManager>, path: String) -> Result<()> {
    let mut inner = manager.lock().await;
    inner.set_download_dir(std::path::PathBuf::from(path))
}

#[tauri::command]
pub async fn add_task<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    id: String,
    source_id: String,
    title: String,
    url: String,
    save_path: String,
    category: Category,
    headers: std::collections::HashMap<String, String>,
    extra: std::collections::HashMap<String, String>,
    total_chunks: u32,
    reset: Option<bool>,
) -> Result<()> {
    let mut inner = manager.lock().await;

    if save_path.trim().is_empty() || std::path::Path::new(&save_path).file_name().is_none() {
        return Err(Error::PathError(save_path));
    }
    // 如果是相对路径，解析到默认下载目录
    let mut final_path = std::path::PathBuf::from(&save_path);
    if final_path.is_relative() {
        final_path = inner.downloads_dir.join(&save_path);
    }

    if reset.unwrap_or(false) {
        if inner.tasks.get(&id).is_some_and(|task| {
            task.source_id != source_id
                || matches!(task.status, TaskStatus::Pending | TaskStatus::Downloading)
        }) || inner
            .active_workers
            .get(&id)
            .is_some_and(|worker| !worker.is_finished())
        {
            return Err(Error::Other("任务状态已变化，请在下载管理中查看".into()));
        }
        let directory = category != Category::Book
            && extra
                .get("taskKind")
                .is_some_and(|kind| kind == "collection");
        final_path = available_path(
            &final_path,
            directory,
            inner
                .tasks
                .values()
                .filter(|task| task.id != id)
                .map(|task| task.save_path.as_path()),
        )?;
    }

    if let Some(task) = inner.get_task_mut(&id) {
        log::info!(
            "Updating existing task: {} (total_chunks: {}, reset: {:?})",
            id,
            total_chunks,
            reset
        );

        if reset.unwrap_or(false) {
            task.status = TaskStatus::Pending;
            task.downloaded_size = 0;
            task.total_size = 0;
            task.http_validator = None;
            task.completed_chunks.clear();
            task.chunk_files.clear();
            task.chunk_progress.clear();
        }
        task.title = title;
        task.url = url;
        task.save_path = final_path;
        task.category = category;
        task.headers = headers;
        task.extra = extra;
        if reset.unwrap_or(false) || total_chunks > 0 {
            task.total_chunks = total_chunks;
        }

        let task_clone = task.clone();
        inner.save_tasks();
        let _ = app.emit("download-progress", task_clone);
    } else {
        log::info!("Creating new task: {} (title: {})", id, title);

        let mut task = DownloadTask::new(
            id, source_id, title, url, final_path, category, headers, extra,
        );
        task.total_chunks = total_chunks;
        inner.add_task(task);
    }
    Ok(())
}

#[tauri::command]
pub async fn append_collection_chunk<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    task_id: String,
    index: u32,
    title: String,
    data: Option<Vec<u8>>,
    cache_file: Option<String>,
) -> Result<()> {
    crate::download_manager::engine::append_collection_chunk(
        app,
        manager.inner().clone(),
        task_id,
        index,
        title,
        data,
        cache_file,
    )
    .await
}

#[tauri::command]
pub async fn download_remote_chunk<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    task_id: String,
    index: u32,
    title: String,
    url: String,
    headers: std::collections::HashMap<String, String>,
) -> Result<()> {
    log::info!(
        "Invoking download_remote_chunk for task: {}, index: {}, url: {}",
        task_id,
        index,
        url
    );
    crate::download_manager::engine::download_remote_chunk(
        app,
        manager.inner().clone(),
        task_id,
        index,
        title,
        url,
        headers,
    )
    .await
}

#[tauri::command]
pub async fn finalize_collection_download<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    task_id: String,
) -> Result<()> {
    crate::download_manager::engine::finalize_collection_download(
        app,
        manager.inner().clone(),
        task_id,
    )
    .await
}

#[tauri::command]
pub async fn package_to_cbz<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    task_id: String,
    subdir_name: String,
    expected_pages: Option<usize>,
) -> Result<()> {
    crate::download_manager::engine::package_to_cbz(
        app,
        manager.inner().clone(),
        task_id,
        subdir_name,
        expected_pages,
    )
    .await
}

#[tauri::command]
pub async fn download_m3u8_chunk<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    task_id: String,
    index: u32,
    url: String,
    save_path: String,
    headers: std::collections::HashMap<String, String>,
) -> Result<()> {
    log::info!(
        "[Backend] download_m3u8_chunk: {} (index: {})",
        task_id,
        index
    );

    let manager_clone = manager.inner().clone();
    let app_clone = app.clone();
    let task_id_clone = task_id.clone();

    let (tx, rx) = tokio::sync::oneshot::channel();

    let handle = tokio::spawn(async move {
        let res = crate::download_manager::engine::m3u8::download_m3u8_to_path(
            app_clone,
            manager_clone,
            task_id_clone,
            url,
            headers,
            std::path::PathBuf::from(save_path),
            true, // is_collection_chunk
            index,
        )
        .await;
        let _ = tx.send(res);
    });

    {
        let mut inner = manager.lock().await;
        // 使用任务ID + 索引作为唯一标识，防止覆盖其他分片的句柄
        let worker_key = format!("{}_chunk_{}", task_id, index);
        inner.active_workers.insert(worker_key, handle);
    }

    // 等待 oneshot channel 的结果
    let res = rx
        .await
        .map_err(|_| Error::Other("下载任务被中断或发生崩溃".into()))?;

    // 清理活跃状态
    {
        let mut inner = manager.lock().await;
        let worker_key = format!("{}_chunk_{}", task_id, index);
        inner.active_workers.remove(&worker_key);
    }

    res
}

#[tauri::command]
pub async fn update_task_downloaded_size<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    id: String,
    size: u64,
) -> Result<()> {
    let mut inner = manager.lock().await;
    if let Some(task) = inner.get_task_mut(&id) {
        task.downloaded_size += size;
        let task_clone = task.clone();
        inner.save_tasks();
        let _ = app.emit("download-progress", task_clone);
    }
    Ok(())
}

#[tauri::command]
pub async fn mark_chunk_completed<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    task_id: String,
    index: u32,
    filename: String,
) -> Result<()> {
    let mut inner = manager.lock().await;
    if let Some(task) = inner.get_task_mut(&task_id) {
        if task.status != TaskStatus::Downloading {
            return Err(Error::TaskStopped);
        }
        task.record_output(index, std::path::Path::new(&filename));
        if task.completed_chunks.insert(index) {
            let task_clone = task.clone();
            inner.save_tasks();
            let _ = app.emit("download-progress", task_clone);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn pause_task<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    id: String,
) -> Result<()> {
    let mut inner = manager.lock().await;

    inner.stop_task_workers(&id);

    inner.update_task_status(&id, TaskStatus::Paused)?;
    if let Some(task) = inner.tasks.get(&id) {
        let _ = app.emit("download-progress", task.clone());
    }
    Ok(())
}

#[tauri::command]
pub async fn resume_task<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    id: String,
) -> Result<()> {
    log::info!("Resume command received for task: {}", id);
    let mut inner = manager.lock().await;
    if inner
        .active_workers
        .get(&id)
        .is_some_and(|h| !h.is_finished())
    {
        return Ok(());
    }
    inner.active_workers.remove(&id);
    let task = inner
        .get_task_mut(&id)
        .ok_or_else(|| Error::TaskNotFound(id.clone()))?;
    let collection = task.is_collection();
    if collection {
        if task.category == Category::Book {
            let dir = super::engine::collection::get_temp_dir(&task.save_path)?;
            task.completed_chunks.retain(|i| {
                dir.join(format!("{i:06}.chunk"))
                    .metadata()
                    .is_ok_and(|m| m.len() > 0)
            });
        } else {
            task.verify_outputs();
        }
    } else if task.category == Category::Music {
        // 兼容旧版把已缓存的单曲标记成一个分片的任务。
        task.total_chunks = 0;
    }
    let m3u8 = task.is_hls();
    inner.update_task_status(&id, TaskStatus::Downloading)?;
    if let Some(task) = inner.tasks.get(&id) {
        let _ = app.emit("download-progress", task);
    }
    if !collection {
        let state = manager.inner().clone();
        let worker_id = id.clone();
        let handle = tokio::spawn(async move {
            if m3u8 {
                let _ = super::engine::start_m3u8_download(app, state, worker_id).await;
            } else {
                let _ = super::engine::start_http_download(app, state, worker_id).await;
            }
        });
        inner.active_workers.insert(id, handle);
    }
    Ok(())
}

#[tauri::command]
pub async fn remove_task<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    id: String,
    delete_file: bool,
) -> Result<()> {
    let task = {
        let mut inner = manager.lock().await;
        inner.remove_task(&id)
    };

    if let Some(task) = task {
        // 1. 清理临时文件夹 (.tmp_ 开头的)
        let temp_dir = if let Some(parent) = task.save_path.parent() {
            let file_name = task
                .save_path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy();
            parent.join(format!(".tmp_{}", file_name))
        } else {
            app.path().app_data_dir().unwrap().join("temp").join(&id)
        };

        if temp_dir.exists() {
            let _ = std::fs::remove_dir_all(temp_dir);
        }

        // 2. 如果用户要求删除物理文件
        if delete_file {
            if task.save_path.exists() {
                if task.save_path.is_dir() {
                    let _ = std::fs::remove_dir_all(&task.save_path);
                } else {
                    let _ = std::fs::remove_file(&task.save_path);
                }
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn mark_task_error<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    id: String,
    error: String,
) -> Result<()> {
    let mut inner = manager.lock().await;
    if inner
        .tasks
        .get(&id)
        .is_none_or(|t| t.status == TaskStatus::Completed)
    {
        return Ok(());
    }
    inner.update_task_status(&id, TaskStatus::Error(error))?;
    if let Some(task) = inner.tasks.get(&id) {
        let _ = app.emit("download-progress", task.clone());
    }
    Ok(())
}

fn is_media_file(path: &std::path::Path) -> bool {
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "mp4"
            | "mkv"
            | "avi"
            | "mov"
            | "wmv"
            | "flv"
            | "webm"
            | "ts"
            | "mp3"
            | "wav"
            | "flac"
            | "m4a"
            | "ogg"
            | "aac"
            | "mka"
            | "dsf"
            | "dff"
            | "jpg"
            | "jpeg"
            | "png"
            | "webp"
            | "gif"
            | "bmp"
            | "txt"
            | "cbz"
    )
}

fn downloaded_file(path: std::path::PathBuf) -> Result<std::path::PathBuf> {
    if path.is_dir() {
        // 单集任务使用独立目录，绝不在多个成品之间猜测。
        let mut files = std::fs::read_dir(&path)?
            .filter_map(|entry| entry.ok().map(|e| e.path()))
            .filter(|p| is_media_file(p) && p.is_file() && !p.is_symlink());
        if let (Some(file), None) = (files.next(), files.next()) {
            return Ok(file);
        }
    } else if is_media_file(&path) && path.is_file() && !path.is_symlink() {
        return Ok(path);
    }
    Err(Error::Other("找不到唯一的成品文件，请打开目录查看".into()))
}

#[tauri::command]
pub async fn show_in_folder<R: Runtime>(
    app: AppHandle<R>,
    manager: State<'_, DownloadManager>,
    id: String,
    open_file: Option<bool>,
) -> Result<()> {
    let open_file = open_file.unwrap_or(false);
    let path = {
        let inner = manager.lock().await;
        let task = inner
            .tasks
            .get(&id)
            .ok_or_else(|| Error::TaskNotFound(id.clone()))?;
        if open_file && task.status != TaskStatus::Completed {
            return Err(Error::Other("任务尚未完成".into()));
        }
        task.save_path.clone()
    };
    let target = if open_file {
        downloaded_file(path)?
    } else if path.is_dir() {
        path
    } else {
        path.parent()
            .filter(|dir| dir.is_dir())
            .ok_or_else(|| Error::Other("文件夹尚不存在".into()))?
            .to_path_buf()
    };
    #[cfg(target_os = "android")]
    {
        use tauri_plugin_commands::CommandsExt;
        app.commands()
            .open_download(&target, open_file)
            .await
            .map_err(|err| Error::Other(err.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        use tauri_plugin_opener::OpenerExt;
        app.opener()
            .open_path(target.to_string_lossy(), None::<String>)
            .map_err(|_| Error::Other("无法打开，请检查文件或默认打开方式".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn open_only_unique_finished_media() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        std::fs::write(root.join("video.mp4.part"), b"partial").unwrap();
        std::fs::write(root.join("program.exe"), b"ignored").unwrap();
        assert!(downloaded_file(root.clone()).is_err());
        std::fs::write(root.join("video.mp4"), b"media").unwrap();
        assert_eq!(
            downloaded_file(root.clone()).unwrap(),
            root.join("video.mp4")
        );
        std::fs::write(root.join("other.ts"), b"other").unwrap();
        assert!(downloaded_file(root.clone()).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[tauri::command]
pub async fn check_task_file_exist(
    manager: State<'_, DownloadManager>,
    id: String,
) -> Result<bool> {
    let inner = manager.lock().await;
    if let Some(task) = inner.tasks.get(&id) {
        Ok(task.save_path.exists())
    } else {
        Ok(false)
    }
}
#[tauri::command]
pub async fn check_path_exists(manager: State<'_, DownloadManager>, path: String) -> Result<bool> {
    let inner = manager.lock().await;
    let mut final_path = std::path::PathBuf::from(&path);
    if final_path.is_relative() {
        final_path = inner.downloads_dir.join(&path);
    }
    let available = available_path(
        &final_path,
        false,
        inner.tasks.values().map(|task| task.save_path.as_path()),
    )?;
    Ok(available != final_path)
}
