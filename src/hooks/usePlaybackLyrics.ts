import type { SongInfo } from '@wuji-tauri/source-extension';
import type { Ref } from 'vue';
import type { Lyric } from '@/utils/lyric';
import { computed, ref, shallowRef, watch } from 'vue';
import { lyricIndex, orderedLyrics } from '@/utils/lyricPosition';

export function usePlaybackLyrics(
  playingSong: Ref<SongInfo | null>,
  audioCurrent: Ref<number>,
  isPlaying: Ref<boolean>,
  enabled: Ref<boolean>,
  getSongLyric: (song: SongInfo) => Promise<Lyric | undefined>,
) {
  const currentLyrics = shallowRef<Lyric>();
  const lyricsLoading = ref(false);
  const activeLyricIndex = computed(() => lyricIndex(currentLyrics.value ?? [], audioCurrent.value));
  const sessionLyric = computed(() => enabled.value
    ? currentLyrics.value?.[activeLyricIndex.value]?.lyric.trim() || ''
    : '');

  watch(playingSong, () => {
    currentLyrics.value = undefined;
    lyricsLoading.value = false;
  }, { flush: 'sync' });

  async function ensureCurrentLyrics() {
    const song = playingSong.value;
    if (!song?.id || lyricsLoading.value || currentLyrics.value)
      return;
    lyricsLoading.value = true;
    try {
      const lines = await getSongLyric(song);
      if (song === playingSong.value)
        currentLyrics.value = lines === undefined ? undefined : orderedLyrics(lines);
    }
    catch {
      if (song === playingSong.value)
        currentLyrics.value = undefined;
    }
    finally {
      if (song === playingSong.value)
        lyricsLoading.value = false;
    }
  }

  watch([isPlaying, enabled, playingSong], ([playing, showLyrics]) => {
    if (playing && showLyrics)
      void ensureCurrentLyrics();
  });

  return { currentLyrics, lyricsLoading, activeLyricIndex, sessionLyric, ensureCurrentLyrics };
}
