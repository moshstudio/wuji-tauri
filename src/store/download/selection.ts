import type { VideoEpisode, VideoResource } from '@wuji-tauri/source-extension';

interface EpisodeChoice { id: string; title: string }

export function snapshotEpisodes(episodes: VideoEpisode[], selected: string[]) {
  const ids = new Set(selected);
  const picks = episodes
    .map((episode, i) => ({ id: episode.id, title: episode.title || `第 ${i + 1} 集` }))
    .filter(episode => ids.has(episode.id));
  if (!ids.size || ids.size !== picks.length || ids.has('') || new Set(picks.map(p => p.id)).size !== ids.size)
    throw new Error('无法唯一识别所选剧集，请刷新线路后重试');
  return picks;
}

export async function selectionKey(sourceId: string, itemId: string, resourceId: string, ids: string[]) {
  const identity = JSON.stringify([sourceId, itemId, resourceId, [...ids].sort()]);
  const { default: sha256 } = await import('crypto-js/sha256');
  return sha256(identity).toString().slice(0, 16);
}

// 恢复时按创建任务时的顺序定位，缺失剧集占住原索引，避免完成标记错位。
export function resolveEpisodes(episodes: VideoEpisode[], saved?: string) {
  if (!saved)
    return episodes.map((episode, i) => ({ episode, title: episode.title || `第 ${i + 1} 集` }));
  const picks: EpisodeChoice[] = JSON.parse(saved);
  if (!Array.isArray(picks) || !picks.length)
    throw new Error('已保存的选集信息无效，请重新选择剧集');
  const available = new Map<string, VideoEpisode | undefined>();
  for (const episode of episodes)
    available.set(episode.id, available.has(episode.id) ? undefined : episode);
  return picks.map(({ id, title }) => ({ episode: available.get(id), title }));
}

interface Chapter { id: string; title: string }

export function snapshotChapters(chapters: Chapter[], start: number, count: number) {
  if (!Number.isInteger(start) || !Number.isInteger(count) || start < 1 || count < 1 || start + count - 1 > chapters.length)
    throw new Error('所选章节范围已失效，请重新选择');
  const ids = chapters.slice(start - 1, start - 1 + count).map(c => c.id);
  const selected = new Set(ids);
  if (ids.some(id => !id) || selected.size !== count || chapters.filter(c => selected.has(c.id)).length !== count)
    throw new Error('所选章节缺少唯一标识，请刷新目录后重试');
  return ids;
}

export function resolveChapters<T extends Chapter>(chapters: T[], saved?: string): (T | undefined)[] {
  if (!saved)
    return chapters;
  const ids: string[] = JSON.parse(saved);
  if (!Array.isArray(ids) || !ids.length || ids.some(id => !id) || new Set(ids).size !== ids.length)
    throw new Error('已保存的章节范围无效，请重新选择章节');
  const available = new Map<string, T | undefined>();
  for (const chapter of chapters)
    available.set(chapter.id, available.has(chapter.id) ? undefined : chapter);
  return ids.map(id => available.get(id));
}

export function resolveSingleEpisode(resources: VideoResource[], resourceId: string | undefined, episodeId: string) {
  const matches = resources
    .filter(resource => !resourceId || resource.id === resourceId)
    .flatMap(resource => (resource.episodes || [])
      .filter(episode => episode.id === episodeId)
      .map(episode => ({ resource, episode })));
  if (!episodeId || matches.length !== 1)
    throw new Error('无法唯一定位原剧集，请重新选择线路和剧集');
  return matches[0];
}

export function resolveDownloadPlaylist<T extends { id: string; sourceId: string }>(
  localShelves: { playlist: T }[],
  remoteShelves: { playlist: T }[],
  id: string,
  sourceId: string,
  kind?: string,
) {
  // 旧任务未记录歌单类型，我喜欢的音乐使用 local，自建歌单使用 create。
  const local = kind ? kind === 'local' : sourceId === 'local' || sourceId === 'create';
  const shelves = local ? localShelves : remoteShelves;
  const playlist = shelves.find(s => s.playlist.id === id && (s.playlist.sourceId || 'local') === sourceId)?.playlist;
  return { local, playlist };
}
