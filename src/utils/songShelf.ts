import type { PlaylistInfo, SongInfo, SongShelf } from '@wuji-tauri/source-extension';
import { mediaKey } from './shelfIdentity';

export function resolveSongShelf(shelves: SongShelf[], id: string, sourceId?: string) {
  return shelves.find(s => s?.playlist?.id === id && (sourceId == null || s.playlist.sourceId === sourceId));
}

export function playlistPage(playlist: PlaylistInfo, result: PlaylistInfo | null, page: number) {
  if (!result?.list || !Array.isArray(result.list.list))
    return;
  return {
    ...playlist,
    ...result,
    id: playlist.id,
    sourceId: playlist.sourceId,
    list: { ...result.list, page, totalPage: result.list.totalPage ?? result.totalPage ?? playlist.list?.totalPage },
  };
}

export function songRows(songs: SongInfo[], search: string) {
  const q = search.trim().toLowerCase();
  return songs.map((song, i) => ({
    song,
    key: mediaKey(song),
    index: i,
    artists: song.artists?.map(a => typeof a === 'string' ? a : a.name).join(' / ') || '',
  })).filter(row => !q || [row.song.name, row.artists, row.song.album?.name].some(text => text?.toLowerCase().includes(q)));
}
