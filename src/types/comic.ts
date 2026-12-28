import type { ComicChapter, ComicItem } from '@wuji-tauri/source-extension';

export interface ComicHistory {
  _sourceScoped?: boolean;
  comic: ComicItem;
  lastReadChapter?: ComicChapter;
  lastReadTime: number;
}
