import type { BookExtension, ComicExtension, PhotoExtension, SongExtension, SongInfo, SubscribeItem, VideoExtension } from '@wuji-tauri/source-extension';
import type { Kind, ListData, MediaRow } from '@/utils/discovery';
import type { BatchState } from '@/utils/sourceBatch';
import { showToast } from 'vant';
import { computed, markRaw, onDeactivated, onUnmounted, ref, shallowReactive, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useDisplayStore, useExtensionStore, useSongStore, useStore, useSubscribeSourceStore } from '@/store';
import { mediaRows, rememberMedia } from '@/utils/discovery';
import { isFailure, runSourceBatch } from '@/utils/sourceBatch';
import { recordSourceResult } from '@/utils/sourceHealth';
import { searchOutcome } from '@/utils/sourceListRequest';

export const RECOMMENDATION_LIMIT = 12;

export interface SourceJob {
  source: SubscribeItem;
  kind: Kind;
  state: BatchState;
  elapsed?: number;
  rows: MediaRow[];
}

export function useMediaLibrary() {
  const store = useStore();
  const display = useDisplayStore();
  const router = useRouter();
  const songs = useSongStore();

  const groups = computed(() => [
    ...store.bookSources.map(s => ({ kind: 'book' as const, item: s.item, list: s.list })),
    ...store.comicSources.map(s => ({ kind: 'comic' as const, item: s.item, list: s.list })),
    ...store.videoSources.map(s => ({ kind: 'video' as const, item: s.item, list: s.list })),
    ...store.songSources.flatMap(s => [
      { kind: 'song' as const, item: s.item, list: s.songList },
      { kind: 'playlist' as const, item: s.item, list: s.playlist },
    ]),
    ...store.photoSources.map(s => ({ kind: 'photo' as const, item: s.item, list: s.list })),
  ].filter(group => !group.item.disable));

  const visible = computed(() => {
    const tabs = new Set(display.tabBarPages.filter(tab => tab.enable).map(tab => tab.name.toLowerCase()));
    return groups.value.filter(group => tabs.has(group.kind === 'playlist' ? 'song' : group.kind));
  });

  function open(row: MediaRow) {
    const { kind, sourceId, data } = row;
    if (!groups.value.some(group => group.kind === kind && group.item.id === sourceId)) {
      showToast('该来源已停用，请刷新后重试');
      return;
    }
    rememberMedia(row);
    if (kind === 'song') {
      const song = data as SongInfo;
      void songs.setPlayingList([song], song).catch(() => showToast('歌曲加载失败，请尝试其他来源'));
      return router.push({ name: 'SongPlayView' });
    }
    const [name, key] = {
      book: ['BookDetail', 'bookId'],
      comic: ['ComicDetail', 'comicId'],
      video: ['VideoDetail', 'videoId'],
      playlist: ['SongPlaylistDetail', 'playlistId'],
      photo: ['PhotoDetail', 'id'],
    }[kind];
    return router.push({ name, params: { sourceId, [key]: data.id } });
  }

  return { groups, visible, open };
}

export function useDiscovery(mode: 'search' | 'check' | 'recommend') {
  const library = useMediaLibrary();
  const extensions = useExtensionStore();
  const subscriptions = useSubscribeSourceStore();
  const eligible = mode === 'check' ? library.groups : library.visible;
  const jobs = ref<SourceJob[]>([]);
  const query = ref('');
  const error = ref('');
  const busy = ref(false);
  const failed = computed(() => jobs.value.filter(job => isFailure(job.state)));
  const finished = computed(() => jobs.value.filter(job => job.state !== 'waiting' && job.state !== 'loading' && job.state !== 'stopped').length);
  let active: AbortController | undefined;

  function stop() {
    active?.abort();
    active = undefined;
    busy.value = false;
    for (const job of jobs.value) {
      if (job.state === 'loading' || job.state === 'waiting')
        job.state = 'stopped';
    }
  }

  // 页面被缓存时也要移除已停用或已替换的来源，避免旧结果和重试沿用旧脚本。
  watch(eligible, (groups) => {
    if (!jobs.value.length)
      return;
    const sources = new Set(groups.map(group => group.item));
    const retained = jobs.value.filter(job => sources.has(job.source));
    if (retained.length !== jobs.value.length) {
      stop();
      jobs.value = retained;
    }
  });

  async function request(job: SourceJob, text: string, current: () => boolean): Promise<ListData | ListData[] | null | undefined> {
    const extension = await extensions.getSourceClass(job.source);
    if (!extension || !current())
      return;
    switch (job.kind) {
      case 'book': {
        const ext = extension as BookExtension;
        return text ? ext.execSearch(text, 1) : ext.execGetRecommendBooks(1);
      }
      case 'comic': {
        const ext = extension as ComicExtension;
        return text ? ext.execSearch(text, 1) : ext.execGetRecommendComics(1);
      }
      case 'video': {
        const ext = extension as VideoExtension;
        return text ? ext.execSearch(text, 1) : ext.execGetRecommendVideos(1);
      }
      case 'photo': {
        const ext = extension as PhotoExtension;
        return text ? ext.execSearch(text, 1) : ext.execGetRecommendList(1);
      }
      case 'song': {
        const ext = extension as SongExtension;
        return text ? ext.execSearchSongs(text, 1) : ext.execGetRecommendSongs(1);
      }
      case 'playlist': {
        const ext = extension as SongExtension;
        return text ? ext.execSearchPlaylists(text, 1) : ext.execGetRecommendPlaylists(1);
      }
    }
  }

  async function run(text = '', retry?: SourceJob[]) {
    stop();
    error.value = '';
    query.value = text.trim();
    if (!retry)
      jobs.value = [];
    if (mode === 'search' && !query.value)
      return;
    const controller = new AbortController();
    active = controller;
    busy.value = true;
    try {
      const loaded = await subscriptions.waitForLoaded(10000, false);
      if (controller.signal.aborted)
        return;
      if (!loaded) {
        error.value = '订阅源加载超时，请重试';
        return;
      }

      const groups = eligible.value;
      if (!retry) {
        jobs.value = groups.map(({ item, kind }) => shallowReactive<SourceJob>({
          kind,
          source: item,
          state: 'idle',
          rows: [],
        }));
      }
      const pending = retry ? retry.filter(job => jobs.value.includes(job)) : jobs.value;
      const keyword = query.value;
      await runSourceBatch(pending, controller.signal, (job, current) => request(job, keyword, current), (job, result) => {
        if (job.state !== 'timeout')
          job.state = searchOutcome(result);
        if (mode !== 'check')
          job.rows = markRaw(mediaRows(job.kind, job.source, result, mode === 'recommend' ? RECOMMENDATION_LIMIT : undefined));
        const channel = job.kind === 'playlist' ? 'playlist' : job.kind === 'song' ? 'songList' : 'list';
        const op = mode !== 'search' ? job.kind === 'playlist' ? 'checkPlaylist' : 'check' : channel;
        recordSourceResult(job.source.id, op, job.state, job.elapsed);
      });
    }
    catch {
      if (!controller.signal.aborted)
        error.value = '加载失败，请稍后重试';
    }
    finally {
      if (active === controller) {
        busy.value = false;
        active = undefined;
      }
    }
  }

  onDeactivated(stop);
  onUnmounted(stop);
  return { ...library, query, jobs, failed, error, busy, finished, stop, run };
}
