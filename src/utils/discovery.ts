import type { BookItem, ComicItem, PhotoItem, PlaylistInfo, SongInfo, SubscribeItem, VideoItem } from '@wuji-tauri/source-extension';

export const mediaKinds = {
  book: { label: '书籍', icon: 'bookmark-o', color: 'var(--media-book)' },
  comic: { label: '漫画', icon: 'comment-circle-o', color: 'var(--media-comic)' },
  video: { label: '影视', icon: 'video-o', color: 'var(--media-video)' },
  song: { label: '歌曲', icon: 'music-o', color: 'var(--media-song)' },
  playlist: { label: '歌单', icon: 'orders-o', color: 'var(--media-song)' },
  photo: { label: '图片', icon: 'photo-o', color: 'var(--media-photo)' },
};

interface Media {
  book: BookItem;
  comic: ComicItem;
  video: VideoItem;
  song: SongInfo;
  playlist: PlaylistInfo;
  photo: PhotoItem;
}
export type Kind = keyof Media;
export interface MediaRow {
  key: string;
  kind: Kind;
  sourceId: string;
  sourceName: string;
  title: string;
  subtitle: string;
  data: Media[Kind];
}

export interface ListData { list?: Media[Kind][] }
export function mediaRows(kind: Kind, source: SubscribeItem, result?: ListData | ListData[] | null, limit = Infinity): MediaRow[] {
  const rows: MediaRow[] = [];
  const seen = new Set<string>();
  for (const group of Array.isArray(result) ? result : [result]) {
    if (!Array.isArray(group?.list))
      continue;
    for (const data of group.list) {
      if (!data || typeof data !== 'object' || !data.id || seen.has(data.id))
        continue;
      seen.add(data.id);
      const title = ('name' in data ? data.name : 'title' in data ? data.title : '') || mediaKinds[kind].label;
      let subtitle = '';
      if ('author' in data)
        subtitle = data.author || '';
      else if ('artists' in data && Array.isArray(data.artists))
        subtitle = data.artists.map(a => typeof a === 'string' ? a : a?.name).filter(Boolean).join(' / ');
      else if ('creator' in data)
        subtitle = data.creator?.name || '';
      else if ('releaseDate' in data)
        subtitle = data.releaseDate || '';
      rows.push({
        key: JSON.stringify([kind, source.id, data.id]),
        sourceId: source.id,
        sourceName: String(source.name || source.id),
        title: String(title),
        subtitle: String(subtitle),
        data,
        kind,
      });
      if (rows.length >= limit)
        return rows;
    }
  }
  return rows;
}

export function filterMedia(rows: MediaRow[], kind: Kind | 'all', source: string, text: string) {
  const filter = text.trim().toLowerCase();
  return rows.filter(row =>
    (kind === 'all' || row.kind === kind)
    && (!source || row.sourceId === source)
    && (!filter || [row.title, row.subtitle, row.sourceName].some(value => value.toLowerCase().includes(filter))));
}

export interface Interest {
  kind: Kind;
  item: { id: string; sourceId: string; author?: string; tags?: string | string[] };
  time: number;
}

function terms(item: Interest['item']) {
  const tags = Array.isArray(item.tags) ? item.tags : String(item.tags || '').split(/[,，/、\s]+/);
  return new Set([item.author, ...tags].filter(Boolean));
}

// 只在本机排序，近期同作者、同标签和常用来源优先，已读项目由“继续上次”展示。
export function rankRecommendations(rows: MediaRow[], history: Interest[]) {
  const signals = [...history].sort((a, b) => b.time - a.time).slice(0, 30);
  const seen = new Set(history.map(({ kind, item }) => JSON.stringify([kind, item.sourceId, item.id])));
  const weights = new Map<string, number>();
  function add(key: string, n: number) {
    weights.set(key, (weights.get(key) || 0) + n);
  }
  signals.forEach(({ kind, item }, i) => {
    const n = 1 / (i + 1);
    add(kind, n);
    add(`${kind}/source/${item.sourceId}`, 2 * n);
    for (const term of terms(item))
      add(`${kind}/term/${term}`, 4 * n);
  });
  const ranked = rows.filter(row => !seen.has(row.key)).map((row) => {
    const { kind, sourceId, data } = row;
    let score = (weights.get(kind) || 0) + (weights.get(`${kind}/source/${sourceId}`) || 0);
    if (kind === 'book' || kind === 'comic' || kind === 'video') {
      for (const term of terms(data as BookItem | ComicItem | VideoItem))
        score += weights.get(`${kind}/term/${term}`) || 0;
    }
    return { row, score };
  });
  return ranked.sort((a, b) => b.score - a.score).map(entry => entry.row);
}

// 详情路由只携带 ID，保留每类最后一次打开的对象，避免把搜索结果写回分类列表。
const selected = new Map<Kind, MediaRow>();
export function rememberMedia(row: MediaRow) {
  selected.set(row.kind, row);
}

export function selectedMedia<K extends Kind>(kind: K, sourceId: string, id: string): Media[K] | undefined {
  const row = selected.get(kind);
  if (row && row.sourceId === sourceId && row.data.id === id)
    return row.data as Media[K];
}
