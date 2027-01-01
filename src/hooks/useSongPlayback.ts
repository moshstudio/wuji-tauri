import type { SongExtension, SongInfo } from '@wuji-tauri/source-extension';
import type { Ref } from 'vue';
import type { SongSource } from '@/types';
import type { PlaybackSource, PreparedSong, Trial } from '@/utils/songPlayback';
import { useStorage } from '@vueuse/core';
import { fetch } from '@wuji-tauri/fetch';
import { cloneDeep } from 'lodash';
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { useExtensionStore } from '@/store/extensionStore';
import { useSettingStore } from '@/store/settingStore';
import { useSongCacheStore } from '@/store/songCacheStore';
import { songUrlToString } from '@/utils';
import { mediaKey, sameMedia } from '@/utils/shelfIdentity';
import { classifyTrial, markedTrial, matchSong, probeAudio, sourceOrder, trySongSources } from '@/utils/songPlayback';

interface SourceCheck {
  duration?: number;
  trial?: Trial;
  failed?: boolean;
}

async function withTimeout<T>(task: Promise<T>, ms = 10000): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([task, new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('音源请求超时')), ms);
    })]);
  }
  finally {
    window.clearTimeout(timer);
  }
}

export function useSongPlayback(original: Ref<SongInfo>, sources: Ref<SongSource[]>, player: Ref<HTMLAudioElement | undefined>) {
  const extensions = useExtensionStore();
  const settings = useSettingStore();
  const cache = useSongCacheStore();
  const active = shallowRef<PlaybackSource>();
  const checks = ref<Record<string, SourceCheck>>({});
  const enabled = computed(() => sources.value.filter(source => !source.item.disable));
  // 仅保存身份，避免持久化会过期的播放地址、请求头或歌词。
  const preferences = useStorage<Record<string, { id: string; sourceId: string; auto?: boolean }>>('songSourcePreferences', {});
  function preference(song: SongInfo) {
    const saved = preferences.value[mediaKey(song)];
    if (saved?.auto ? settings.songAutoSwitchSource : settings.songRememberSource)
      return saved;
  }
  let controller: AbortController | undefined;
  let activeUrl = '';

  function cancel() {
    controller?.abort();
    controller = undefined;
  }

  function reset() {
    cancel();
    if (activeUrl)
      URL.revokeObjectURL(activeUrl);
    activeUrl = '';
    active.value = undefined;
    checks.value = {};
  }
  watch(() => original.value && mediaKey(original.value), reset, { flush: 'sync' });
  onScopeDispose(reset);

  async function extension(id: string) {
    const source = enabled.value.find(s => s.item.id === id);
    if (source)
      return await extensions.getSourceClass(source.item) as SongExtension | null;
  }

  async function searchSource(song: SongInfo, sourceId: string) {
    if (sourceId === song.sourceId)
      return cloneDeep(song);
    if (!song.name)
      return;
    const search = async () => {
      const sc = await extension(sourceId);
      const results = await sc?.execSearchSongs(song.name!);
      const saved = preference(song);
      const match = matchSong(song, results?.list ?? [], saved?.sourceId === sourceId ? saved.id : undefined);
      if (match)
        return { ...cloneDeep(match), sourceId };
    };
    return withTimeout(search());
  }

  async function resolve(song: SongInfo) {
    const url = song.playUrl || await (await extension(song.sourceId))?.execGetSongUrl(song);
    if (typeof url === 'object' && url) {
      song.playHeaders = url.headers ?? song.playHeaders;
      song.lyric ||= url.lyric;
      if (markedTrial(url))
        song.isTrial = true;
      if (!song.playUrl)
        return url['128k'] || url['128'] || url['320k'] || url['320'] || url.flac || '';
    }
    return songUrlToString(url ?? undefined);
  }

  // 下载队列仅解析指定音源，不能改变正在播放的歌曲或音源偏好。
  async function getSongPlayUrl(song: SongInfo, options?: { silent?: boolean; switchSource?: false }) {
    const url = await withTimeout(resolve(song)).catch(() => '');
    if (markedTrial(song) || (options?.silent && url.startsWith('blob:')))
      return;
    return url || undefined;
  }

  function cachedIdentity(song: SongInfo, saved: { sourceId: string; id: string }): SongInfo {
    return { id: saved.id, sourceId: saved.sourceId, name: song.name, artists: song.artists, duration: song.duration };
  }

  async function downloadSong(song: SongInfo) {
    if (sameMedia(song, original.value)) {
      if (active.value)
        return active.value.trial ? undefined : cloneDeep(active.value.song);
      if (checks.value[mediaKey(song)]?.trial)
        return;
    }
    const saved = preference(song);
    if (saved && saved.sourceId !== song.sourceId && enabled.value.some(source => source.item.id === saved.sourceId)) {
      const selected = cachedIdentity(song, saved);
      if (await cache.getCachedSongFile(selected))
        return selected;
      const match = await searchSource(song, saved.sourceId).catch(() => undefined);
      if (match && sameMedia(match, saved) && !markedTrial(match) && !markedTrial(match.playUrl))
        return match;
    }
    if (!markedTrial(song) && !markedTrial(song.playUrl))
      return cloneDeep(song);
  }

  async function fromCache(song: SongInfo, signal: AbortSignal, reference = original.value): Promise<PreparedSong | undefined> {
    const buffer = await cache.getSongBuffer(song).catch(() => undefined);
    if (!buffer || signal.aborted)
      return;
    const blob = new Blob([new Uint8Array(buffer)], { type: 'audio/mpeg' });
    const duration = await probeAudio(blob, signal).catch(() => 0);
    if (signal.aborted)
      return;
    if (duration && !classifyTrial(reference, song, duration))
      return { blob, duration, song, cached: true };
    await cache.removeSong(song).catch(() => {});
  }

  async function load(song: SongInfo, signal: AbortSignal, bypass: boolean, skip: boolean, reference = original.value) {
    const key = mediaKey(song);
    const trial = () => {
      if (skip && (markedTrial(song) || markedTrial(song.playUrl))) {
        checks.value[key] = { trial: '试听' };
        return true;
      }
      return false;
    };
    if (signal.aborted || trial())
      return;
    if (!bypass) {
      const item = await fromCache(song, signal, reference);
      if (item || signal.aborted)
        return item;
    }
    const url = await withTimeout(resolve(song));
    if (signal.aborted || trial() || !url)
      return;
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener('abort', abort, { once: true });
    try {
      const download = async () => {
        const response = url.startsWith('blob:') || url.startsWith('data:')
          ? await window.fetch(url, { signal: request.signal })
          : await fetch(url, { headers: song.playHeaders, signal: request.signal, verify: false });
        if (!response.ok)
          throw new Error('无法获取音频');
        return response.blob();
      };
      const blob = await withTimeout(download(), 30000);
      const duration = await probeAudio(blob, signal);
      return { blob, duration, song, trial: classifyTrial(reference, song, duration), cached: false };
    }
    finally {
      signal.removeEventListener('abort', abort);
      request.abort();
    }
  }

  async function activate(item: PreparedSong, mode: PlaybackSource['mode'], signal: AbortSignal, resumeAt?: number) {
    const audio = player.value;
    if (!audio || signal.aborted)
      return false;
    const { song, duration, trial, blob } = item;
    const time = audio.currentTime;
    const resume = !audio.paused;
    const next = URL.createObjectURL(blob);
    try {
      audio.src = next;
      const position = resumeAt ?? time;
      if (position > 0 && position < duration - 1 && !trial && (resumeAt != null || !active.value?.trial))
        audio.currentTime = position;
      await audio.play();
      if (signal.aborted)
        return false;
      if (activeUrl)
        URL.revokeObjectURL(activeUrl);
      activeUrl = next;
      active.value = { song, duration, trial, mode };
      if (!trial && !item.cached)
        void cache.saveVerifiedSong(song, blob).catch(error => console.warn('写入音频缓存失败', error));
      if (!trial && (mode === 'manual' ? settings.songRememberSource : mode === 'auto')) {
        const key = mediaKey(original.value);
        const previous = preferences.value[key];
        if (mode === 'manual' || !previous || previous.auto)
          preferences.value[key] = { sourceId: song.sourceId, id: song.id, auto: mode === 'auto' };
      }
      return true;
    }
    catch (error) {
      if (!signal.aborted)
        checks.value[mediaKey(song)] = { failed: true };
      if (error instanceof DOMException && error.name === 'NotAllowedError')
        throw error;
      return false;
    }
    finally {
      if (activeUrl !== next) {
        URL.revokeObjectURL(next);
        if (audio.src === next) {
          if (activeUrl) {
            audio.src = activeUrl;
            audio.currentTime = time;
            if (resume && !signal.aborted)
              await audio.play().catch(() => {});
          }
          else {
            audio.removeAttribute('src');
            audio.load();
          }
        }
      }
    }
  }

  async function start(manual?: SongInfo, resumeAt?: number) {
    cancel();
    controller = new AbortController();
    const { signal } = controller;
    const song = cloneDeep(original.value);
    const saved = preference(song);
    const ids = manual ? [manual.sourceId] : sourceOrder(song.sourceId, enabled.value.map(s => s.item.id), saved?.sourceId, settings.songAutoSwitchSource);
    const skip = !manual && settings.songSkipTrials;
    let skipped = false;
    const prepare = async (id: string) => {
      let candidate: SongInfo | undefined;
      try {
        if (!manual && saved?.sourceId === id && id !== song.sourceId) {
          // 已验证的备用源可离线复用，不依赖再次搜索成功。
          const cached = await fromCache(cachedIdentity(song, saved), signal);
          if (cached || signal.aborted)
            return cached;
        }
        candidate = manual ? cloneDeep(manual) : await searchSource(song, id);
        if (!candidate || signal.aborted)
          return;
        const key = mediaKey(candidate);
        delete checks.value[key];
        const item = await load(candidate, signal, !!manual, skip);
        if (signal.aborted)
          return;
        if (item)
          checks.value[key] = { duration: item.duration, trial: item.trial };
        else if (checks.value[key]?.trial)
          skipped = true;
        else
          checks.value[key] = { failed: true };
        return item;
      }
      catch {
        if (candidate && !signal.aborted)
          checks.value[mediaKey(candidate)] = { failed: true };
      }
    };
    const result = await trySongSources(song, ids, prepare, (item) => {
      const mode = manual || (!saved?.auto && sameMedia(item.song, saved)) ? 'manual' : sameMedia(item.song, song) ? 'original' : 'auto';
      return activate(item, mode, signal, resumeAt);
    }, () => !signal.aborted, skip, saved?.auto ? undefined : saved?.sourceId);
    if (signal.aborted)
      return 'cancelled';
    return result === 'failed' && skipped ? 'trial' : result;
  }

  function currentBlob() {
    return activeUrl ? window.fetch(activeUrl).then(response => response.blob()) : undefined;
  }

  async function downloadSongAudio(reference: SongInfo, song: SongInfo) {
    if (markedTrial(song) || markedTrial(song.playUrl))
      return;
    const audio = await load(song, new AbortController().signal, false, false, reference);
    return audio && !audio.trial ? audio.blob : undefined;
  }

  return { start, cancel, active, checks, enabled, getSongPlayUrl, searchSource, currentBlob, downloadSong, downloadSongAudio };
}
