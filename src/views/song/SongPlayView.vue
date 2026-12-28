<script setup lang="ts">
import type { Lyric } from '@/utils/lyric';
import { storeToRefs } from 'pinia';
import { showFailToast, showLoadingToast } from 'vant';
import { computed, ref, watch } from 'vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import AppSongPlayView from '@/layouts/app/song/SongPlayView.vue';
import DesktopSongPlayView from '@/layouts/desktop/song/SongPlayView.vue';
import { useDisplayStore, useDownloadStore, useSongStore } from '@/store';
import { useBackStore } from '@/store/backStore';
import { lyricIndex, orderedLyrics } from '@/utils/lyricPosition';

const downloadStore = useDownloadStore();

const backStore = useBackStore();
const displayStore = useDisplayStore();
const songStore = useSongStore();
const { playingSong, audioCurrent } = storeToRefs(songStore);
const { showSongPlayingList } = storeToRefs(displayStore);

const lyric = ref<Lyric>();
const loading = ref(false);
const activeIndex = computed(() => lyricIndex(lyric.value ?? [], audioCurrent.value));
watch(playingSong, async (song, _, onCleanup) => {
  let stale = false;
  onCleanup(() => stale = true);
  lyric.value = undefined;
  loading.value = !!song?.id;
  if (!loading.value)
    return;
  try {
    const lines = await songStore.getSongLyric(song);
    if (!stale)
      lyric.value = orderedLyrics(lines);
  }
  catch {
    if (!stale)
      lyric.value = [];
  }
  finally {
    if (!stale)
      loading.value = false;
  }
}, { immediate: true });

async function onDownload() {
  const current = songStore.playbackSource;
  const original = playingSong.value;
  if (original?.id) {
    if (current?.trial || (!current && Object.values(songStore.playbackChecks).some(check => check.trial))) {
      showFailToast('当前仅有试听片段，请先切换音源');
      return;
    }
    const t = showLoadingToast({ message: '正在解析音乐地址', duration: 0 });
    try {
      const song = current?.song ?? await songStore.resolveDownloadSong(original);
      const audio = song && (current ? await songStore.currentSongBlob() : await songStore.downloadSongAudio(original, song));
      t.close();
      if (song && audio) {
        await downloadStore.directDownloadMusic(song, audio);
      }
      else {
        showFailToast('未获取到完整音频，请尝试其他音源');
      }
    }
    catch {
      t.close();
      showFailToast('解析失败');
    }
  }
}
</script>

<template>
  <PlatformSwitch>
    <template #app>
      <AppSongPlayView
        v-model:show-playing-list="showSongPlayingList"
        :lyric="lyric"
        :active-index="activeIndex"
        :loading="loading"
        :back="backStore.back"
        :on-download="onDownload"
      />
    </template>
    <template #desktop>
      <DesktopSongPlayView
        v-model:show-playing-list="showSongPlayingList"
        :lyric="lyric"
        :active-index="activeIndex"
        :loading="loading"
        :back="backStore.back"
        :on-download="onDownload"
      />
    </template>
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
