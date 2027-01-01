import type { SongHistory } from './songResume';
import type { BookHistory } from '@/types/book';
import type { ComicHistory } from '@/types/comic';
import type { VideoHistory } from '@/types/video';

export type ActivityKind = 'book' | 'comic' | 'video' | 'song';

export function activityHistory(books: BookHistory[], comics: ComicHistory[], videos: VideoHistory[], songs: SongHistory[] = []) {
  const list = [
    ...books.map(({ book, lastReadChapter: chapter, lastReadTime }) => ({
      kind: 'book' as const,
      title: book.title,
      cover: book.cover,
      headers: book.coverHeaders,
      id: book.id,
      sourceId: book.sourceId,
      lastReadTime,
      chapterId: chapter?.id,
      label: '继续阅读',
      detail: chapter?.title,
      icon: 'bookmark-o',
    })),
    ...comics.map(({ comic, lastReadChapter: chapter, lastReadTime }) => ({
      kind: 'comic' as const,
      title: comic.title,
      cover: comic.cover,
      headers: comic.coverHeaders,
      id: comic.id,
      sourceId: comic.sourceId,
      lastReadTime,
      chapterId: chapter?.id,
      label: '继续看漫画',
      detail: [chapter?.title, chapter?.readingPage != null ? `第 ${chapter.readingPage + 1} 张` : ''].filter(Boolean).join(' · '),
      icon: 'photo-o',
    })),
    ...songs.map(({ song, lastReadTime }) => ({
      kind: 'song' as const,
      title: song.name || '未知歌曲',
      cover: song.picUrl,
      headers: undefined,
      id: song.id,
      sourceId: song.sourceId,
      lastReadTime,
      chapterId: undefined,
      label: '播放歌曲',
      detail: song.artists?.map(artist => typeof artist === 'string' ? artist : artist.name).join('、'),
      icon: 'music-o',
    })),
    ...videos.map(({ video, lastReadTime, lastWatchPosition }) => {
      const resource = video.resources?.find(r => r.id === video.lastWatchResourceId);
      const episode = resource?.episodes?.find(e => e.id === video.lastWatchEpisodeId);
      const seconds = Math.floor(lastWatchPosition ?? episode?.lastWatchPosition ?? 0);
      const time = seconds > 0 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '';
      return {
        kind: 'video' as const,
        title: video.title,
        cover: video.cover,
        headers: video.coverHeaders,
        id: video.id,
        sourceId: video.sourceId,
        lastReadTime,
        chapterId: undefined,
        label: '继续观看',
        detail: [episode?.title, time].filter(Boolean).join(' · '),
        icon: 'video-o',
      };
    }),
  ];
  return list.sort((a, b) => b.lastReadTime - a.lastReadTime);
}

export type Activity = ReturnType<typeof activityHistory>[number];

export function recentActivity(books: BookHistory[], comics: ComicHistory[], videos: VideoHistory[], kind?: ActivityKind) {
  return activityHistory(books, comics, videos)
    .filter(item => !kind || item.kind === kind)
    .slice(0, kind ? 1 : 3);
}
