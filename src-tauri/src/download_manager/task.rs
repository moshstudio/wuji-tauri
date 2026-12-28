use serde::{Deserialize, Serialize};
use std::collections::HashSet;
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
