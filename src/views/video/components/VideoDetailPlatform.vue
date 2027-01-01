<script setup lang="ts">
import type {
  VideoEpisode,
  VideoItem,
  VideoResource,
  VideoSource,
  VideoUrlMap,
} from '@wuji-tauri/source-extension';
import type Player from 'xgplayer';
import type { PlaybackStateKind } from '../composables/usePlaybackStateMachine';
import { computed, ref } from 'vue';
import SearchDialog from '@/components/media/SearchDialog.vue';
import VideoGestureSettings from '@/components/media/VideoGestureSettings.vue';
import VideoGestureSurface from '@/components/media/VideoGestureSurface.vue';
import { useVideoOverlayTarget } from '@/composables/useVideoOverlayTarget';
import AppVideoDetail from '@/layouts/app/video/VideoDetail.vue';
import DesktopVideoDetail from '@/layouts/desktop/video/VideoDetail.vue';
import { formatEpisodeTitle } from '@/utils/videoEpisode';

const props = defineProps<{
  detailState: 'loading' | 'ready' | 'failed';
  playbackState: PlaybackStateKind;
  reload: () => Promise<void>;
  variant: 'app' | 'desktop';
  playbackKey?: string;
  player?: Player;
  videoItem?: VideoItem;
  videoSource?: VideoSource;
  playingResource?: VideoResource;
  playingEpisode?: VideoEpisode;
  videoSrc?: VideoUrlMap;
  inShelf?: boolean;
  play: (resource: VideoResource, episode: VideoEpisode) => Promise<void>;
  addToShelf: () => void;
  showSearch: () => void;
  chooseLine?: () => void;
  switchLine: (resource: VideoResource) => Promise<void>;
  onDownload: (resource: VideoResource) => void;
  onCast: () => void;
  prevEpisode: VideoEpisode | null | undefined;
  nextEpisode: VideoEpisode | null | undefined;
  onPlayPrevious: () => void | Promise<void>;
  onPlayNext: () => void | Promise<void>;
  filterVideoItems: Array<{
    resourceTitle: string;
    resourceId: string;
    episodeTitle: string;
    episodeId: string;
  }> | undefined;
  onPlaySearchedVideo: (resourceId: string, episodeId: string) => void;
}>();

const loadingText = computed(() => {
  if (props.detailState === 'loading')
    return '正在加载视频详情';
  if (props.playbackState === 'retrying')
    return '正在重试播放';
  if (props.playbackState === 'fetching-url' || props.playbackState === 'resolving')
    return '正在获取播放地址';
  return '';
});

const failureText = computed(() => {
  if (props.detailState === 'failed')
    return '视频详情加载失败';
  if (props.playbackState === 'error' && !props.videoSrc)
    return '播放地址获取失败';
  if (props.detailState === 'ready' && !props.videoItem?.resources?.some(line => line.episodes?.length))
    return '暂无可播放的剧集';
  return '';
});

function retryPlayback() {
  if (props.playbackState === 'error' && props.playingResource && props.playingEpisode)
    return props.play(props.playingResource, props.playingEpisode);
  return props.reload();
}

const showPlaylist = defineModel<boolean>('showPlaylist', { required: true });
const showSearchDialog = defineModel<boolean>('showSearchDialog', {
  required: true,
});
const searchText = defineModel<string>('searchText', { required: true });
const videoElement = defineModel<HTMLElement | undefined>('videoElement');
const overlayTarget = useVideoOverlayTarget();
const gestureSettings = ref(false);
// 每次解析新地址都会重建 xgplayer。挂到当前实例的控件栏，跟随原生控件一起显隐。
const topBar = computed(() => props.player?.root?.querySelector<HTMLElement>('.xg-top-bar'));
const leftBar = computed(() => props.player?.root?.querySelector<HTMLElement>('.xg-left-grid'));
const rightBar = computed(() => props.player?.root?.querySelector<HTMLElement>('.xg-right-grid'));

function setVideoEl(el: Element | null | { $el?: Element } | undefined) {
  const node = el && '$el' in el ? el.$el : el;
  videoElement.value = (node as HTMLElement) || undefined;
}
</script>

<template>
  <component
    :is="variant === 'app' ? AppVideoDetail : DesktopVideoDetail"
    v-model:show-playlist="showPlaylist"
    :player="player"
    :detail-state="detailState"
    :reload="reload"
    :video-item="videoItem"
    :video-source="videoSource"
    :playing-resource="playingResource"
    :playing-episode="playingEpisode"
    :video-src="videoSrc"
    :play="play"
    :in-shelf="inShelf"
    :add-to-shelf="addToShelf"
    :show-search="showSearch"
    :switch-line="switchLine"
    :on-download="onDownload"
    :on-cast="onCast"
  >
    <VideoGestureSurface
      :player="player" :live="videoSrc?.isLive"
      :prev-episode="prevEpisode" :next-episode="nextEpisode"
      :on-play-previous="onPlayPrevious" :on-play-next="onPlayNext"
    >
      <div
        :key="playbackKey"
        :ref="setVideoEl"
        class="xg-video-player !relative !h-full !w-full flex-grow"
      />
      <div v-if="loadingText || failureText" role="status" :class="{ 'video-loading': loadingText }" class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 text-sm text-white">
        <van-loading v-if="loadingText" color="white" text-color="white" size="20">
          {{ loadingText }}
        </van-loading>
        <template v-else>
          {{ failureText }}
          <van-button class="pointer-events-auto" size="small" round @click.stop="retryPlayback">
            重新加载
          </van-button>
        </template>
      </div>
    </VideoGestureSurface>
    <VideoGestureSettings v-model:show="gestureSettings" />
    <Teleport v-if="topBar" :to="topBar">
      <span class="player-title truncate">{{ formatEpisodeTitle(videoItem, playingEpisode) }}</span>
      <button class="player-action gesture-settings" title="视频播放手势" aria-label="视频播放手势" @click.stop="gestureSettings = true">
        <van-icon name="setting-o" size="20" />
      </button>
      <button v-if="!showPlaylist && chooseLine" class="player-action line-button" :title="playingResource?.title" @click.stop="chooseLine()">
        <van-icon name="exchange" /> 换线路
      </button>
    </Teleport>
    <Teleport v-if="leftBar && !videoSrc?.isLive && (prevEpisode || nextEpisode)" :to="leftBar">
      <button class="player-action previous" aria-label="上一集" :title="prevEpisode ? `上一集 · ${prevEpisode.title}` : '已是第一集'" :disabled="!prevEpisode" @click.stop="onPlayPrevious()">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 4h2v16H4zM20 4 8 12l12 8z" /></svg>
      </button>
      <button class="player-action next" aria-label="下一集" :title="nextEpisode ? `下一集 · ${nextEpisode.title}` : '已是最后一集'" :disabled="!nextEpisode" @click.stop="onPlayNext()">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18 4h2v16h-2zM4 4l12 8-12 8z" /></svg>
      </button>
    </Teleport>
    <Teleport v-if="rightBar" :to="rightBar">
      <button class="player-action" :aria-expanded="showPlaylist" @click.stop="showPlaylist = !showPlaylist">
        选集
      </button>
    </Teleport>
    <SearchDialog
      v-model:show="showSearchDialog"
      v-model:search-text="searchText"
      :teleport="overlayTarget"
      :playing-resource-id="playingResource?.id"
      :playing-episode-id="playingEpisode?.id"
      :filter-video-items="filterVideoItems"
      @play-searched-video="onPlaySearchedVideo"
    />
  </component>
</template>

<style scoped>
.xg-video-player { container-type: inline-size; }
.xg-video-player :deep(.xg-top-bar) {
  left: 0;
  right: 0;
  background: linear-gradient(#0009, transparent);
}
.player-title { flex: 1; color: white; font-size: 14px; line-height: 40px; margin: 10px 8px 0; }
.player-action {
  color: white;
  font-size: 14px;
  line-height: 1;
  min-width: 40px;
  height: 40px;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 4px;
  border-radius: 6px;
  flex: none;
}
.player-action:enabled:hover { background: #ffffff24; }
.player-action:disabled { opacity: .35; cursor: default; }
.gesture-settings { margin-top: 10px; }
.line-button { padding: 0 10px; margin-top: 12px; height: 34px; background: #0005; }
.xg-video-player :deep(.xg-left-grid .xgplayer-time) { order: 1; }
/* 暂停时控制栏常驻，倍速侧栏需要盖住它。 */
.xg-video-player :deep(.xg-options-list.xg-side-list) { z-index: 12; }
@container (max-width: 540px) {
  /* 窄屏让进度条单独占一行，给带小时的时间和切集按钮留出空间。 */
  .xg-video-player :deep(.flex-controls .xg-inner-controls) { justify-content: space-between; }
  .xg-video-player :deep(.flex-controls .xg-center-grid) {
    position: absolute;
    top: -32px;
    height: 32px;
  }
  .xg-video-player :deep(.flex-controls .xgplayer-progress) { height: 100%; }
  .xg-video-player :deep(.xg-left-grid xg-icon) { margin-left: 4px; }
  .xg-video-player :deep(.xg-right-grid xg-icon) { margin-right: 4px; }
  .xg-video-player :deep(.xgplayer-time) { font-size: 12px; }
  .xg-video-player :deep(.xg-top-bar) { padding: 0 8px; }
}
@container (max-width: 390px) {
  .previous:disabled, .previous:has(+ .next:enabled), .next:disabled { display: none; }
  .xg-video-player :deep(.xgplayer-volume) { display: none; }
}
.video-loading { animation: video-enter 140ms 180ms backwards; }
@keyframes video-enter { from { opacity: 0; } }
</style>
