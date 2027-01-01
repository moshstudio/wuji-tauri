import type { VideoItem, VideoItemInShelf } from '@wuji-tauri/source-extension';
import { sameMedia } from './shelfIdentity';

export function latestVideoProgress(item: VideoItem, entries: VideoItemInShelf[]) {
  let latest: VideoItemInShelf | undefined;
  for (const entry of entries) {
    const video = entry.video;
    if (!sameMedia(item, video) || !video.lastWatchResourceId || !video.lastWatchEpisodeId)
      continue;
    if (!latest || (entry.lastReadTime ?? 0) > (latest.lastReadTime ?? 0))
      latest = entry;
  }
  if (!latest)
    return;
  const saved = latest.video;
  const resource = item.resources?.find(r => r.id === saved.lastWatchResourceId);
  const episode = resource?.episodes?.find(e => e.id === saved.lastWatchEpisodeId);
  if (!resource || !episode)
    return;
  // 增量同步不传线路列表。旧设备的本地剧集可能仍带有上一次播放的秒数。
  const savedResource = saved.resources?.find(r => r.id === resource.id);
  const seconds = latest.lastWatchPosition ?? savedResource?.episodes?.find(e => e.id === episode.id)?.lastWatchPosition;
  const position = seconds != null && Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
  return { resource, episode, position, time: latest.lastReadTime ?? 0 };
}

export type VideoProgress = NonNullable<ReturnType<typeof latestVideoProgress>>;

export function videoResumeTarget(saved: VideoProgress | undefined, resourceId: string, episodeId: string, currentTime: number) {
  if (!saved)
    return;
  const changeEpisode = saved.resource.id !== resourceId || saved.episode.id !== episodeId;
  if (!changeEpisode && (saved.position == null || Math.abs(saved.position - currentTime) < 1))
    return;
  return {
    key: JSON.stringify([saved.resource.id, saved.episode.id, saved.position]),
    time: saved.time,
    value: { saved, changeEpisode },
  };
}
