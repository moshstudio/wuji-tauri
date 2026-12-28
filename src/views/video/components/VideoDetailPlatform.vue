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
import { computed } from 'vue';
import SearchDialog from '@/components/media/SearchDialog.vue';
import VideoSwiper from '@/components/media/VideoSwiper.vue';
import AppVideoDetail from '@/layouts/app/video/VideoDetail.vue';
import DesktopVideoDetail from '@/layouts/desktop/video/VideoDetail.vue';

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
    :on-download="onDownload"
    :on-cast="onCast"
  >
    <VideoSwiper
      :prev-episode="prevEpisode ?? null"
      :next-episode="nextEpisode ?? null"
      :on-play-previous="async () => { await onPlayPrevious() }"
      :on-play-next="async () => { await onPlayNext() }"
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
    </VideoSwiper>
    <SearchDialog
      v-model:show="showSearchDialog"
      v-model:search-text="searchText"
      :playing-resource-id="playingResource?.id"
      :playing-episode-id="playingEpisode?.id"
      :filter-video-items="filterVideoItems"
      @play-searched-video="onPlaySearchedVideo"
    />
  </component>
</template>

<style scoped>
.video-loading { animation: video-enter 140ms 180ms backwards; }
@keyframes video-enter { from { opacity: 0; } }
</style>
