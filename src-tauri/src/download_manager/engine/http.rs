use super::utils::{map_to_header_map, normalize_url};
use crate::download_manager::error::{Error, Result};
use crate::download_manager::task::TaskStatus;
use crate::download_manager::DownloadManager;

use reqwest::{header, StatusCode};
use std::path::Path;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::fs::{self, OpenOptions};
use tokio::io::{AsyncSeekExt, AsyncWriteExt};

#[derive(Debug, PartialEq)]
pub(super) enum Transfer {
    Write { offset: u64, total: Option<u64> },
    Complete,
}

// 仅当响应明确覆盖请求的剩余区间时才允许追加。
pub(super) fn transfer_plan(
    status: StatusCode,
    range: Option<&str>,
    length: Option<u64>,
    offset: u64,
    known_total: u64,
) -> Result<Transfer> {
    let invalid = || Error::Other("下载响应范围与本地文件不一致，请重新下载".into());
    match status {
        StatusCode::OK => Ok(Transfer::Write {
            offset: 0,
            total: length,
        }),
        StatusCode::PARTIAL_CONTENT => {
            let (span, total) = range
                .and_then(|s| s.strip_prefix("bytes "))
                .and_then(|s| s.split_once('/'))
                .ok_or_else(invalid)?;
            let (start, end) = span.split_once('-').ok_or_else(invalid)?;
            let parse = |s: &str| s.parse::<u64>().map_err(|_| invalid());
            let (start, end, total) = (parse(start)?, parse(end)?, parse(total)?);
            if start != offset
                || end < start
                || end.checked_add(1) != Some(total)
                || (known_total != 0 && known_total != total)
                || length.is_some_and(|n| n != total - start)
            {
                return Err(invalid());
            }
            Ok(Transfer::Write {
                offset,
                total: Some(total),
            })
        }
        StatusCode::RANGE_NOT_SATISFIABLE if offset > 0 => {
            let total = range
                .and_then(|s| s.strip_prefix("bytes */"))
                .and_then(|s| s.parse::<u64>().ok())
                .ok_or_else(invalid)?;
            if offset == total && (known_total == 0 || known_total == total) {
                Ok(Transfer::Complete)
            } else {
                Err(invalid())
            }
        }
        _ => Err(Error::Other(format!("下载失败，HTTP {status}"))),
    }
}

pub(super) fn validate_length(written: u64, expected: Option<u64>) -> Result<()> {
    if written == 0 || expected.is_some_and(|n| n != written) {
        return Err(Error::Other("下载文件为空或长度不符".into()));
    }
    Ok(())
}

async fn open_output(path: &Path, offset: u64) -> Result<fs::File> {
    let mut file = OpenOptions::new()
        .write(true)
        .create(offset == 0)
        .truncate(offset == 0)
        .open(path)
        .await?;
    if offset > 0 {
        if file.metadata().await?.len() != offset {
            return Err(Error::Other("续传文件已变更".into()));
        }
        file.seek(std::io::SeekFrom::Start(offset)).await?;
    }
    Ok(file)
}

pub async fn start_http_download<R: Runtime>(
    app: AppHandle<R>,
    manager: DownloadManager,
    task_id: String,
) -> Result<()> {
    let result = download(&app, &manager, &task_id).await;
    let mut inner = manager.lock().await;
    inner.last_update_times.remove(&task_id);
    let task = inner.get_task_mut(&task_id).ok_or(Error::TaskStopped)?;
    if task.status != TaskStatus::Downloading {
        return Err(Error::TaskStopped);
    }
    match &result {
        Ok(size) => {
            task.downloaded_size = *size;
            task.total_size = *size;
            task.status = TaskStatus::Completed;
        }
        Err(err) => task.status = TaskStatus::Error(err.to_user_message()),
    }
    let snapshot = task.clone();
    inner.save_tasks();
    let _ = app.emit("download-progress", &snapshot);
    if result.is_ok() {
        inner.send_notification(&app, "文件下载完成", &snapshot.title);
    }
    result.map(|_| ())
}

async fn download<R: Runtime>(
    app: &AppHandle<R>,
    manager: &DownloadManager,
    id: &str,
) -> Result<u64> {
    let (task, client) = {
        let inner = manager.lock().await;
        (
            inner.tasks.get(id).ok_or(Error::TaskStopped)?.clone(),
            inner.shared_client.clone(),
        )
    };
    let path = &task.save_path;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).await?;
    }
    if task.category == crate::download_manager::task::Category::Music {
        if let Some(name) = task.extra.get("cacheFile") {
            let source = app.path().app_cache_dir()?.join("song_cache");
            return copy_cached_song(&source, name, path).await;
        }
    }
    let url = normalize_url(&task.url);
    let offset = if task.downloaded_size > 0 || task.http_validator.is_some() {
        match fs::metadata(path).await {
            Ok(m) => m.len(),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => 0,
            Err(err) => return Err(err.into()),
        }
    } else {
        0
    };
    let mut headers = map_to_header_map(&task.headers, Some(&url));
    headers.remove(header::RANGE);
    headers.remove(header::IF_RANGE);
    headers.insert(
        header::ACCEPT_ENCODING,
        header::HeaderValue::from_static("identity"),
    );
    let mut req = client.get(&url).headers(headers);
    if offset > 0 {
        req = req.header(header::RANGE, format!("bytes={offset}-"));
        if let Some(validator) = &task.http_validator {
            req = req.header(header::IF_RANGE, validator);
        }
    }
    let mut response = req.send().await?;
    let headers = response.headers();
    let validator = headers
        .get(header::ETAG)
        .and_then(|v| v.to_str().ok())
        .filter(|v| !v.starts_with("W/"))
        .or_else(|| {
            headers
                .get(header::LAST_MODIFIED)
                .and_then(|v| v.to_str().ok())
        });
    if offset > 0
        && response.status() != StatusCode::OK
        && task
            .http_validator
            .as_deref()
            .zip(validator)
            .is_some_and(|(a, b)| a != b)
    {
        return Err(Error::Other("远端文件已变更，请重新下载".into()));
    }
    let plan = transfer_plan(
        response.status(),
        headers
            .get(header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok()),
        response.content_length(),
        offset,
        if offset > 0 { task.total_size } else { 0 },
    )?;
    let Transfer::Write { offset, total } = plan else {
        return Ok(offset);
    };
    let mut file = open_output(path, offset).await?;
    let mut written = offset;
    {
        let mut inner = manager.lock().await;
        let live = inner.get_task_mut(id).ok_or(Error::TaskStopped)?;
        live.downloaded_size = offset;
        live.total_size = total.unwrap_or(0);
        live.http_validator = validator.map(str::to_owned).or_else(|| {
            if offset > 0 {
                task.http_validator
            } else {
                None
            }
        });
        inner.save_tasks();
    }
    let mut last_emit = std::time::Instant::now();
    while let Some(chunk) = response.chunk().await? {
        file.write_all(&chunk).await?;
        written += chunk.len() as u64;
        let mut inner = manager.lock().await;
        let task = inner.get_task_mut(id).ok_or(Error::TaskStopped)?;
        if task.status != TaskStatus::Downloading {
            return Err(Error::TaskStopped);
        }
        task.downloaded_size = written;
        if last_emit.elapsed().as_millis() >= 500 {
            let _ = app.emit("download-progress", &*task);
            last_emit = std::time::Instant::now();
        }
    }
    file.flush().await?;
    validate_length(written, total)?;
    validate_length(file.metadata().await?.len(), Some(written))?;
    Ok(written)
}

pub(super) async fn copy_cached_song(root: &Path, name: &str, output: &Path) -> Result<u64> {
    if Path::new(name).file_name().and_then(|s| s.to_str()) != Some(name) {
        return Err(Error::PathError(name.into()));
    }
    let src = root.join(name);
    let metadata = fs::symlink_metadata(&src).await?;
    if !metadata.is_file() {
        return Err(Error::PathError(name.into()));
    }
    let size = metadata.len();
    validate_length(size, None)?;
    let temp = output.with_file_name(format!(".{}.part", uuid::Uuid::new_v4()));
    let result = async {
        validate_length(fs::copy(src, &temp).await?, Some(size))?;
        fs::rename(&temp, output).await?;
        Ok(size)
    }
    .await;
    if result.is_err() {
        let _ = fs::remove_file(temp).await;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn server_ignoring_range_replaces_partial_file() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::write(&path, b"ABC").await.unwrap();
        let Transfer::Write { offset, total } =
            transfer_plan(StatusCode::OK, None, Some(6), 3, 6).unwrap()
        else {
            panic!()
        };
        let mut out = open_output(&path, offset).await.unwrap();
        out.write_all(b"ABCDEF").await.unwrap();
        out.flush().await.unwrap();
        drop(out);
        let data = fs::read(&path).await.unwrap();
        fs::remove_file(path).await.unwrap();
        assert_eq!(data, b"ABCDEF");
        assert_eq!(total, Some(6));
    }

    #[test]
    fn accepts_only_matching_ranges_and_complete_files() {
        let partial =
            |range| transfer_plan(StatusCode::PARTIAL_CONTENT, Some(range), Some(3), 3, 6);
        assert_eq!(
            partial("bytes 3-5/6").unwrap(),
            Transfer::Write {
                offset: 3,
                total: Some(6)
            }
        );
        for invalid in ["bytes 0-5/6", "bytes 3-4/6", "bytes 3-8/9", "invalid"] {
            assert!(partial(invalid).is_err());
        }
        let eof = |pos| {
            transfer_plan(
                StatusCode::RANGE_NOT_SATISFIABLE,
                Some("bytes */6"),
                None,
                pos,
                6,
            )
        };
        assert_eq!(eof(6).unwrap(), Transfer::Complete);
        assert!(eof(5).is_err());
        assert!(validate_length(4, Some(6)).is_err());
        assert!(validate_length(0, None).is_err());
    }

    #[tokio::test]
    async fn exports_cached_song_without_network() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).await.unwrap();
        fs::write(root.join("song.mp3"), b"audio").await.unwrap();
        let output = root.join("export.mp3");
        assert!(copy_cached_song(&root, "../other", &output).await.is_err());
        assert_eq!(
            copy_cached_song(&root, "song.mp3", &output).await.unwrap(),
            5
        );
        assert_eq!(fs::read(output).await.unwrap(), b"audio");
        fs::remove_dir_all(root).await.unwrap();
    }
}
