import type {
  VideoEpisode,
  VideoItem,
  VideoResource,
  VideoSource,
  VideoUrlMap,
} from '@wuji-tauri/source-extension';
import type { Ref } from 'vue';
import type { RetryAction } from './useRetryStrategy';
import type { ResolvePlayableVideoUrlResult } from '@/utils/videoPlayResolver';
import type { VideoProgress } from '@/utils/videoProgress';
import _ from 'lodash';
import { showFailToast } from 'vant';
import { ref, shallowRef } from 'vue';
import { usePageDataLoader } from '@/hooks/usePageDataLoader';
import {
  useSettingStore,
  useStore,
  useSubscribeSourceStore,
  useVideoShelfStore,
} from '@/store';
import { useCloudSyncScheduler } from '@/store/cloudSyncScheduler';
import { ensureSource } from '@/utils/sourceAccess';
import { recordSourceResult } from '@/utils/sourceHealth';
import {
  shouldFastPathWebviewFallback,
} from '@/utils/videoMediaType';
import {
  resolvePlayableVideoUrl,
  resolveUrlViaWebview,
  resolveVideoEpisodeUrl,
} from '@/utils/videoPlayResolver';
import { latestVideoProgress } from '@/utils/videoProgress';
import { RetryStrategy } from './useRetryStrategy';

// ─── 状态定义 ───

export type PlaybackStateKind
  = | 'idle'
    | 'loading-data'
    | 'fetching-url'
    | 'resolving'
    | 'playing'
    | 'retrying'
    | 'error';

/** 解析元数据：供投屏/下载对齐代理（WebView 嗅探 Referer 等） */
export interface ResolvedSrcMeta {
  rawUrl: string;
  webviewUsed: boolean;
}

// ─── 组合式函数 ───

export function usePlaybackStateMachine(options: {
  videoId: Ref<string>;
  sourceId: Ref<string>;
}) {
  const store = useStore();
  const subscribeStore = useSubscribeSourceStore();
  const shelfStore = useVideoShelfStore();
  const settings = useSettingStore();
  const sync = useCloudSyncScheduler();
  let displayedAt = 0;

  // --- 核心状态 ---
  const state = ref<PlaybackStateKind>('idle');
  const detailState = ref<'loading' | 'ready' | 'failed'>('loading');
  const videoSource = ref<VideoSource>();
  const videoItem = ref<VideoItem>();
  const playingResource = ref<VideoResource>();
  const playingEpisode = ref<VideoEpisode>();
  const resolvedSrc = ref<VideoUrlMap>();
  const resolvedSrcMeta = ref<ResolvedSrcMeta>();
  const shouldReload = ref(false);
  const errorMessage = ref<string>();

  // --- 内部 ---
  const retryStrategy = shallowRef(new RetryStrategy());
  let currentAbort: AbortController | null = null;

  const { run: runLoader } = usePageDataLoader({
    onFailed: () => showFailToast('加载失败，请检查网络或订阅源状态'),
  });

  // ─── 取消/信号管理 ───

  function beginTransition(): AbortSignal {
    currentAbort?.abort();
    currentAbort = new AbortController();
    return currentAbort.signal;
  }

  function abortCurrent() {
    currentAbort?.abort();
    currentAbort = null;
  }

  function isStale(signal: AbortSignal) {
    return signal.aborted;
  }

  // ─── URL 解析管线 ───

  function shouldAllowWebviewFallbackForRaw(raw: VideoUrlMap): boolean {
    return !!(
      raw.url
      && !raw.isLive
      && shouldFastPathWebviewFallback(raw.url)
      && !retryStrategy.value.hasWebviewTried(raw.url)
    );
  }

  function applyResolved(
    resolved: VideoUrlMap,
    signal: AbortSignal,
    meta?: { rawUrl?: string; webviewUsed?: boolean },
  ): boolean {
    if (isStale(signal))
      return false;
    if (meta?.webviewUsed && meta.rawUrl) {
      retryStrategy.value.markWebviewTried(meta.rawUrl);
    }
    retryStrategy.value.markResolvedType(resolved.url, resolved.type);
    resolvedSrc.value = resolved;
    if (meta?.rawUrl) {
      resolvedSrcMeta.value = {
        rawUrl: meta.rawUrl,
        webviewUsed: !!meta.webviewUsed,
      };
    }
    state.value = 'playing';
    return true;
  }

  async function resolveAndApply(
    src: VideoUrlMap,
    signal: AbortSignal,
    metaOverride?: { rawUrl?: string; webviewUsed?: boolean },
  ): Promise<boolean> {
    state.value = 'resolving';
    const { resolved, webviewUsed } = await resolvePlayableVideoUrl(src, {
      signal,
      allowWebviewFallback: shouldAllowWebviewFallbackForRaw(src),
    });
    return applyResolved(resolved, signal, {
      rawUrl: metaOverride?.rawUrl ?? src.url,
      webviewUsed: metaOverride?.webviewUsed ?? webviewUsed,
    });
  }

  // ─── 核心动作：获取播放 URL ───

  function resolveEpisode(resource: VideoResource, episode: VideoEpisode, signal: AbortSignal) {
    return resolveVideoEpisodeUrl({
      source: videoSource.value!,
      video: videoItem.value!,
      resource,
      episode,
      videoPlay: (s, v, r, e) => store.videoPlay(s, v, r, e),
      signal,
      allowWebviewFallback: shouldAllowWebviewFallbackForRaw,
    });
  }

  async function fetchPlayUrl(signal: AbortSignal): Promise<boolean> {
    if (!playingResource.value || !playingEpisode.value || !videoItem.value) {
      return false;
    }
    state.value = 'fetching-url';
    const startedAt = Date.now();

    try {
      state.value = 'resolving';
      const { raw, resolved, webviewUsed } = await resolveEpisode(playingResource.value, playingEpisode.value, signal);

      if (isStale(signal))
        return false;

      recordSourceResult(options.sourceId.value, 'resolve', 'resolved', Date.now() - startedAt);
      retryStrategy.value.resetForNewUrl(raw.url);
      return applyResolved(resolved, signal, {
        rawUrl: raw.url,
        webviewUsed,
      });
    }
    catch (error) {
      console.error('[Playback] resolve episode url error', error);
      if (isStale(signal))
        return false;
      state.value = 'error';
      recordSourceResult(options.sourceId.value, 'resolve', 'error', Date.now() - startedAt);
      errorMessage.value = '播放地址获取失败';
      showFailToast('播放地址获取失败');
      return false;
    }
  }

  // ─── 公开动作 ───

  function savedProgress() {
    return videoItem.value && latestVideoProgress(videoItem.value, [
      ...shelfStore.videoShelf.flatMap(s => s.videos),
      ...(settings.showViewHistory ? shelfStore.videoHistory : []),
    ]);
  }

  function restoreEpisode(saved: VideoProgress, result: ResolvePlayableVideoUrlResult) {
    const signal = beginTransition();
    playingResource.value = saved.resource;
    playingEpisode.value = saved.episode;
    saved.episode.lastWatchPosition = saved.position ?? 0;
    displayedAt = saved.time;
    retryStrategy.value.resetForNewUrl(result.raw.url);
    applyResolved(result.resolved, signal, { rawUrl: result.raw.url, webviewUsed: result.webviewUsed });
  }

  // 详情请求与进度检查并行。慢网时允许按本地记录播放。
  async function checkProgress() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        sync.refreshProgress('video'),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 2500);
        }),
      ]);
    }
    finally {
      clearTimeout(timer);
    }
  }

  /** 加载视频详情数据并开始播放 */
  async function loadVideo() {
    const signal = beginTransition();
    state.value = 'loading-data';
    detailState.value = 'loading';
    resolvedSrc.value = undefined;
    resolvedSrcMeta.value = undefined;

    await runLoader(async (loaderSignal) => {
      const combinedAborted = () => signal.aborted || loaderSignal.aborted;

      videoSource.value = undefined;
      videoItem.value = undefined;
      playingResource.value = undefined;
      playingEpisode.value = undefined;
      shouldReload.value = false;
      resolvedSrc.value = undefined;
      resolvedSrcMeta.value = undefined;

      if (!options.videoId.value || !options.sourceId.value) {
        showFailToast('跳转参数错误');
        shouldReload.value = true;
        return true;
      }

      const loaded = await subscribeStore.waitForLoaded();
      if (combinedAborted())
        return true;
      if (!loaded) {
        showFailToast('订阅源加载超时，请稍后重试');
        shouldReload.value = true;
        return true;
      }

      const ensured = await ensureSource(options.sourceId.value, 'video');
      if (combinedAborted())
        return true;
      if (!ensured.ok) {
        shouldReload.value = true;
        return true;
      }

      videoSource.value = ensured.source;
      videoItem.value = store.getVideoItem(ensured.source, options.videoId.value!);
      if (!videoItem.value) {
        shouldReload.value = true;
        return false;
      }

      const [detail] = await Promise.all([
        store.videoDetail(ensured.source, videoItem.value, { silent: true }),
        checkProgress(),
      ]);
      if (combinedAborted())
        return true;

      if (detail?.id !== videoItem.value?.id) {
        shouldReload.value = true;
        return false;
      }

      Object.assign(videoItem.value, detail);
      if (!videoItem.value) {
        shouldReload.value = true;
        return false;
      }

      detailState.value = 'ready';
      const hasContent
        = videoItem.value.resources?.length
          && videoItem.value.resources.some(r => r.episodes?.length);
      shouldReload.value = !hasContent;

      const saved = savedProgress();
      displayedAt = saved?.time ?? 0;
      playingResource.value = saved?.resource
        || _.find(
          videoItem.value.resources,
          resource => resource.id === videoItem.value?.lastWatchResourceId,
        ) || videoItem.value.resources?.[0];
      playingEpisode.value = saved?.episode
        || _.find(
          playingResource.value?.episodes,
          episode => episode.id === videoItem.value?.lastWatchEpisodeId,
        ) || playingResource.value?.episodes?.[0];

      if (combinedAborted())
        return true;

      if (playingResource.value && playingEpisode.value) {
        if (saved?.position != null)
          playingEpisode.value.lastWatchPosition = saved.position;
        await fetchPlayUrl(signal);
      }

      return true;
    });
    if (!signal.aborted && state.value === 'loading-data') {
      state.value = 'idle';
      if (detailState.value === 'loading') {
        detailState.value = 'failed';
        shouldReload.value = true;
      }
    }
  }

  /** 切换剧集 / 线路 */
  async function playEpisode(resource: VideoResource, episode: VideoEpisode) {
    const signal = beginTransition();
    retryStrategy.value.resetForNewUrl('');
    resolvedSrc.value = undefined;
    resolvedSrcMeta.value = undefined;

    playingResource.value = resource;
    playingEpisode.value = episode;
    if (await fetchPlayUrl(signal) && !signal.aborted && videoItem.value) {
      shelfStore.updateVideoPlayInfo(videoItem.value, { resource, episode });
      displayedAt = Date.now();
      void sync.flushNow();
    }
  }

  /** 切换整部视频（路由参数变化） */
  async function switchVideo() {
    retryStrategy.value.reset();
    resolvedSrc.value = undefined;
    resolvedSrcMeta.value = undefined;
    state.value = 'idle';
    await loadVideo();
  }

  /** 重试：播放错误后的自动/手动重试 */
  async function retry(action: RetryAction) {
    const signal = beginTransition();
    state.value = 'retrying';

    switch (action.type) {
      case 'switch-media-type': {
        const current = resolvedSrc.value;
        if (!current) {
          state.value = 'error';
          return;
        }
        const newSrc: VideoUrlMap = { ...current, type: action.nextType };
        console.warn(
          `[Playback] type ${current.type ?? '(none)'} failed, retry ${action.nextType}`,
        );
        try {
          await resolveAndApply(newSrc, signal);
        }
        catch {
          if (!isStale(signal)) {
            state.value = 'error';
            errorMessage.value = '播放失败';
          }
        }
        break;
      }
      case 'webview-fallback': {
        try {
          const playableUrl = await resolveUrlViaWebview(action.originalUrl, signal);
          if (isStale(signal))
            return;
          retryStrategy.value.markWebviewTried(action.originalUrl);
          if (!playableUrl) {
            state.value = 'error';
            errorMessage.value = '播放失败';
            return;
          }
          const nextSrc: VideoUrlMap = {
            ...(resolvedSrc.value || {}),
            url: playableUrl,
          };
          await resolveAndApply(nextSrc, signal, {
            rawUrl: action.originalUrl,
            webviewUsed: true,
          });
        }
        catch {
          if (!isStale(signal)) {
            state.value = 'error';
            errorMessage.value = '播放失败';
          }
        }
        break;
      }
      case 'refetch-url': {
        await fetchPlayUrl(signal);
        break;
      }
    }
  }

  /** 投屏失败时重新解析播放地址（含 WebView 回退） */
  async function refetchPlayUrlForCast(): Promise<boolean> {
    if (
      !playingResource.value
      || !playingEpisode.value
      || !videoItem.value
      || !videoSource.value
    ) {
      return false;
    }

    const abort = new AbortController();
    try {
      const { raw, resolved, webviewUsed } = await resolveVideoEpisodeUrl({
        source: videoSource.value,
        video: videoItem.value,
        resource: playingResource.value,
        episode: playingEpisode.value,
        videoPlay: (s, v, r, e) => store.videoPlay(s, v, r, e),
        signal: abort.signal,
        allowWebviewFallback: true,
      });
      if (!raw.url) {
        return false;
      }
      return applyResolved(resolved, abort.signal, {
        rawUrl: raw.url,
        webviewUsed,
      });
    }
    catch (error) {
      console.warn('[Playback] refetch for cast failed', error);
      return false;
    }
  }

  /** 从外部恢复已知的 src（KeepAlive 恢复时用） */
  function restoreSrc(src: VideoUrlMap) {
    resolvedSrc.value = src;
    detailState.value = 'ready';
    state.value = 'playing';
  }

  /** 完全重置（离开页面时） */
  function reset() {
    abortCurrent();
    retryStrategy.value.reset();
    state.value = 'idle';
    detailState.value = 'loading';
    videoSource.value = undefined;
    videoItem.value = undefined;
    playingResource.value = undefined;
    playingEpisode.value = undefined;
    resolvedSrc.value = undefined;
    resolvedSrcMeta.value = undefined;
    shouldReload.value = false;
    errorMessage.value = undefined;
  }

  return {
    // 状态（只读）
    state,
    detailState,
    videoSource,
    videoItem,
    playingResource,
    playingEpisode,
    resolvedSrc,
    resolvedSrcMeta,
    shouldReload,
    errorMessage,
    retryStrategy,

    // 动作
    loadVideo,
    savedProgress,
    displayedAt: () => displayedAt,
    resolveEpisode,
    restoreEpisode,
    playEpisode,
    switchVideo,
    retry,
    refetchPlayUrlForCast,
    restoreSrc,
    reset,
    abortCurrent,
  };
}
