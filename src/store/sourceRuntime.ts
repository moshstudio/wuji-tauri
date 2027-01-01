import type { Ref } from 'vue';
import type { Source, SubscribeItem, SubscribeSource } from '@/types';
import { storeToRefs } from 'pinia';
import { triggerRef } from 'vue';
import { SourceType } from '@/types';
import { forgetHomeRecommend, invalidateHomeRecommend } from '@/utils/homeRecommend';
import { reconcileSourceList } from '@/utils/subscribeSourceUpdate';
import { useBookStore } from './bookStore';
import { useComicStore } from './comicStore';
import { useExtensionStore } from './extensionStore';
import { usePhotoStore } from './photoStore';
import { useSongStore } from './songStore';
import { useVideoStore } from './videoStore';

export function useSourceRuntime(subscribeSources: Readonly<Ref<SubscribeSource[]>>) {
  const extensionStore = useExtensionStore();
  const bookStore = useBookStore();
  const comicStore = useComicStore();
  const photoStore = usePhotoStore();
  const songStore = useSongStore();
  const videoStore = useVideoStore();

  const { photoSources } = storeToRefs(photoStore);
  const { songSources } = storeToRefs(songStore);
  const { bookSources } = storeToRefs(bookStore);
  const { comicSources } = storeToRefs(comicStore);
  const { videoSources } = storeToRefs(videoStore);
  const sourceLists = new Map<string, Ref<Source[]>>([
    [SourceType.Photo, photoSources],
    [SourceType.Song, songSources],
    [SourceType.Book, bookSources],
    [SourceType.Comic, comicSources],
    [SourceType.Video, videoSources],
  ]);

  const getSource = (item: SubscribeItem) => {
    switch (item.type) {
      case SourceType.Photo:
        return photoStore.getPhotoSource(item.id);
      case SourceType.Song:
        return songStore.getSongSource(item.id);
      case SourceType.Book:
        return bookStore.getBookSource(item.id);
      case SourceType.Comic:
        return comicStore.getComicSource(item.id);
      case SourceType.Video:
        return videoStore.getVideoSource(item.id);
      default:
        return undefined;
    }
  };

  function removeSource(item: SubscribeItem) {
    removeFromSource(item.id, item.type);
  }

  function removeFromSource(itemId: string, sourceType: SourceType) {
    extensionStore.deleteSourceClass(itemId);
    forgetHomeRecommend(itemId);
    const list = sourceLists.get(sourceType);
    if (list)
      list.value = list.value.filter(source => source.item.id !== itemId);
  }

  function addToSource(source: Source, load: boolean = false) {
    const type = source.item.type.toLowerCase();
    const list = sourceLists.get(type);
    if (!list)
      return;
    extensionStore.deleteSourceClass(source.item.id);
    const existing = list.value.find(entry => entry.item.id === source.item.id);
    if (existing)
      existing.item = source.item;
    else
      list.value.push(source);
    triggerRef(list);

    if (!load)
      return;
    const target = existing || source;
    switch (type) {
      case SourceType.Photo:
        photoStore.photoRecommendList(target);
        break;
      case SourceType.Song:
        songStore.songRecommendPlayist(target);
        songStore.songRecommendSong(target);
        break;
      case SourceType.Book:
        bookStore.bookRecommendList(target);
        break;
      case SourceType.Comic:
        comicStore.comicRecommendList(target);
        break;
      case SourceType.Video:
        videoStore.videoRecommendList(target);
        break;
    }
  }

  /**
   * 仅将已启用的订阅项同步到各类型运行时 store，不拉取推荐内容。
   * 推荐内容由各列表页首次进入（或启用后首次返回）时按需加载。
   */
  function loadSubscribeSources() {
    const enabled = new Map<string, SubscribeItem[]>();
    for (const source of subscribeSources.value) {
      if (source.disable)
        continue;
      for (const item of source.detail?.urls || []) {
        if (item.disable)
          continue;
        const type = item.type.toLowerCase();
        const items = enabled.get(type) || [];
        items.push(item);
        enabled.set(type, items);
      }
    }
    for (const [type, list] of sourceLists) {
      const changes = reconcileSourceList(list.value, enabled.get(type) || []);
      for (const id of changes.removed) {
        extensionStore.deleteSourceClass(id);
        forgetHomeRecommend(id);
      }
      for (const id of changes.updated) {
        extensionStore.deleteSourceClass(id);
        invalidateHomeRecommend(id);
      }
      for (const id of changes.added)
        invalidateHomeRecommend(id);
      if (changes.sources !== list.value)
        list.value = changes.sources;
    }
  }

  return { getSource, removeSource, removeFromSource, addToSource, loadSubscribeSources };
}
