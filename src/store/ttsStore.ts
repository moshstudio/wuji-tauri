import type { PluginListener } from '@tauri-apps/api/core';
import type { WordTimelineItem } from '@/utils/edge-tts/wordTimeline';
import type { Voice } from '@/utils/tts/voices';
import type { CachedVoice } from '@/utils/tts/voiceStream';
import { useStorageAsync } from '@vueuse/core';
import { defineStore } from 'pinia';
import * as androidMedia from 'tauri-plugin-mediasession-api';
import { showFailToast, showToast } from 'vant';
import { onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { clearInterval, setInterval } from 'worker-timers';
import {
  findTimelineIndexAtChar,
  findTimelineIndexAtTime,
} from '@/utils/edge-tts/wordTimeline';
import { SimpleLRUCache } from '@/utils/lruCache';
import {
  handlePermissionRequest,
  MediaSessionPermissionType,
} from '@/utils/permissions';
import { createSharedTask } from '@/utils/sharedTask';
import { createTtsAudioEngine } from '@/utils/tts/audioEngine';
import { loadProxiedImageDataUrl } from '@/utils/tts/cover';
import { TTS_VOICES } from '@/utils/tts/voices';
import { loadForPlayback, readVoiceStream } from '@/utils/tts/voiceStream';
import { useBookStore } from './bookStore';
import { useDisplayStore } from './displayStore';
import { tauriAddPluginListener } from './utils';

export type { Voice } from '@/utils/tts/voices';

export interface TtsParagraph {
  chapterId: string;
  title?: string;
  index: number;
  content: string;
}

interface ReaderHandlers {
  next: () => void;
  prev: () => void;
  ended: (paragraph: TtsParagraph) => void;
}

export const useTTSStore = defineStore('ttsStore', () => {
  const displayStore = useDisplayStore();
  let engine: ReturnType<typeof createTtsAudioEngine> | undefined;

  const voices = ref<Voice[]>(TTS_VOICES);
  const selectedVoice = useStorageAsync<Voice>('ttsPlayVoice', TTS_VOICES[0]);
  const playbackRate = useStorageAsync<number>('ttsPlayBackRate', 1.0);

  const lruCache = new SimpleLRUCache<string, CachedVoice>(50, {
    maxWeight: 12 * 1024 * 1024,
    weight: voice => voice.blob.size,
  });
  const generating = createSharedTask<string, CachedVoice | undefined>();

  const isReading = ref(false);
  const speakingParagraph = ref<TtsParagraph>();
  const speakingCharIndex = ref(-1);
  const speakingCharEnd = ref(-1);
  let activeVoice = '';
  let activeRate = 0;
  let reader: ReaderHandlers | undefined;

  const autoStopEnable = useStorageAsync('ttsAutoStopEnable', false);
  const autoStopDuration = useStorageAsync('ttsAutoStopDuration', 30);
  const autoStopStartTime = ref(0);
  const autoStopOptions = reactive({
    get enable() {
      return autoStopEnable.value;
    },
    set enable(v: boolean) {
      autoStopEnable.value = v;
    },
    get duration() {
      return autoStopDuration.value;
    },
    set duration(v: number) {
      autoStopDuration.value = v;
    },
    get startTime() {
      return autoStopStartTime.value;
    },
    set startTime(v: number) {
      autoStopStartTime.value = v;
    },
  });

  /** 新的 playVoice 使旧的合成/开播回调全部失效 */
  let playGeneration = 0;
  let activeTimeline: WordTimelineItem[] = [];
  let seekStart = 0;
  let androidSessionReady = false;
  const androidPlugins: PluginListener[] = [];
  let lastSkipAt = 0;
  let coverCacheKey = '';
  let coverDataUrl: string | undefined;
  let coverLoadingKey = '';

  const charToSec = (charIndex: number): number | null => {
    if (!activeTimeline.length)
      return charIndex > 0 ? null : 0;
    const idx = findTimelineIndexAtChar(activeTimeline, Math.max(0, charIndex));
    if (idx < 0)
      return null;
    return activeTimeline[idx].startSec;
  };

  const applySpeakingChar = (charIndex: number) => {
    // 页首可能落在一个词中间。音频从词首播放，画面不能因此退回上一页。
    seekStart = Math.max(0, charIndex);
    if (!activeTimeline.length) {
      speakingCharIndex.value = seekStart;
      speakingCharEnd.value = speakingCharIndex.value;
      return;
    }
    const idx = findTimelineIndexAtChar(activeTimeline, Math.max(0, charIndex));
    if (idx < 0)
      return;
    speakingCharIndex.value = Math.max(seekStart, activeTimeline[idx].charStart);
    speakingCharEnd.value = activeTimeline[idx].charEnd;
  };

  const updateSpeakingFromTime = (currentTime: number) => {
    if (!activeTimeline.length)
      return;
    const idx = findTimelineIndexAtTime(activeTimeline, currentTime);
    if (idx < 0)
      return;
    const word = activeTimeline[idx];
    if (word.charEnd > seekStart) {
      speakingCharIndex.value = Math.max(seekStart, word.charStart);
      speakingCharEnd.value = word.charEnd;
    }
    return activeTimeline[idx + 1]?.startSec;
  };

  const sessionText = () => {
    const bookStore = useBookStore();
    const book = bookStore.readingBook;
    const chapter = bookStore.readingChapter;
    const snippet = speakingParagraph.value?.content.slice(0, 32);
    return {
      title:
        speakingParagraph.value?.title
        || chapter?.title
        || book?.title
        || snippet
        || '听书中',
      artist: book?.author || selectedVoice.value?.ChineseName || '听书',
      album: book?.title || '听书',
    };
  };

  const currentCoverKey = () => {
    const book = useBookStore().readingBook;
    if (!book?.cover)
      return '';
    return `${book.cover}\0${JSON.stringify(book.coverHeaders || {})}`;
  };

  const ensureCoverDataUrl = async () => {
    const key = currentCoverKey();
    if (!key)
      return undefined;
    if (coverCacheKey === key)
      return coverDataUrl;
    if (coverLoadingKey === key)
      return undefined;
    coverLoadingKey = key;
    try {
      const book = useBookStore().readingBook;
      if (!book?.cover)
        return undefined;
      const dataUrl = await loadProxiedImageDataUrl(
        book.cover,
        book.coverHeaders,
      );
      if (currentCoverKey() !== key)
        return undefined;
      coverCacheKey = key;
      coverDataUrl = dataUrl;
      return dataUrl;
    }
    catch {
      return undefined;
    }
    finally {
      if (coverLoadingKey === key)
        coverLoadingKey = '';
    }
  };

  const pushAndroidMetadata = async (cover?: string) => {
    const meta = sessionText();
    await androidMedia.setMetedata({
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
      ...(cover ? { cover } : {}),
    });
  };

  const syncAndroidSession = async (
    state: 'playing' | 'paused' | 'stopped',
  ) => {
    if (!displayStore.isAndroid)
      return;
    try {
      if (state === 'playing') {
        const key = currentCoverKey();
        const cachedCover = coverCacheKey === key ? coverDataUrl : undefined;
        await pushAndroidMetadata(cachedCover);
        void ensureCoverDataUrl().then((cover) => {
          if (cover && isReading.value)
            void pushAndroidMetadata(cover);
        });
      }
      await androidMedia.setPlaybackState({ state });
    }
    catch {
      // 桌面或权限未就绪时忽略
    }
  };

  const ensureAndroidSession = async () => {
    if (!displayStore.isAndroid || androidSessionReady)
      return;
    androidSessionReady = true;
    try {
      await handlePermissionRequest(
        MediaSessionPermissionType.ForegroundService,
      );
      await handlePermissionRequest(
        MediaSessionPermissionType.ForegroundServiceMediaPlayback,
      );
      await handlePermissionRequest(MediaSessionPermissionType.WakeLock);
    }
    catch {
      androidSessionReady = false;
    }
  };

  const pauseMusicForTts = async () => {
    const { useSongStore } = await import('./songStore');
    const songStore = useSongStore();
    if (songStore.isPlaying)
      await songStore.onPause();
  };

  const invalidatePlay = () => {
    playGeneration += 1;
    speakingParagraph.value = undefined;
    activeVoice = '';
    engine?.stop();
    speakingCharIndex.value = -1;
    speakingCharEnd.value = -1;
    activeTimeline = [];
  };

  const stop = () => {
    invalidatePlay();
    isReading.value = false;
    void syncAndroidSession('stopped');
  };

  async function loadVoice(message: string, voice: Voice, rate: number) {
    const { default: md5 } = await import('crypto-js/md5');
    const uid = md5(message + JSON.stringify(voice) + rate).toString();
    const cached = lruCache.get(uid);
    if (cached)
      return cached;

    return generating.run(uid, async () => {
      try {
        const { EdgeTTSClient } = await import('@/utils/edge-tts/edge-tts-client');
        const audio = await readVoiceStream(new EdgeTTSClient(), message, {
          voice: voice.Name,
          voiceLocale: voice.Locale!,
          rate: rate || 1.0,
        });
        if (audio)
          lruCache.set(uid, audio);
        return audio;
      }
      catch {
        return undefined;
      }
    });
  }

  const generateVoice = async (message: string) =>
    !!(await loadVoice(message, selectedVoice.value, playbackRate.value));

  // 重复文本也可能是另一章或另一段。只有正在播放的同一段才可直接跳转。
  async function playVoice(paragraph: TtsParagraph, seekCharIndex = 0) {
    const voice = selectedVoice.value;
    const rate = playbackRate.value;
    const current = speakingParagraph.value;
    if (current?.chapterId === paragraph.chapterId && current.index === paragraph.index
      && current.content === paragraph.content && activeVoice === voice.Name && activeRate === rate) {
      const sec = charToSec(seekCharIndex);
      if (sec != null && engine?.seek(sec)) {
        applySpeakingChar(seekCharIndex);
        return;
      }
    }

    const generation = ++playGeneration;
    const valid = () => generation === playGeneration && isReading.value;
    if (engine && !engine.element.ended)
      engine.stop();
    activeTimeline = [];
    activeVoice = '';
    isReading.value = true;
    speakingParagraph.value = paragraph;
    speakingCharIndex.value = Math.max(0, seekCharIndex);
    speakingCharEnd.value = speakingCharIndex.value;
    void pauseMusicForTts();
    void ensureAndroidSession().then(() => {
      if (valid())
        void syncAndroidSession('playing');
    });

    const message = paragraph.content;
    const load = (text: string) => loadForPlayback(() => loadVoice(text, voice, rate), valid);
    let cached = await load(message);
    if (!valid())
      return;
    // 没有词边界时，续读只合成未读部分，避免从段首重播。
    const partial = cached && !cached.timeline.length && seekCharIndex > 0;
    if (partial) {
      cached = await load(message.slice(seekCharIndex));
      if (!valid())
        return;
    }
    if (!cached) {
      showFailToast('语音生成多次失败，请稍后重试');
      stop();
      return;
    }

    activeTimeline = partial
      ? cached.timeline.map(word => ({ ...word, charStart: word.charStart + seekCharIndex, charEnd: word.charEnd + seekCharIndex }))
      : cached.timeline;
    if (!partial) {
      activeVoice = voice.Name;
      activeRate = rate;
    }
    applySpeakingChar(seekCharIndex);
    engine ??= createTtsAudioEngine();
    engine.play({
      blob: cached.blob,
      seekSec: partial ? 0 : charToSec(seekCharIndex) ?? 0,
      onEnded: () => {
        if (!valid())
          return;
        if (reader)
          reader.ended(paragraph);
        else
          stop();
      },
      onError: () => {
        if (!valid())
          return;
        showFailToast('语音播放失败');
        stop();
      },
      onTimeUpdate: (currentTime) => {
        if (valid())
          return updateSpeakingFromTime(currentTime);
      },
    });
  }

  // 切换阅读模式时保留音频，由当前阅读组件接手播完后的动作。
  function registerReader(handlers: ReaderHandlers) {
    reader = handlers;
    return () => {
      if (reader === handlers)
        reader = undefined;
    };
  }

  const runSkipHandler = (handler?: () => void) => {
    if (!isReading.value || !handler)
      return;
    const nowMs = Date.now();
    if (nowMs - lastSkipAt < 400)
      return;
    lastSkipAt = nowMs;
    handler();
  };

  const startAutoStopTimer = () => {
    autoStopOptions.startTime = Date.now();
  };

  watch([isReading, autoStopEnable, autoStopStartTime], ([reading, enabled, start], _, onCleanup) => {
    if (!reading || !enabled || !start)
      return;
    const timer = setInterval(() => {
      const remaining = Date.now() - start - autoStopOptions.duration * 60 * 1000;
      if (Math.ceil(remaining / 1000) === -10)
        showToast('听书将在10秒后停止');
      if (remaining >= 0)
        stop();
    }, 1000);
    onCleanup(() => clearInterval(timer));
  });

  onMounted(() => {
    if (!displayStore.isAndroid)
      return;

    const bind = (event: string, handler: () => void) => {
      tauriAddPluginListener('mediasession', event, handler).then((listener) => {
        androidPlugins.push(listener);
      });
    };
    bind('pause', () => {
      if (!isReading.value)
        return;
      engine?.pause();
      void syncAndroidSession('paused');
    });
    bind('play', () => {
      if (!isReading.value)
        return;
      engine?.resume();
      void syncAndroidSession('playing');
    });
    bind('stop', () => {
      if (!isReading.value)
        return;
      stop();
    });
    bind('nexttrack', () => runSkipHandler(reader?.next));
    bind('previoustrack', () => runSkipHandler(reader?.prev));
  });

  onUnmounted(() => {
    for (const plugin of androidPlugins)
      plugin.unregister();
    androidPlugins.length = 0;
  });

  return {
    voices,
    selectedVoice,
    playbackRate,
    generateVoice,
    playVoice,
    startAutoStopTimer,
    stop,
    invalidatePlay,
    isReading,
    registerReader,
    speakingParagraph,
    speakingCharIndex,
    speakingCharEnd,
    autoStopOptions,
  };
});
