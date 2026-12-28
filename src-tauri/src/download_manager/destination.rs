use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};

fn key(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        PathBuf::from(path.to_string_lossy().to_lowercase())
    }
    #[cfg(not(windows))]
    {
        path.to_owned()
    }
}

fn temp_path(path: &Path) -> PathBuf {
    path.with_file_name(format!(
        ".tmp_{}",
        path.file_name().unwrap_or_default().to_string_lossy()
    ))
}

fn exists(path: &Path) -> io::Result<bool> {
    match path.symlink_metadata() {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

// 在管理器锁内调用。尚未落盘的任务和未合并的分片也占用路径。
pub(crate) fn available_path<'a>(
    requested: &Path,
    directory: bool,
    reserved: impl Iterator<Item = &'a Path>,
) -> io::Result<PathBuf> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "无效的下载路径");
    let name = requested.file_name().ok_or_else(invalid)?;
    let stem = if directory {
        name
    } else {
        requested.file_stem().ok_or_else(invalid)?
    };
    let reserved: HashSet<_> = reserved
        .flat_map(|p| [key(p), key(&temp_path(p))])
        .collect();
    let mut candidate = requested.to_owned();
    for index in 2u32.. {
        let temp = temp_path(&candidate);
        if !reserved.contains(&key(&candidate))
            && !reserved.contains(&key(&temp))
            && !exists(&candidate)?
            && !exists(&temp)?
        {
            return Ok(candidate);
        }
        let mut next = stem.to_owned();
        next.push(format!(" ({index})"));
        if !directory {
            if let Some(extension) = requested.extension() {
                next.push(".");
                next.push(extension);
            }
        }
        candidate.set_file_name(next);
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "无法分配下载路径",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_existing_data_and_skips_reserved_names() {
        let dir = std::env::temp_dir().join(format!(
            "wuji-destination-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join("歌曲.mp3");
        let reserved = dir.join("歌曲 (2).mp3");
        let partial = dir.join(".tmp_歌曲 (3).mp3");
        std::fs::write(&file, b"original").unwrap();
        std::fs::create_dir(&partial).unwrap();
        assert_eq!(
            available_path(&file, false, std::iter::once(reserved.as_path())).unwrap(),
            dir.join("歌曲 (4).mp3")
        );
        assert_eq!(std::fs::read(&file).unwrap(), b"original");
        std::fs::remove_file(file).unwrap();
        std::fs::remove_dir(partial).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn preserves_dotted_directory_names() {
        let folder = Path::new("wuji-test/第一季.完结");
        assert_eq!(
            available_path(folder, true, std::iter::once(folder)).unwrap(),
            Path::new("wuji-test/第一季.完结 (2)")
        );
        assert_eq!(
            available_path(folder, true, std::iter::empty()).unwrap(),
            folder
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_reservations_ignore_case() {
        assert_eq!(
            available_path(
                Path::new("wuji-test/Track.mp3"),
                false,
                std::iter::once(Path::new("wuji-test/track.MP3"))
            )
            .unwrap(),
            Path::new("wuji-test/Track (2).mp3")
        );
    }
}
