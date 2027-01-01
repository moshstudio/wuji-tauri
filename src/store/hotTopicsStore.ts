import type { HotItem, HotSource } from '@wuji-tauri/hot-api';
import { useStorage } from '@vueuse/core';
import { fetchHotSource, hotSources } from '@wuji-tauri/hot-api';
import { defineStore } from 'pinia';
import { computed, shallowReactive } from 'vue';

interface Board {
  items: HotItem['data'];
  updatedAt?: number;
  loadedAt: number;
  loading: boolean;
  failed: boolean;
}

const cacheDuration = 10 * 60 * 1000;

export function createHotTopics(request: (source: HotSource, refresh: boolean) => Promise<Pick<HotItem, 'data' | 'updateTime'>>) {
  const active = useStorage<HotSource>('home.hotSource', hotSources[0].id);
  if (!hotSources.some(source => source.id === active.value))
    active.value = hotSources[0].id;

  const boards = shallowReactive(new Map<HotSource, Board>());
  const current = computed(() => boards.get(active.value));

  async function load(refresh = false) {
    // 按发起请求时的来源写回，切换榜单不打断尚未返回的请求。
    const source = active.value;
    const previous = boards.get(source);
    if (previous?.loading)
      return;
    if (!refresh && previous && !previous.failed && Date.now() - previous.loadedAt < cacheDuration)
      return;

    const pending = { items: [], loadedAt: 0, ...previous, loading: true, failed: false };
    boards.set(source, pending);
    try {
      const { data, updateTime } = await request(source, refresh);
      if (!data.length && previous?.items.length) {
        boards.set(source, { ...previous, failed: true });
        return;
      }
      const time = Date.parse(updateTime);
      boards.set(source, {
        items: data,
        loadedAt: Date.now(),
        updatedAt: Number.isFinite(time) ? time : undefined,
        loading: false,
        failed: false,
      });
    }
    catch {
      boards.set(source, { ...pending, loading: false, failed: true });
    }
  }

  const updateLabel = computed(() => {
    if (current.value?.loading)
      return '刷新中…';
    if (current.value?.failed)
      return '刷新失败';
    const time = current.value?.updatedAt;
    if (!time)
      return '';
    const label = new Date(time).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    return `${label} 更新`;
  });

  return { active, current, updateLabel, load };
}

export const useHotTopicsStore = defineStore('hotTopics', () => createHotTopics(fetchHotSource));
