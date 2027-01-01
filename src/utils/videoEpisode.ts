import type { VideoEpisode, VideoResource } from '@wuji-tauri/source-extension';

const groupSize = 15;

// 分组以原始顺序为准，倒序仅改变展示顺序，末组不足 15 集时也不会重新分组。
export function episodeGroups(total: number, reversed: boolean) {
  const groups = Array.from({ length: Math.ceil(total / groupSize) }, (_, index) => {
    const start = index * groupSize;
    const end = Math.min(start + groupSize, total);
    return { start, end, label: start + 1 === end ? String(end) : `${start + 1}–${end}` };
  });
  return reversed ? groups.reverse() : groups;
}

export function formatEpisodeTitle(
  item?: { title?: string },
  episode?: { title?: string },
): string {
  if (item && episode) {
    return `${item.title || ''} - ${episode.title || ''}`;
  }
  return item?.title || '';
}

export function getAdjacentEpisode(
  episodes: VideoEpisode[] | undefined,
  currentEpisodeId: string | undefined,
  delta: -1 | 1,
): VideoEpisode | null {
  if (!episodes?.length || !currentEpisodeId) {
    return null;
  }
  const index = episodes.findIndex(item => item.id === currentEpisodeId);
  if (index === -1) {
    return null;
  }
  const nextIndex = index + delta;
  if (nextIndex < 0 || nextIndex >= episodes.length) {
    return null;
  }
  return episodes[nextIndex];
}

export function getEpisodeIndex(
  episodes: VideoEpisode[] | undefined,
  currentEpisodeId: string | undefined,
): number {
  if (!episodes?.length || !currentEpisodeId) {
    return -1;
  }
  return episodes.findIndex(item => item.id === currentEpisodeId);
}

// 不按序号猜测同一集。只列出当前线路和候选线路都能唯一匹配的标题。
export function episodeAlternatives(resources?: VideoResource[], current?: VideoResource, episode?: VideoEpisode) {
  const title = episode?.title?.trim();
  if (!title || !current || !resources?.length)
    return [];
  const matches = (resource: VideoResource) => resource.episodes?.filter(e => e.title?.trim() === title) || [];
  if (matches(current).length !== 1)
    return [];
  return resources.flatMap((resource) => {
    if (resource.id === current.id)
      return [];
    const items = matches(resource);
    return items.length === 1 ? [{ resource, episode: items[0] }] : [];
  });
}
