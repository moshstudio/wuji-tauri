<script setup lang="ts">
import type { Lyric } from '@/utils/lyric';
import { usePreferredReducedMotion, useResizeObserver } from '@vueuse/core';
import { joinSongArtists, LoadImage, PlayPauseButton } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import { computed, nextTick, onActivated, ref, watch } from 'vue';
import PlayModeButton from '@/components/songbar/PlayModeButton.vue';
import SongSourcePicker from '@/components/songbar/SongSourcePicker.vue';
import TrackSkipButton from '@/components/songbar/TrackSkipButton.vue';
import { useSongShelfStore, useSongStore } from '@/store';
import { transTime } from '@/utils';
import { vSwap } from '@/utils/motion';
import { sameMedia } from '@/utils/shelfIdentity';

const props = defineProps<{
  lyric?: Lyric;
  activeIndex: number;
  loading: boolean;
  back: () => void;
  onDownload?: () => void;
}>();
const showPlayingList = defineModel<boolean>('showPlayingList', { required: true });
const player = useSongStore();
const shelves = useSongShelfStore();
const { playingSong: song } = storeToRefs(player);
const liked = computed(() => !!song.value?.id && shelves.songInLikeShelf(song.value));
const showLyric = ref(false);
const reducedMotion = usePreferredReducedMotion();
const failedCover = ref<string>();
const cover = computed(() => {
  const large = song.value?.bigPicUrl;
  return large && large !== failedCover.value ? large : song.value?.picUrl;
});
const artwork = ref('');
watch(cover, () => artwork.value = '');

// 复用 LoadImage 已处理过请求头的图片地址，背景和缩略图不再请求音乐源。
function onCoverLoad(event: Event) {
  if (event.target instanceof HTMLImageElement)
    artwork.value = event.target.currentSrc;
}

const showShelves = ref(false);
const actions = computed(() => shelves.songCreateShelf.map(({ playlist }) => {
  const list = playlist.list?.list ?? [];
  const exists = list.some(item => sameMedia(item, song.value));
  return { name: playlist.name, id: playlist.id, disabled: exists, subname: exists ? '已添加' : `共 ${list.length} 首` };
}));
const lyrics = ref<HTMLElement>();
const dragging = ref<number>();
const position = computed(() => dragging.value ?? player.audioCurrent);
function seek(value: number) {
  dragging.value = undefined;
  if (player.audioDuration > 0)
    player.seek(Math.min(value, player.audioDuration));
}

// 浏览器先触发 pointerup，回到拖动起点时不会再触发 change。
function finishDrag() {
  requestAnimationFrame(() => dragging.value = undefined);
}

async function follow(smooth = false) {
  await nextTick();
  const box = lyrics.value;
  if (!box?.clientHeight || (smooth && getComputedStyle(box).visibility === 'hidden'))
    return;
  const line = box.querySelector<HTMLElement>('[aria-current="true"]') ?? box.firstElementChild;
  if (line instanceof HTMLElement) {
    box.scrollTo({
      top: line.offsetTop - (box.clientHeight - line.offsetHeight) / 2,
      behavior: smooth && reducedMotion.value !== 'reduce' ? 'smooth' : 'instant',
    });
  }
}
watch(() => props.activeIndex, () => follow(true));
watch([() => props.lyric, showLyric], () => follow());
useResizeObserver(lyrics, () => follow());
onActivated(() => follow());
watch(song, () => {
  failedCover.value = undefined;
  showShelves.value = false;
  dragging.value = undefined;
});
</script>

<template>
  <div class="media-page player relative flex h-full min-h-0 flex-col overflow-hidden" aria-label="正在播放">
    <Transition name="artwork">
      <img v-if="artwork" :key="artwork" class="backdrop" :src="artwork" alt="">
    </Transition>
    <header class="player-header relative flex shrink-0 items-center justify-between">
      <button class="media-tool" aria-label="收起播放页" @click="back()">
        <van-icon name="arrow-down" size="22" />
      </button>
      <div v-if="song?.id && (lyric?.length || showLyric)" class="switcher flex" :class="{ 'show-lyrics': showLyric }" role="group" aria-label="播放视图">
        <button :aria-pressed="!showLyric" @click="showLyric = false">
          封面
        </button>
        <button :aria-pressed="showLyric" @click="showLyric = true">
          歌词
        </button>
      </div>
      <span class="player-title font-semibold">正在播放</span>
      <button class="media-tool" :disabled="!song?.id" aria-label="下载歌曲" title="下载歌曲" @click="onDownload?.()">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3v12m-5-5 5 5 5-5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
        </svg>
      </button>
    </header>
    <main class="stage relative" :class="{ 'show-lyrics': showLyric && song?.id }">
      <div class="art-panel">
        <div class="art-frame">
          <div class="art relative">
            <Transition name="artwork">
              <div v-if="cover" :key="cover" class="cover-image size-full" :class="{ ready: artwork }">
                <LoadImage
                  :src="cover" :headers="song.picHeaders"
                  fit="cover" width="100%" height="100%" @load="onCoverLoad" @error="failedCover = song.bigPicUrl"
                >
                  <template #error>
                    <span class="record" aria-hidden="true" />
                  </template>
                </LoadImage>
              </div>
              <span v-else class="record" aria-hidden="true" />
            </Transition>
            <button v-if="lyric?.length" class="open-lyrics absolute inset-0" aria-label="查看完整歌词" @click="showLyric = true" />
          </div>
        </div>
        <button v-if="lyric?.length" class="preview" @click="showLyric = true">
          <Transition name="preview-line">
            <span :key="activeIndex" class="truncate">{{ lyric[activeIndex]?.lyric || '查看歌词' }}</span>
          </Transition>
        </button>
        <span v-else-if="song?.id" class="preview">
          {{ loading ? '正在加载歌词' : '暂无歌词' }}
        </span>
      </div>
      <div v-if="lyric?.length" ref="lyrics" class="lyrics" aria-label="歌词" @click.self="follow(true)">
        <button
          v-for="(line, i) in lyric" :key="i" :aria-current="i === activeIndex ? 'true' : undefined"
          :disabled="!player.audioDuration" @click="seek(line.position / 1000)"
        >
          {{ line.lyric }}
        </button>
      </div>
      <div v-else-if="song?.id" class="lyric-status" role="status">
        <van-loading v-if="loading" size="18" color="currentColor" />
        {{ loading ? '正在加载歌词' : '暂无歌词' }}
      </div>
      <div class="controls">
        <div class="track flex items-center gap-1">
          <button v-if="artwork" class="thumbnail" aria-label="显示封面" @click="showLyric = false">
            <img class="size-full object-cover" :src="artwork" alt="">
          </button>
          <div v-swap="[song?.sourceId, song?.id]" class="min-w-0 flex-1">
            <h1 class="truncate" :title="song?.name">
              {{ song?.name || (song?.id ? '未知歌曲' : '等待播放') }}
            </h1>
            <div v-if="song?.id" class="mt-1 flex items-center gap-2 text-sm text-[--van-text-color-2]">
              <span class="truncate">{{ joinSongArtists(song.artists) || '未知歌手' }}</span>
              <SongSourcePicker />
            </div>
          </div>
          <button
            :disabled="!song?.id" :aria-label="liked ? '取消喜欢' : '喜欢'" :aria-pressed="liked"
            @click="liked ? shelves.removeSongFromShelf(song) : shelves.addSongToShelf(song)"
          >
            <Transition name="media-icon">
              <van-icon :key="Number(liked)" :name="liked ? 'like' : 'like-o'" :color="liked ? 'var(--van-danger-color)' : undefined" size="24" />
            </Transition>
          </button>
          <button :disabled="!song?.id" aria-label="添加到收藏夹" title="添加到收藏夹" @click="showShelves = true">
            <van-icon name="plus" size="22" />
          </button>
        </div>
        <input
          class="progress" type="range" min="0" :max="player.audioDuration || 1" :value="position"
          aria-label="播放进度" :aria-valuetext="transTime(position)" :disabled="!player.audioDuration"
          :style="{ '--played': `${100 * position / (player.audioDuration || 1)}%` }"
          @input="dragging = ($event.target as HTMLInputElement).valueAsNumber"
          @change="seek(($event.target as HTMLInputElement).valueAsNumber)"
          @pointerup="finishDrag" @pointercancel="dragging = undefined" @blur="dragging = undefined"
        >
        <div class="flex justify-between text-xs tabular-nums text-[--van-text-color-2]">
          <span>{{ transTime(position) }}</span>
          <span>{{ transTime(player.audioDuration) }}</span>
        </div>
        <div class="transport flex items-center justify-between">
          <PlayModeButton />
          <TrackSkipButton class="skip" previous />
          <PlayPauseButton
            class="primary" :size="30" :disabled="!song?.id" :loading="player.preparingSong"
            :is-playing="player.isPlaying" :play="() => player.onPlay()" :pause="() => player.onPause()"
          />
          <TrackSkipButton class="skip" />
          <button aria-label="播放队列" :aria-expanded="showPlayingList" @click="showPlayingList = true">
            <van-icon name="bars" size="24" />
          </button>
        </div>
      </div>
    </main>
    <van-action-sheet
      v-model:show="showShelves" class="media-sheet"
      teleport="body" :actions="actions" title="添加到收藏夹" cancel-text="取消" close-on-click-action
      :description="actions.length ? undefined : '请先在音乐收藏中新建歌单'"
      @select="item => shelves.addSongToShelf(song, item.id)"
    />
  </div>
</template>

<style scoped>
.player {
  container-type: size;
  background: linear-gradient(155deg, var(--media-song-soft), var(--van-background-2) 78%);
}
.backdrop {
  position: absolute;
  inset: -10%;
  width: 120%;
  max-width: none;
  height: 120%;
  object-fit: cover;
  filter: blur(60px) saturate(1.4);
  opacity: .21;
  mask-image: linear-gradient(black 10%, transparent 90%);
  pointer-events: none;
}
.player-header {
  height: clamp(44px, 9cqh, 68px);
  padding-inline: var(--media-gutter);
  font-size: 16px;
}
.player-header button, .track > button, .transport button {
  display: grid;
  place-items: center;
  flex: none;
  width: 42px;
  height: 42px;
  border-radius: 50%;
}
.player-header button:disabled, .controls button:disabled:not([aria-busy="true"]) { opacity: .45; }
.switcher { position: relative; }
.switcher button { width: 60px; color: var(--van-text-color-2); }
.switcher button[aria-pressed="true"] { color: var(--van-text-color); font-weight: 600; }
.switcher::after {
  content: '';
  position: absolute;
  left: calc(25% - 9px);
  bottom: 1px;
  width: 18px;
  height: 3px;
  background: var(--media-song);
  border-radius: 3px;
  pointer-events: none;
}
.switcher.show-lyrics::after { transform: translateX(60px); }
.stage {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template: "art" minmax(0, 1fr) "controls" auto / minmax(0, 1fr);
  width: min(86%, 420px);
  max-height: 800px;
  margin: auto;
  padding-block: clamp(8px, 3cqh, 32px) max(5cqh, env(safe-area-inset-bottom));
  row-gap: clamp(12px, 3cqh, 30px);
}
.art-panel {
  grid-area: art;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: clamp(16px, 4cqh, 36px);
  min-height: 0;
}
.art-frame {
  display: grid;
  place-items: center;
  container-type: size;
  flex: 0 1 100%;
  max-height: min(86cqw, 420px);
}
.art {
  width: min(100cqw, 100cqh);
  aspect-ratio: 1;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  overflow: hidden;
  border-radius: 5%;
  background: linear-gradient(145deg, var(--media-song-soft), var(--media-field));
  color: var(--media-song);
  box-shadow: 0 16px 32px -12px rgb(23 15 36 / 30%), 0 2px 6px rgb(0 0 0 / 6%);
  --van-image-placeholder-background: transparent;
  --van-image-error-icon-color: var(--media-song);
}
.art > :not(.open-lyrics) { grid-area: 1 / 1; }
@media (prefers-reduced-motion: no-preference) {
  .cover-image.ready :deep(.van-image__img) { animation: media-reveal 200ms ease-out; }
  .artwork-enter-active, .artwork-leave-active { transition: opacity 240ms; }
  .artwork-enter-from, .artwork-leave-to { opacity: 0; }
}
.record {
  width: 75%;
  aspect-ratio: 1;
  border-radius: 50%;
  background:
    radial-gradient(circle, var(--media-field) 3%, var(--media-song) 3.5% 21%, transparent 21.5%),
    repeating-radial-gradient(circle, transparent 0 2px, #ffffff0b 2px 3px),
    repeating-conic-gradient(from 25deg, #1a1920, #42414b 35deg, #1a1920 70deg 180deg);
  box-shadow: 0 5px 12px rgb(0 0 0 / 18%);
}
.preview {
  display: grid;
  flex: none;
  min-width: 0;
  overflow: hidden;
  text-align: center;
  color: var(--van-text-color-2);
  font-size: 15px;
  line-height: 32px;
}
.preview span { grid-area: 1 / 1; }
.lyrics {
  grid-area: art;
  position: relative;
  min-height: 0;
  overflow-y: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
  scrollbar-width: none;
  mask-image: linear-gradient(transparent, black 18%, black 82%, transparent);
}
.lyric-status {
  grid-area: art;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--van-text-color-2);
  font-size: 15px;
}
.lyrics::before, .lyrics::after { content: ''; display: block; height: 50%; }
.lyrics button {
  display: block;
  width: 100%;
  padding: 12px 0;
  font-size: clamp(18px, 2cqw, 23px);
  line-height: 1.55;
  text-align: left;
  color: var(--van-text-color-2);
  overflow-wrap: anywhere;
}
.lyrics button[aria-current] {
  font-size: clamp(22px, 2.45cqw, 28px);
  font-weight: 600;
  color: var(--van-text-color);
}
.controls { grid-area: controls; min-width: 0; }
.controls .thumbnail { border-radius: 7px; overflow: hidden; margin-right: 8px; width: 48px; height: 48px; }
.thumbnail img { min-width: 48px; }
.track h1 { font-size: clamp(22px, 3cqw, 26px); font-weight: 600; line-height: 1.3; }
.progress {
  appearance: none;
  display: block;
  width: 100%;
  height: 26px;
  margin-top: clamp(6px, 2cqh, 18px);
  background: transparent;
  cursor: pointer;
}
.progress::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 4px;
  background: linear-gradient(to right, var(--media-song) var(--played), var(--media-outline) var(--played));
}
.progress::-webkit-slider-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  margin-top: -4px;
  border-radius: 50%;
  background: var(--media-song);
}
.progress:focus-visible { outline: 2px solid var(--van-primary-color); }
.transport { margin-top: clamp(10px, 2cqh, 18px); }
.transport .primary {
  width: clamp(50px, 9cqh, 64px);
  height: auto;
  aspect-ratio: 1;
  background: var(--van-text-color);
  color: var(--van-background-2);
}
.transport button:first-child, .transport button:last-child { color: var(--van-text-color-2); }
.skip :deep(svg) { width: 27px; height: 27px; }
/* 切歌时歌词会短暂清空，分栏只由容器宽度决定。 */
@container (min-width: 680px) {
  .stage {
    width: min(88%, 980px);
    grid-template: "art lyrics" minmax(0, 1fr) "controls lyrics" auto / minmax(0, .88fr) minmax(0, 1fr);
    column-gap: clamp(36px, 8cqw, 112px);
    max-height: 740px;
    padding-bottom: 8cqh;
  }
  .lyrics, .lyric-status { grid-area: lyrics; }
  .switcher, .preview, .open-lyrics, .track > .thumbnail { display: none; }
}
@container (width < 680px) {
  .switcher + .player-title { display: none; }
  .show-lyrics .art-panel,
  .stage:not(.show-lyrics) :is(.lyrics, .lyric-status, .thumbnail) {
    visibility: hidden;
    opacity: 0;
    pointer-events: none;
  }
  .stage:not(.show-lyrics) .thumbnail { width: 0; margin-right: -4px; }
  @media (prefers-reduced-motion: no-preference) {
    .art-panel, .lyrics, .lyric-status {
      transition: opacity 180ms ease, transform 260ms cubic-bezier(.22, .75, .25, 1), visibility 180ms;
    }
    .show-lyrics .art-panel { transform: translateX(-5%) scale(.95); }
    .stage:not(.show-lyrics) :is(.lyrics, .lyric-status) { transform: translateX(6%); }
    .thumbnail {
      transition: width 240ms ease, margin-right 240ms ease, opacity 180ms, visibility 180ms;
    }
    .switcher::after { transition: transform 240ms cubic-bezier(.22, .75, .25, 1); }
    .switcher button { transition: color 180ms; }
  }
}
@container (max-height: 460px) {
  .preview { display: none; }
  .stage { padding-block: 4px 12px; gap: 10px 36px; }
  .transport { margin-top: 2px; }
  .progress { margin-top: 0; }
  .track h1 { font-size: 18px; }
}
@media (prefers-reduced-motion: no-preference) {
  .preview-line-enter-active, .preview-line-leave-active { transition: opacity 160ms, transform 200ms ease-out; }
  .preview-line-enter-from { opacity: 0; transform: translateY(8px); }
  .preview-line-leave-to { opacity: 0; transform: translateY(-8px); }
  .lyrics button { transition: color .2s; }
}
</style>
