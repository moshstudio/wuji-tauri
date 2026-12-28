import type { VideoItem } from '@wuji-tauri/source-extension';

export interface VideoHistory {
  _sourceScoped?: boolean;
  video: VideoItem;
  lastReadTime: number;
}
