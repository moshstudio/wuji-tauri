import type {
  VideoEpisode,
  VideoItem,
  VideoItemInShelf,
  VideoResource,
  VideoShelf,
} from '@wuji-tauri/source-extension';
import type { VideoHistory } from '@/types/video';

import { defaultShelfMeta } from '@wuji-tauri/sync';

import _ from 'lodash';
import { nanoid } from 'nanoid';

import { defineStore } from 'pinia';

import { showToast } from 'vant';
import { SyncTypes } from '@/types/sync';
import { syncHistoryDiff } from '@/utils/historySync';
import { mediaKey, sameMedia, syncKey } from '@/utils/shelfIdentity';
import { useAccountData } from './accountData';
import { enqueueOp } from './cloudSyncOps';
import { useSettingStore } from './settingStore';
import { createKVStore } from './utils';

function stripVideoForSync(video: VideoItem) {
  const clone = _.cloneDeep(video);
  clone.resources = undefined;
  return clone;
}

export const useVideoShelfStore = defineStore('videoShelfStore', () => {
  const kvStorage = createKVStore('videoShelfStore');
  const storage = kvStorage.storage;

  const historyKVStorage = createKVStore('videoHistoryStore');
  const historyStorage = historyKVStorage.storage;

  // 监听到 video 的字段和条目上的播放进度，跳过每条线路的分集列表。
  const videoShelf = useAccountData<VideoShelf[]>(
    SyncTypes.VideoShelf,
    'videoShelf',
    [{ ...defaultShelfMeta('videos'), videos: [] }],
    storage,
    1000,
    5,
  );

  // 历史记录少了收藏夹和 videos 数组两层。
  const videoHistory = useAccountData<Array<VideoHistory>>(
    SyncTypes.VideoHistory,
    'videoHistory',
    [],
    historyStorage,
    1000,
    3,
  );

  const createVideoShelf = (name: string) => {
    if (videoShelf.value.some(item => item.name === name)) {
      // 收藏已存在
    }
    else {
      const id = nanoid();
      const createTime = Date.now();
      videoShelf.value.push({
        id,
        name,
        videos: [],
        createTime,
      });
      enqueueOp({
        type: SyncTypes.VideoShelf,
        op: 'upsertShelf',
        entityId: id,
        payload: { id, name, createTime },
        clientUpdatedAt: createTime,
      });
    }
  };
  const removeVideoShelf = (shelfId: string) => {
    if (videoShelf.value.length === 1) {
      showToast('至少需要保留一个收藏夹');
      return false;
    }
    _.remove(videoShelf.value, item => item.id === shelfId);
    enqueueOp({
      type: SyncTypes.VideoShelf,
      op: 'removeShelf',
      entityId: shelfId,
      clientUpdatedAt: Date.now(),
    });
    return true;
  };
  const isVideoInShelf = (video: VideoItem, shelfId?: string) =>
    videoShelf.value.some(shelf => (!shelfId || shelf.id === shelfId)
      && shelf.videos.some(entry => sameMedia(entry.video, video)));

  const isVideoInHistory = (video: VideoItem | string): boolean =>
    videoHistory.value.some(item => typeof video === 'string'
      ? item.video.id === video
      : sameMedia(item.video, video));

  const addToViseoSelf = (videoItem: VideoItem, shelfId?: string): boolean => {
    if (!videoShelf.value.length) {
      showToast('收藏为空，请先创建收藏');
      return false;
    }
    const shelf = shelfId
      ? videoShelf.value.find(item => item.id === shelfId)
      : videoShelf.value[0];
    if (!shelf) {
      showToast('收藏夹不存在');
      return false;
    }
    if (shelf.videos.find(item => sameMedia(item.video, videoItem))) {
      showToast('收藏中已存在此视频');
      return false;
    }
    const createTime = Date.now();
    shelf.videos.push({
      _sourceScoped: true,
      video: _.cloneDeep(videoItem),
      createTime,
    });
    showToast(`已添加到 ${shelf.name}`);
    enqueueOp({
      type: SyncTypes.VideoShelf,
      op: 'upsertItem',
      entityId: mediaKey(videoItem),
      parentId: shelf.id,
      payload: {
        _sourceScoped: true,
        video: stripVideoForSync(videoItem),
        createTime,
      },
      clientUpdatedAt: createTime,
    });
    return true;
  };
  const getVideoFromShelf = (
    videoItem: VideoItem,
    shelfId?: string,
  ): VideoItemInShelf | undefined => {
    if (shelfId) {
      return videoShelf.value
        .find(item => item.id === shelfId)
        ?.videos
        .find(b => sameMedia(b.video, videoItem));
    }
    else {
      // 遍历所有videoShelf.value， 获取第一个
      for (const shelf of videoShelf.value) {
        const find = shelf.videos.find(b => sameMedia(b.video, videoItem));
        if (find) {
          return find;
        }
      }
    }
  };
  const removeVideoFromShelf = (
    videoItem: VideoItem | VideoItem[],
    shelfId?: string,
  ) => {
    if (!videoShelf.value.length) {
      showToast('收藏为空');
      return;
    }
    if (!shelfId)
      shelfId = videoShelf.value[0].id;
    const shelf = videoShelf.value.find(item => item.id === shelfId);
    if (!shelf) {
      showToast('收藏不存在');
      return;
    }
    const targets = new Set(_.castArray(videoItem).map(mediaKey));
    const items = _.remove(shelf.videos, entry => targets.has(mediaKey(entry.video)));
    const now = Date.now();
    for (const v of items) {
      enqueueOp({
        type: SyncTypes.VideoShelf,
        op: 'removeItem',
        entityId: syncKey(v, v.video),
        parentId: shelfId,
        clientUpdatedAt: now,
      });
    }
  };
  const updateVideoHistoryInfo = (
    videoItem: VideoItem,
    options: {
      episode: VideoEpisode;
      resource: VideoResource;
      position?: number;
    },
  ) => {
    if (!useSettingStore().recordHistory)
      return;
    const previous = videoHistory.value.slice();
    const video = videoHistory.value.find(
      item => sameMedia(item.video, videoItem),
    );
    if (video) {
      video.lastReadTime = Date.now();
      video.lastWatchPosition = options.position ?? options.episode.lastWatchPosition ?? 0;
      video.video.lastWatchEpisodeId = options.episode.id;
      video.video.lastWatchResourceId = options.resource.id;
      if (options.position != null) {
        const r = video.video.resources?.find(
          item => item.id === video.video.lastWatchResourceId,
        );
        const e = r?.episodes?.find(
          item => item.id === video.video.lastWatchEpisodeId,
        );
        if (e) {
          e.lastWatchPosition = options.position;
        }
      }

      videoHistory.value = [...videoHistory.value].sort(
        (a, b) => b.lastReadTime - a.lastReadTime,
      );
    }
    else {
      const newVideo: VideoHistory = {
        _sourceScoped: true,
        video: videoItem,
        lastWatchPosition: options.position ?? options.episode.lastWatchPosition ?? 0,
        lastReadTime: Date.now(),
      };
      newVideo.video.lastWatchEpisodeId = options.episode.id;
      newVideo.video.lastWatchResourceId = options.resource.id;
      if (options.position != null) {
        const r = newVideo.video.resources?.find(
          item => item.id === newVideo.video.lastWatchResourceId,
        );
        const e = r?.episodes?.find(
          item => item.id === newVideo.video.lastWatchEpisodeId,
        );
        if (e) {
          e.lastWatchPosition = options.position;
        }
      }
      videoHistory.value = [newVideo, ...videoHistory.value]
        .sort((a, b) => b.lastReadTime - a.lastReadTime)
        .slice(0, 10);
    }
    syncHistoryDiff(
      SyncTypes.VideoHistory,
      previous,
      videoHistory.value,
      videoItem,
    );
  };

  const updateVideoPlayInfo = (
    videoItem: VideoItem,
    options: {
      ended?: boolean;
      duration?: number;
      episode: VideoEpisode;
      resource: VideoResource;
      position?: number;
    },
  ) => {
    if (!videoShelf.value)
      return;
    const now = Date.now();
    for (const shelf of videoShelf.value) {
      for (const video of shelf.videos) {
        if (sameMedia(video.video, videoItem)) {
          const sameEpisode = video.video.lastWatchEpisodeId === options.episode.id
            && video.video.lastWatchResourceId === options.resource.id;
          video.lastEpisodeEnded = options.ended ?? (sameEpisode && video.lastEpisodeEnded);
          video.lastWatchDuration = options.duration ?? (sameEpisode ? video.lastWatchDuration : undefined);
          video.video.lastWatchEpisodeId = options.episode.id;
          video.video.lastWatchResourceId = options.resource.id;
          video.lastReadTime = now;
          video.lastWatchTitle = options.episode.title;
          video.lastWatchPosition = options.position ?? options.episode.lastWatchPosition ?? 0;
          if (options.position != null) {
            const r = video.video.resources?.find(
              item => item.id === video.video.lastWatchResourceId,
            );
            const e = r?.episodes?.find(
              item => item.id === video.video.lastWatchEpisodeId,
            );
            if (e) {
              e.lastWatchPosition = options.position;
            }
          }
          enqueueOp({
            type: SyncTypes.VideoShelf,
            op: 'updateProgress',
            entityId: syncKey(video, videoItem),
            parentId: shelf.id,
            payload: {
              _sourceScoped: video._sourceScoped,
              video: stripVideoForSync(video.video),
              lastReadTime: now,
              lastWatchTitle: video.lastWatchTitle,
              lastEpisodeEnded: video.lastEpisodeEnded,
              lastWatchDuration: video.lastWatchDuration,
              lastWatchPosition: video.lastWatchPosition,
              createTime: video.createTime,
            },
            clientUpdatedAt: now,
          });
        }
      }
    }
    updateVideoHistoryInfo(videoItem, options);
  };

  const clearVideoHistory = (id?: string, sourceId?: string) => {
    const previous = videoHistory.value.slice();
    videoHistory.value = id ? previous.filter(item => item.video.id !== id || (sourceId != null && item.video.sourceId !== sourceId)) : [];
    syncHistoryDiff(SyncTypes.VideoHistory, previous, videoHistory.value);
  };
  const deleteVideoFromShelf = (videoItem: VideoItem, shelfId: string) => {
    const shelf = videoShelf.value.find(item => item.id === shelfId);
    if (!shelf)
      return;
    const [removed] = _.remove(shelf.videos, item => sameMedia(item.video, videoItem));
    if (!removed)
      return;
    enqueueOp({
      type: SyncTypes.VideoShelf,
      op: 'removeItem',
      entityId: syncKey(removed, videoItem),
      parentId: shelfId,
      clientUpdatedAt: Date.now(),
    });
  };
  const syncData = () => {
    const clone = _.cloneDeep(videoShelf.value);
    clone.forEach((shelf) => {
      shelf.videos.forEach((video) => {
        video.video.resources = undefined;
      });
    });
    return clone;
  };
  const loadSyncData = async (data: VideoShelf[]) => {
    videoShelf.value = data;
  };

  const loadHistorySync = (data: VideoHistory[]) => {
    videoHistory.value = Array.isArray(data) ? data : [];
  };

  const waitForReady = async (timeoutMs = 8000): Promise<boolean> => {
    if (storage.loaded && historyStorage.loaded)
      return true;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (storage.loaded && historyStorage.loaded)
        return true;
      await new Promise(r => setTimeout(r, 50));
    }
    return storage.loaded && historyStorage.loaded;
  };
  const clear = async () => {
    videoShelf.value = [{ ...defaultShelfMeta('videos'), videos: [] }];
    clearVideoHistory();
  };

  return {
    storage,
    videoShelf,
    videoHistory,
    createVideoShelf,
    removeVideoShelf,
    isVideoInShelf,
    isVideoInHistory,
    addToViseoSelf,
    removeVideoFromShelf,
    getVideoFromShelf,
    updateVideoPlayInfo,
    updateVideoHistoryInfo,
    clearVideoHistory,
    deleteVideoFromShelf,
    syncData,
    loadSyncData,
    loadHistorySync,
    waitForReady,
    clear,
  };
});
