import type { InjectionKey, Ref } from 'vue';
import type { SearchOutcome } from '@/utils/sourceListRequest';
import { onMountedOrActivated } from '@vant/use';
import { computed, onDeactivated, onUnmounted, provide, ref, watch } from 'vue';
import { invalidateHomeRecommend } from '@/utils/homeRecommend';
import { recordSourceResult } from '@/utils/sourceHealth';
import { beginListRequest, LIST_REQUEST_CONCURRENCY, searchOutcome } from '@/utils/sourceListRequest';

type Channel = 'list' | 'playlist' | 'songList';
interface Entry {
  name: string;
  state: 'loading' | SearchOutcome;
}
interface SearchStatus {
  entries: Ref<Entry[]>;
  retry: () => Promise<void>;
  recommendation: Ref<'loading' | 'empty' | 'unavailable' | undefined>;
  reload: () => Promise<void>;
}
export const searchKey: InjectionKey<SearchStatus> = Symbol('sourceSearch');

interface NamedSource { item: { id: string; name: string } }
type SearchActions<T> = Partial<Record<Channel, (source: T, text: string, signal: AbortSignal) => Promise<SearchOutcome | undefined>>>;

export function createSearchSession<T extends NamedSource>(
  sources: Ref<T[]>,
  keyword: Ref<string>,
  recommend: (force: boolean) => Promise<void>,
  actions: SearchActions<T>,
) {
  const entries = ref<Entry[]>([]);
  const channels = Object.keys(actions) as Channel[];
  const previous = new Map<T, Map<Channel, unknown>>();
  let controller: AbortController | undefined;
  let jobs: { source: T; channel: Channel; index: number }[] = [];

  function restore() {
    controller?.abort();
    controller = undefined;
    for (const [source, values] of previous) {
      for (const [key, value] of values) {
        beginListRequest(source, key);
        Reflect.set(source, key, value);
      }
    }
    previous.clear();
    jobs = [];
    entries.value = [];
  }

  async function run(retryOnly: boolean) {
    const text = keyword.value;
    if (!text) {
      const cached = previous.size > 0;
      const missing = sources.value.filter(source => channels.some(channel => !previous.get(source)?.get(channel)));
      restore();
      for (const source of missing)
        invalidateHomeRecommend(source.item.id);
      if (!cached || missing.length)
        await recommend(!cached);
      return;
    }

    if (!retryOnly) {
      controller?.abort();
      controller = new AbortController();
      jobs = [];
      const pending: Entry[] = [];
      for (const source of sources.value) {
        if (!previous.has(source))
          previous.set(source, new Map(channels.map(key => [key, Reflect.get(source, key)])));
        for (const channel of channels) {
          beginListRequest(source, channel);
          Reflect.set(source, channel, undefined);
          const suffix = channel === 'list' ? '' : channel === 'playlist' ? ' · 歌单' : ' · 歌曲';
          jobs.push({ source, channel, index: pending.length });
          pending.push({ name: source.item.name + suffix, state: 'loading' });
        }
      }
      entries.value = pending;
    }

    const signal = controller?.signal;
    if (!signal || signal.aborted)
      return;
    const batch = entries.value;
    const pending = retryOnly
      ? jobs.filter(job => batch[job.index].state === 'unavailable')
      : jobs;
    if (retryOnly) {
      for (const job of pending)
        batch[job.index].state = 'loading';
    }

    // 仅在有空位时派发，换关键词时剩余来源无需再经过全局请求队列。
    let cursor = 0;
    const worker = async () => {
      while (!signal.aborted && cursor < pending.length) {
        const { source, channel, index } = pending[cursor++];
        const startedAt = Date.now();
        let outcome: SearchOutcome;
        try {
          outcome = await actions[channel]!(source, text, signal) ?? 'unavailable';
        }
        catch {
          outcome = 'unavailable';
        }
        if (signal.aborted)
          return;
        batch[index].state = outcome;
        recordSourceResult(source.item.id, channel, outcome, Math.max(0, Date.now() - startedAt));
      }
    };
    const slots = Math.min(pending.length, LIST_REQUEST_CONCURRENCY);
    await Promise.all(Array.from({ length: slots }, worker));
  }

  return { entries, retry: () => run(true), search: () => run(false), restore };
}

export function useSourceSearch<T extends NamedSource>(
  sources: Ref<T[]>,
  keyword: Ref<string>,
  recommend: (force: boolean) => Promise<void>,
  actions: SearchActions<T>,
  waitForSources: () => Promise<boolean>,
) {
  const pending = ref(true);
  const loadError = ref(false);
  let version = 0;
  let active = false;
  let sourcesAdded = false;
  async function load(force: boolean) {
    const current = ++version;
    sourcesAdded = false;
    pending.value = true;
    loadError.value = false;
    try {
      const ready = await waitForSources();
      if (current !== version || !active || keyword.value)
        return;
      sourcesAdded = false;
      if (ready)
        await recommend(force);
      else
        loadError.value = true;
    }
    catch {
      if (current === version)
        loadError.value = true;
    }
    finally {
      if (current === version) {
        pending.value = false;
        // 推荐请求期间可能又收到云端新增源。等当前批次结束再补齐，避免取消在途请求。
        if (sourcesAdded && active && !keyword.value)
          void load(false);
      }
    }
  }

  const recommendation = computed<SearchStatus['recommendation']['value']>(() => {
    if (keyword.value || !sources.value.length)
      return;
    const channels = Object.keys(actions) as Channel[];
    let empty = false;
    for (const source of sources.value) {
      for (const channel of channels) {
        const result = searchOutcome(Reflect.get(source, channel));
        if (result === 'matches')
          return;
        if (result === 'empty')
          empty = true;
      }
    }
    if (pending.value)
      return 'loading';
    return empty && !loadError.value ? 'empty' : 'unavailable';
  });
  const session = createSearchSession(sources, keyword, load, actions);
  provide(searchKey, { ...session, recommendation, reload: () => load(true) });
  onMountedOrActivated(() => {
    active = true;
    if (!keyword.value)
      void load(false);
  });
  watch(() => sources.value.map(source => source.item.id), (ids, previous) => {
    if (!active || keyword.value)
      return;
    const known = new Set(previous);
    if (!ids.some(id => !known.has(id)))
      return;
    if (pending.value)
      sourcesAdded = true;
    else
      void load(false);
  });
  onDeactivated(() => {
    active = false;
  });
  onUnmounted(() => {
    active = false;
    session.restore();
  });
  return session.search;
}
