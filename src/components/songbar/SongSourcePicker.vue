<script setup lang="ts">
import type { SongInfo } from '@wuji-tauri/source-extension';
import { joinSongArtists } from '@wuji-tauri/components';
import pLimit from 'p-limit';
import { computed, onDeactivated, ref, watch } from 'vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import { useSongStore } from '@/store';
import { transTime } from '@/utils';
import { mediaKey, sameMedia } from '@/utils/shelfIdentity';
import { classifyTrial, songSeconds } from '@/utils/songPlayback';

interface Row {
  id: string;
  name: string;
  song?: SongInfo;
  state?: '搜索中' | '未匹配' | '搜索失败';
}

const player = useSongStore();
const song = computed(() => player.playingSong);
const active = computed(() => player.playbackSource);
const label = computed(() => {
  const source = active.value?.song ?? song.value;
  return player.getSongSource(source.sourceId)?.item.name || source.sourceId || '选择音源';
});
const badge = computed(() => {
  if (active.value?.trial)
    return active.value.trial;
  if (active.value?.mode === 'auto')
    return '自动换源';
  if (!active.value && !player.preparingSong && Object.values(player.playbackChecks).some(check => check.trial))
    return '仅试听';
  return '';
});
const visible = ref(false);
const rows = ref<Row[]>([]);
const switching = ref('');
let version = 0;

const options = computed(() => rows.value.map((row) => {
  const item = row.song;
  const selected = !!item && sameMedia(item, active.value?.song);
  const check = item && player.playbackChecks[mediaKey(item)];
  const duration = selected ? active.value?.duration : check?.duration || songSeconds(item?.duration);
  const trial = selected ? active.value?.trial : check?.trial || (item && classifyTrial(song.value, item, duration || 0));
  const status = row.state || (check?.failed ? '播放失败 · 重试' : trial || (check?.duration ? '可播放' : '待验证'));
  return { ...row, selected, duration, trial, status };
}));

function search() {
  const ticket = ++version;
  const original = song.value;
  const current = active.value?.song;
  const sources = player.playbackSources.map(({ item }) => ({ id: item.id, name: item.name }));
  if (current && !sources.some(source => source.id === current.sourceId))
    sources.unshift({ id: current.sourceId, name: label.value });
  rows.value = sources.map(({ id, name }) => {
    const item = current?.sourceId === id ? current : original.sourceId === id ? original : undefined;
    return { id, name, song: item, state: item ? undefined : '搜索中' };
  });
  const limit = pLimit(3);
  for (const row of rows.value) {
    if (row.song)
      continue;
    void limit(async () => {
      if (version !== ticket)
        return;
      try {
        const result = await player.searchPlaybackSource(original, row.id);
        if (version === ticket) {
          row.song = result;
          row.state = result ? undefined : '未匹配';
        }
      }
      catch {
        if (version === ticket)
          row.state = '搜索失败';
      }
    });
  }
}

async function select(item: SongInfo) {
  if (switching.value)
    return;
  const ticket = version;
  switching.value = item.sourceId;
  try {
    if (await player.switchPlaybackSource(item) && ticket === version)
      visible.value = false;
  }
  finally {
    switching.value = '';
  }
}

useAndroidOverlayBack(visible);
watch(visible, (open) => {
  if (open) {
    search();
  }
  else {
    version++;
    rows.value = [];
  }
});
watch(song, () => visible.value = false);
onDeactivated(() => visible.value = false);
</script>

<template>
  <button
    class="source-link" :aria-label="`切换音源，${label} ${badge}`" :title="`切换音源 · ${label}`"
    :aria-expanded="visible" @click="visible = true"
  >
    <span class="truncate">{{ label }}</span>
    <span v-if="badge" class="shrink-0 text-xs">{{ badge }}</span>
    <van-icon name="exchange" class="shrink-0" size="15" />
  </button>
  <van-action-sheet v-model:show="visible" class="media-sheet" teleport="body" title="切换音源">
    <div class="source-panel">
      <div class="flex items-center gap-3 pb-3">
        <div class="min-w-0 flex-1">
          <div class="truncate font-semibold">
            {{ song?.name }}
          </div>
          <div class="truncate text-xs text-[--van-text-color-2]">
            {{ joinSongArtists(song?.artists) }}
          </div>
        </div>
        <button class="media-action" :disabled="!!switching" @click="search">
          <van-icon name="replay" /> 重新搜索
        </button>
      </div>
      <p v-if="!options.length" class="py-5 text-center text-[--van-text-color-2]">
        暂无已启用的音乐源
      </p>
      <button
        v-for="row in options" :key="row.id" class="source-row"
        :aria-current="row.selected || undefined" :disabled="!row.song || !!switching || row.selected"
        @click="row.song && select(row.song)"
      >
        <van-loading v-if="switching === row.id || row.state === '搜索中'" size="18" />
        <van-icon v-else :name="row.selected ? 'checked' : 'music-o'" size="18" />
        <span class="min-w-0 flex-1 truncate">
          {{ row.name }}
          <small v-if="row.id === song?.sourceId" class="ml-1 text-xs">原音源</small>
        </span>
        <span class="text-xs tabular-nums">{{ row.duration ? transTime(row.duration) : '– –' }}</span>
        <span class="status" :class="{ trial: row.trial }">
          {{ switching === row.id ? '切换中' : row.selected ? row.trial || '当前音源' : row.status }}
        </span>
      </button>
      <p v-if="options.length" class="mt-3 text-xs leading-5 text-[--van-text-color-2]">
        选择后验证实际音频。试听片段不会保存为完整歌曲。
      </p>
    </div>
  </van-action-sheet>
</template>

<style scoped>
.source-link {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 62%;
  gap: 4px;
  color: var(--media-song);
  font-size: 13px;
  line-height: 24px;
}
.source-panel { padding: 4px var(--media-gutter) 20px; font-size: 14px; }
.source-row {
  display: flex;
  width: 100%;
  gap: 10px;
  align-items: center;
  min-height: 52px;
  border-top: 1px solid var(--van-border-color);
  text-align: left;
}
.source-row:disabled { color: var(--van-text-color-2); }
.source-row[aria-current] { color: var(--media-song); font-weight: 600; }
.status { min-width: 6em; text-align: right; font-size: 12px; }
.trial { color: var(--van-warning-color); }
</style>
