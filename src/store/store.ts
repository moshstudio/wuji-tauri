import type { HotItem } from '@wuji-tauri/hot-api';
import { defineStore, storeToRefs } from 'pinia';
import { showFailToast, showLoadingToast, showSuccessToast } from 'vant';
import { ref } from 'vue';
import { clearAccountData } from './accountData';
import { useBookChapterStore } from './bookChaptersStore';
import { useBookShelfStore } from './bookShelfStore';
import { useBookStore } from './bookStore';
import { useComicShelfStore } from './comicShelfStore';
import { useComicStore } from './comicStore';
import { useExtensionStore } from './extensionStore';
import { usePhotoShelfStore } from './photoShelfStore';
import { usePhotoStore } from './photoStore';
import { useServerStore } from './serverStore';
import { useSongCacheStore } from './songCacheStore';
import { useSongShelfStore } from './songShelfStore';
import { useSongStore } from './songStore';
import { useSourceCreateStore } from './sourceCreateStore';
import { useSubscribeSourceStore } from './subscribeSourceStore';
import { useTTSStore } from './ttsStore';
import { createKVStore } from './utils';
import { useVideoShelfStore } from './videoShelfStore';
import { useVideoStore } from './videoStore';

export const useStore = defineStore('store', () => {
  const hotItems = ref<HotItem[]>([]); // 热搜榜

  const kvStorage = createKVStore();
  const bookChapterStore = useBookChapterStore();
  useBookShelfStore();
  const bookStore = useBookStore();
  useComicShelfStore();
  const comicStore = useComicStore();
  usePhotoShelfStore();
  const photoStore = usePhotoStore();
  const serverStore = useServerStore();
  const songCacheStore = useSongCacheStore();
  useSongShelfStore();
  const songStore = useSongStore();
  const subscribeSourceStore = useSubscribeSourceStore();
  useTTSStore(); // 在根组件挂载时注册媒体会话事件
  useVideoShelfStore();
  const videoStore = useVideoStore();
  const extensionStore = useExtensionStore();

  const { photoSources } = storeToRefs(photoStore);
  const { songSources } = storeToRefs(songStore);
  const { bookSources } = storeToRefs(bookStore);
  const { comicSources } = storeToRefs(comicStore);
  const { videoSources } = storeToRefs(videoStore);
  const { subscribeSources } = storeToRefs(subscribeSourceStore);

  const resetLocalData = async () => {
    await serverStore.clear();
    await clearAccountData();
    subscribeSourceStore.loadSubscribeSources();

    // 清空create source
    const createSourceStore = useSourceCreateStore();
    await createSourceStore.clear();

    // 清空章节缓存
    await bookChapterStore.clear();
    // 清空音乐缓存
    await songCacheStore.clear();
    // 清空localstorage
    localStorage.clear();
    // 清空页面显示内容
    await kvStorage.storage.clear();
    await kvStorage.storage.flush();
  };

  const clearData = async () => {
    const loading = showLoadingToast({ message: '清空中', duration: 0, forbidClick: true });
    try {
      await resetLocalData();
      loading.close();
      showSuccessToast('本地数据已清空');
    }
    catch {
      loading.close();
      showFailToast('部分数据未能清空，请重试');
    }
  };

  const clearCache = async (selected: ('music' | 'chapters')[] = ['music', 'chapters']) => {
    const results = await Promise.allSettled(selected.map(category =>
      category === 'music' ? songCacheStore.clear() : bookChapterStore.clear()));
    return selected.filter((_, i) => results[i].status === 'rejected');
  };

  return {
    hotItems,
    photoSources,
    songSources,
    bookSources,
    comicSources,
    videoSources,
    subscribeSources,

    // Photo Actions
    photoRecommendList: photoStore.photoRecommendList,
    photoSearchList: photoStore.photoSearchList,
    photoDetail: photoStore.photoDetail,
    getPhotoSource: photoStore.getPhotoSource,
    getPhotoItem: photoStore.getPhotoItem,

    // Song Actions
    songRecommendPlayist: songStore.songRecommendPlayist,
    songPlaylistDetail: songStore.songPlaylistDetail,
    songPlaylistPlayAll: songStore.songPlaylistPlayAll,
    songRecommendSong: songStore.songRecommendSong,
    songSearchSong: songStore.songSearchSong,
    songSearchPlaylist: songStore.songSearchPlaylist,
    getPlaylistInfo: songStore.getPlaylistInfo,
    getSongSource: songStore.getSongSource,

    // Book Actions
    bookRecommendList: bookStore.bookRecommendList,
    bookSearch: bookStore.bookSearch,
    bookDetail: bookStore.bookDetail,
    bookRead: bookStore.bookRead,
    cacheBookChapters: bookStore.cacheBookChapters,
    getBookSource: bookStore.getBookSource,
    getBookItem: bookStore.getBookItem,

    // Comic Actions
    comicRecommendList: comicStore.comicRecommendList,
    comicSearch: comicStore.comicSearch,
    comicDetail: comicStore.comicDetail,
    comicRead: comicStore.comicRead,
    getComicSource: comicStore.getComicSource,
    getComicItem: comicStore.getComicItem,

    // Video Actions
    videoRecommendList: videoStore.videoRecommendList,
    videoSearch: videoStore.videoSearch,
    videoDetail: videoStore.videoDetail,
    videoPlay: videoStore.videoPlay,
    getVideoSource: videoStore.getVideoSource,
    getVideoItem: videoStore.getVideoItem,

    // Subscribe Actions
    addSubscribeSource: subscribeSourceStore.addSubscribeSourceAction,
    addMarketSource: subscribeSourceStore.addMarketSource,
    addLocalSubscribeSource: subscribeSourceStore.addLocalSubscribeSource,
    updateSubscribeSources: subscribeSourceStore.updateSubscribeSources,
    loadSubscribeSources: subscribeSourceStore.loadSubscribeSources,
    addToSource: subscribeSourceStore.addToSource,
    removeFromSource: subscribeSourceStore.removeFromSource,
    getSource: subscribeSourceStore.getSource,
    removeSource: subscribeSourceStore.removeSource,
    localSourceId: subscribeSourceStore.localSourceId,

    // Extension Actions
    sourceClass: extensionStore.getSourceClass,

    clearData,
    clearCache,

    // Legacy check call
    checkAfterSubscribeLoaded: subscribeSourceStore.onLoaded,
  };
});
