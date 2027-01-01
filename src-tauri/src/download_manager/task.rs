use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use strum_macros::{Display, EnumString};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum TaskStatus {
    Pending,       // 等待中
    Downloading,   // 下载中
    Paused,        // 已暂停
    Error(String), // 错误
    Completed,     // 已完成
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Display, EnumString)]
#[serde(rename_all = "PascalCase")]
pub enum Category {
    Image,
    Music,
    Book,
    Comic,
    Video,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTask {
    pub id: String,
    pub source_id: String,
    pub title: String,
    pub url: String,
    pub save_path: PathBuf,
    pub category: Category,
    pub status: TaskStatus,
    pub total_size: u64,
    pub downloaded_size: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub http_validator: Option<String>,
    pub total_chunks: u32,
    pub completed_chunks: HashSet<u32>,
    // 仅保存合集最终文件的相对文件名。旧任务没有该字段，恢复时重新核对。
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub chunk_files: HashMap<u32, PathBuf>,
    pub chunk_progress: std::collections::HashMap<u32, f64>,
    pub created_at: u128,
    pub headers: std::collections::HashMap<String, String>,
    pub extra: std::collections::HashMap<String, String>,
}

impl DownloadTask {
    // M3U8 单文件在解析后也有 total_chunks，不能用分片数量决定任务类型。
    pub fn is_collection(&self) -> bool {
        match self.extra.get("taskKind").map(String::as_str) {
            Some("collection") => true,
            Some("single") => false,
            _ => match self.category {
                Category::Book | Category::Comic => true,
                Category::Video => self.id.starts_with("video_coll_"),
                Category::Music => self.id.starts_with("music_playlist_"),
                Category::Image => self.id.starts_with("photo_album_"),
            },
        }
    }

    pub fn is_hls(&self) -> bool {
        match self.extra.get("videoFormat").map(String::as_str) {
            Some("hls") => true,
            Some("http") => false,
            _ => self.url.to_lowercase().contains(".m3u8"),
        }
    }

    pub fn record_output(&mut self, index: u32, path: &std::path::Path) {
        if let Some(name) = path.file_name() {
            self.chunk_files.insert(index, PathBuf::from(name));
        }
    }

    pub fn verify_outputs(&mut self) {
        let mut size = 0;
        self.completed_chunks.retain(|index| {
            let Some(name) = self.chunk_files.get(index) else {
                return false;
            };
            let Ok(meta) = self.save_path.join(name).symlink_metadata() else {
                return false;
            };
            if !meta.is_file() || meta.len() == 0 {
                return false;
            }
            size += meta.len();
            true
        });
        self.chunk_files
            .retain(|i, _| self.completed_chunks.contains(i));
        self.chunk_progress.clear();
        self.downloaded_size = size;
    }

    pub fn new(
        id: String,
        source_id: String,
        title: String,
        url: String,
        save_path: PathBuf,
        category: Category,
        headers: std::collections::HashMap<String, String>,
        extra: std::collections::HashMap<String, String>,
    ) -> Self {
        Self {
            id,
            source_id,
            title,
            url,
            save_path,
            category,
            status: TaskStatus::Pending,
            total_size: 0,
            downloaded_size: 0,
            http_validator: None,
            total_chunks: 0,
            completed_chunks: HashSet::new(),
            chunk_files: HashMap::new(),
            chunk_progress: std::collections::HashMap::new(),
            created_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis(),
            headers,
            extra,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resume_keeps_only_published_nonempty_files() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        let mut task = DownloadTask::new(
            "video_coll_1".into(),
            String::new(),
            String::new(),
            String::new(),
            root.clone(),
            Category::Video,
            Default::default(),
            Default::default(),
        );
        let legacy = serde_json::to_string(&task).unwrap();
        assert!(!legacy.contains("chunkFiles"));
        task = serde_json::from_str(&legacy).unwrap();
        task.completed_chunks.extend([0, 1, 2, 3]);
        task.record_output(0, &root.join("first.ts"));
        task.record_output(1, &root.join("missing.mp4"));
        task.record_output(2, &root.join("empty.mp4"));
        std::fs::write(root.join("first.ts"), b"data").unwrap();
        std::fs::write(root.join("empty.mp4"), b"").unwrap();
        task = serde_json::from_str(&serde_json::to_string(&task).unwrap()).unwrap();
        task.verify_outputs();
        assert_eq!(task.completed_chunks, HashSet::from([0]));
        assert_eq!(task.downloaded_size, 4);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn task_kind_does_not_depend_on_segment_count() {
        let mut task = DownloadTask::new(
            "video_1".to_owned(),
            String::new(),
            String::new(),
            "video.m3u8".to_owned(),
            "episode.ts".into(),
            Category::Video,
            Default::default(),
            Default::default(),
        );
        assert!(task.is_hls());
        task.extra.insert("videoFormat".into(), "http".into());
        assert!(!task.is_hls());
        task.url = "https://media.example/play".into();
        task.extra.insert("videoFormat".into(), "hls".into());
        assert!(task.is_hls());
        task.total_chunks = 200;
        assert!(!task.is_collection());
        task.id = "video_coll_1".into();
        assert!(task.is_collection());
        task.extra.insert("taskKind".into(), "single".into());
        assert!(!task.is_collection());
        task.extra.clear();
        task.category = Category::Music;
        task.id = "music_playlist_1".into();
        assert!(task.is_collection());
        task.id = "music_1".into();
        task.total_chunks = 1;
        assert!(!task.is_collection());
    }
}
