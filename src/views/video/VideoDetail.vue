<script setup lang="ts">
import type { VideoResource } from '@wuji-tauri/source-extension';
import { useDocumentVisibility, useEventListener } from '@vueuse/core';
import { storeToRefs } from 'pinia';
import { showConfirmDialog, showToast } from 'vant';
import { computed, onDeactivated, ref, toRefs, watch } from 'vue';
import { useRoute } from 'vue-router';
import EpisodeDownloadSheet from '@/components/download/EpisodeDownloadSheet.vue';
import CastDeviceSheet from '@/components/media/CastDeviceSheet.vue';
import CastFloatingBubble from '@/components/media/CastFloatingBubble.vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import { useVideoOverlayTarget } from '@/composables/useVideoOverlayTarget';
import { useForegroundProgress } from '@/hooks/useForegroundChapter';
import { useStatusBar } from '@/hooks/useStatusBar';
import {
  useDisplayStore,
  useDownloadStore,
} from '@/store';
import { useCloudSyncScheduler } from '@/store/cloudSyncScheduler';
import { activeCastDevice } from '@/utils/cast';
import { episodeAlternatives } from '@/utils/videoEpisode';
import { videoResumeTarget } from '@/utils/videoProgress';
import VideoDetailPlatform from '@/views/video/components/VideoDetailPlatform.vue';
import { usePlaybackStateMachine } from '@/views/video/composables/usePlaybackStateMachine';
import { useVideoCast } from '@/views/video/composables/useVideoCast';
import { useVideoDetailLifecycle } from '@/views/video/composables/useVideoDetailLifecycle';
import { useVideoEpisodeNav } from '@/views/video/composables/useVideoEpisodeNav';
import { useVideoSearchPlaylist } from '@/views/video/composables/useVideoSearchPlaylist';
import { useVideoShelfActions } from '@/views/video/composables/useVideoShelfActions';
import { useXgVideoPlayer } from '@/views/video/composables/useXgVideoPlayer';

const props = defineProps<{
  videoId: string;
  sourceId: string;
}>();
const { videoId, sourceId } = toRefs(props);

const playbackKey = computed(() => `${sourceId.value}-${videoId.value}`);

const overlayTarget = useVideoOverlayTarget();
const downloadStore = useDownloadStore();
const displayStore = useDisplayStore();
const { showVideoPlaylist: showPlaylist } = storeToRefs(displayStore);
// 普通模式的侧栏偏好与全屏临时抽屉分开，返回键仍由 backStore 统一处理。
let playlistBeforeFullscreen = showPlaylist.value;
watch(() => displayStore.fullScreenMode, (fullscreen) => {
  if (fullscreen) {
    playlistBeforeFullscreen = showPlaylist.value;
    showPlaylist.value = false;
  }
  else {
    showPlaylist.value = playlistBeforeFullscreen;
  }
}, { flush: 'sync' });

function closeDrawer() {
  if (displayStore.fullScreenMode)
    showPlaylist.value = false;
}

const videoElement = ref<HTMLElement>();

// ─── 1. 状态机：数据加载 + URL 获取 + 重试决策 ───
const machine = usePlaybackStateMachine({ videoId, sourceId });

// 先声明，避免在 player callbacks 中触发 no-use-before-define。
let episodeNav!: ReturnType<typeof useVideoEpisodeNav>;
let onVideoSrcForCastWarmup!: (newVideo: unknown) => void;

// ─── 2. Player 渲染层：只负责创建/销毁播放器 + 上报事件 ───
const player = useXgVideoPlayer({
  videoElement,
  resolvedSrc: machine.resolvedSrc,
  videoItem: machine.videoItem,
  playingResource: machine.playingResource,
  playingEpisode: machine.playingEpisode,
  callbacks: {
    onError: () => {
      // 同一次播放失败可能连续触发多次 ERROR，避免中断正在进行的重试。
      if (machine.state.value !== 'playing')
        return;
      const action = machine.retryStrategy.value.decideOnError(machine.resolvedSrc.value);
      if (action) {
        void machine.retry(action);
      }
      else if (machine.resolvedSrc.value?.url) {
        offerAlternatives();
      }
    },
    onEnded: () => episodeNav.playNext(),
    onRetryClick: () => void machine.retry({ type: 'refetch-url' }),
    onSrcApplied: newVideo => onVideoSrcForCastWarmup(newVideo),
  },
});

// ─── 3. 剧集导航 ───
episodeNav = useVideoEpisodeNav({
  videoItem: machine.videoItem,
  playingResource: machine.playingResource,
  playingEpisode: machine.playingEpisode,
  play: (resource, episode) => machine.playEpisode(resource, episode),
});

// ─── 4. 投屏 ───
const cast = useVideoCast({
  videoSrc: machine.resolvedSrc,
  castProxyMeta: machine.resolvedSrcMeta,
  videoItem: machine.videoItem,
  playingEpisode: machine.playingEpisode,
  videoPlayer: player.videoPlayer,
  nextEpisode: episodeNav.nextEpisode,
  playingResource: machine.playingResource,
  play: (resource, episode) => machine.playEpisode(resource, episode),
  refetchPlayUrl: () => machine.refetchPlayUrlForCast(),
});

onVideoSrcForCastWarmup = cast.onVideoSrcForCastWarmup as unknown as (
  newVideo: unknown,
) => void;

// ─── 5. 收藏 / 搜索 ───
const {
  inShelf,
  showAddShelfSheet,
  addShelfActions,
  onAddToShelf,
} = useVideoShelfActions(videoId, machine.videoItem);

const {
  showSearchDialog,
  searchText,
  filterVideoItems,
  playSearchedVideo,
} = useVideoSearchPlaylist(machine.videoItem, (r, e) => {
  closeDrawer();
  return machine.playEpisode(r, e);
});

const {
  showCastSheet,
  castDevices,
  castSearching,
  openCastSheet,
  onCastDeviceSelect,
  refreshCastDevices,
  onStopCast,
} = cast;

const { videoPlayer } = player;
const { prevEpisode, nextEpisode, playPrevious, playNext } = episodeNav;

const route = useRoute();
const visibility = useDocumentVisibility();
const sync = useCloudSyncScheduler();
const cancelResume = useForegroundProgress({
  visible: () => visibility.value === 'visible',
  reader() {
    if (route.name !== 'VideoDetail' || machine.state.value !== 'playing' || !videoPlayer.value?.paused
      || activeCastDevice.value || !machine.resolvedSrc.value?.url || machine.resolvedSrc.value.isLive
      || !machine.playingResource.value || !machine.playingEpisode.value) {
      return;
    }
    return JSON.stringify([sourceId.value, videoId.value, machine.playingResource.value.id, machine.playingEpisode.value.id]);
  },
  displayedAt: () => Math.max(machine.displayedAt(), player.displayedAt()),
  refresh: () => sync.refreshProgress('video'),
  target() {
    const resource = machine.playingResource.value;
    const episode = machine.playingEpisode.value;
    if (resource && episode)
      return videoResumeTarget(machine.savedProgress(), resource.id, episode.id, videoPlayer.value?.currentTime ?? 0);
  },
  async load({ saved, changeEpisode }, signal) {
    if (!changeEpisode)
      return { seek: true } as const;
    // 保留暂停画面，等新一集的播放地址可用后再替换。
    const result = await machine.resolveEpisode(saved.resource, saved.episode, signal);
    if (result.resolved.url && !result.resolved.isLive)
      return { result } as const;
  },
  display({ saved }, action) {
    if (action.result) {
      player.preparePausedSwitch();
      machine.restoreEpisode(saved, action.result);
    }
    else if (saved.position != null) {
      player.restorePosition(saved.position);
    }
  },
});
useEventListener(document, ['pointerdown', 'keydown', 'wheel'], cancelResume);
onDeactivated(cancelResume);

// ─── 6. 启动 watches ───
player.setupSrcWatch();
cast.setupCastReconnectWatch();

// ─── 7. 生命周期管理 ───
const lifecycle = useVideoDetailLifecycle({
  videoId,
  sourceId,
  videoSrc: machine.resolvedSrc,
  shouldReload: machine.shouldReload,
  hasNewerProgress: () => !activeCastDevice.value
    && (machine.savedProgress()?.time ?? 0) > Math.max(machine.displayedAt(), player.displayedAt()),
  loadData: () => machine.loadVideo(),
  pinControls: player.pinControls,
  resetControlsPinned: () => { player.controlsPinned.value = true; },
  destroyVideoPlayer: player.destroyVideoPlayer,
  initPlayerShell: () => player.initPlayerShell(),
  registerCastAutoNextHandler: cast.registerCastAutoNextHandler,
  teardownCast: cast.teardownCast,
  setKeyboardEnabled: player.setKeyboardEnabled,
});

// ─── 8. 路由参数变化 → 切换视频 ───
watch(
  [videoId, sourceId],
  () => {
    player.resetForRouteSwitch();
    videoElement.value = undefined;
    lifecycle.clearSavedPlayback();
    player.pinControls();
    void machine.switchVideo();
  },
  { immediate: true },
);

useStatusBar('#000000', 'light');

function openSearchDialog() {
  showSearchDialog.value = true;
}

const showAlternatives = ref(false);
const lineFailed = ref(false);
const alternateLines = computed(() => {
  const lines = machine.videoItem.value?.resources ?? [];
  return episodeAlternatives(lines, machine.playingResource.value, machine.playingEpisode.value)
    .map(line => ({ ...line, title: line.resource.title || `线路 ${lines.indexOf(line.resource) + 1}` }));
});
const canSwitchLine = computed(() => !machine.resolvedSrc.value?.isLive && !activeCastDevice.value && alternateLines.value.length > 0);
const resumeText = computed(() => {
  const seconds = Math.floor(machine.playingEpisode.value?.lastWatchPosition || 0);
  const title = machine.playingEpisode.value?.title;
  return seconds > 0
    ? `${title} · 从 ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} 继续播放`
    : `${title} · 选择其他线路播放`;
});

function offerAlternatives(failed = true) {
  if (!canSwitchLine.value)
    return;
  lineFailed.value = failed;
  showAlternatives.value = true;
}
function chooseLine() {
  offerAlternatives(false);
}
watch([machine.playingEpisode, machine.playingResource, canSwitchLine], () => {
  showAlternatives.value = false;
});
watch(machine.state, (state) => {
  if (state === 'error')
    offerAlternatives();
  else
    showAlternatives.value = false;
});
onDeactivated(() => {
  showAlternatives.value = false;
});
useAndroidOverlayBack(showAlternatives);

async function switchLine(resource: VideoResource) {
  // 选集面板列出全部线路，无法唯一匹配当前集时只浏览该线路。
  const alternative = alternateLines.value.find(line => line.resource.id === resource.id);
  if (!alternative || !canSwitchLine.value)
    return;
  showAlternatives.value = false;
  // 用户浏览线路时视频仍在播放，确认切换时再读取最新进度，包括刚回到开头的 0。
  alternative.episode.lastWatchPosition = machine.playingEpisode.value?.lastWatchPosition ?? 0;
  closeDrawer();
  await machine.playEpisode(alternative.resource, alternative.episode);
}

const downloadResource = ref<VideoResource>();
const showDownload = ref(false);
const adding = ref(false);
function resetDownload() {
  showDownload.value = false;
  downloadResource.value = undefined;
}
onDeactivated(resetDownload);
watch(playbackKey, resetDownload);

async function onDownload(targetResource: VideoResource) {
  if (!targetResource || !machine.videoItem.value || !machine.videoSource.value) {
    showToast({ message: '无法获取资源信息', teleport: overlayTarget });
    return;
  }
  if (machine.resolvedSrc.value?.isLive) {
    showConfirmDialog({
      teleport: overlayTarget,
      title: '提示',
      message: '直播流暂不支持下载，请尝试点播资源。',
      showCancelButton: false,
    });
    return;
  }
  if (!targetResource.episodes?.length) {
    showToast({ message: '当前线路没有可下载的剧集', teleport: overlayTarget });
    return;
  }
  downloadResource.value = targetResource;
  showDownload.value = true;
}

async function downloadSelected(ids: string[]) {
  if (adding.value || !machine.videoItem.value || !machine.videoSource.value || !downloadResource.value)
    return;
  adding.value = true;
  try {
    const added = await downloadStore.startVideoCollectionDownload(
      machine.videoItem.value,
      machine.videoSource.value,
      downloadResource.value,
      ids,
    );
    if (added)
      showDownload.value = false;
  }
  catch (error) {
    showToast({ message: error instanceof Error ? error.message : '添加下载任务失败', teleport: overlayTarget });
  }
  finally {
    adding.value = false;
  }
}
</script>

<template>
  <div class="h-full min-h-0 w-full min-w-0 overflow-hidden">
    <VideoDetailPlatform
      v-model:show-playlist="showPlaylist"
      v-model:video-element="videoElement"
      v-model:show-search-dialog="showSearchDialog"
      v-model:search-text="searchText"
      :variant="displayStore.isAppView ? 'app' : 'desktop'"
      :playback-key="playbackKey"
      :detail-state="machine.detailState.value"
      :playback-state="machine.state.value"
      :reload="machine.loadVideo"
      :player="videoPlayer"
      :video-item="machine.videoItem.value"
      :video-source="machine.videoSource.value"
      :playing-resource="machine.playingResource.value"
      :playing-episode="machine.playingEpisode.value"
      :video-src="machine.resolvedSrc.value"
      :play="(r, e) => machine.playEpisode(r, e)"
      :in-shelf="inShelf"
      :add-to-shelf="onAddToShelf"
      :show-search="openSearchDialog"
      :choose-line="canSwitchLine ? chooseLine : undefined"
      :switch-line="switchLine"
      :on-download="onDownload"
      :on-cast="openCastSheet"
      :prev-episode="prevEpisode"
      :next-episode="nextEpisode"
      :on-play-previous="playPrevious"
      :on-play-next="playNext"
      :filter-video-items="filterVideoItems"
      :on-play-searched-video="playSearchedVideo"
    />
    <van-action-sheet
      v-model:show="showAlternatives"
      class="media-sheet" :teleport="overlayTarget" :title="lineFailed ? '当前线路播放失败' : '切换播放线路'"
      :description="resumeText" cancel-text="暂不切换"
    >
      <button
        v-for="line in alternateLines" :key="line.resource.id" class="block w-full truncate px-4 py-3 text-center"
        @click="switchLine(line.resource)"
      >
        {{ line.title }} · {{ line.episode.title }}
      </button>
    </van-action-sheet>
    <van-action-sheet
      v-model:show="showAddShelfSheet" class="media-sheet"
      :teleport="overlayTarget"
      title="添加到收藏"
      :actions="addShelfActions"
    />
    <CastFloatingBubble
      v-if="displayStore.isAndroid && activeCastDevice && !showCastSheet"
      @click="openCastSheet"
    />
    <EpisodeDownloadSheet
      v-if="downloadResource"
      v-model:show="showDownload"
      :resource="downloadResource"
      :current="downloadResource.id === machine.playingResource.value?.id ? machine.playingEpisode.value?.id : undefined"
      :busy="adding"
      @download="downloadSelected"
    />
    <CastDeviceSheet
      v-if="displayStore.isAndroid"
      v-model:show="showCastSheet"
      :devices="castDevices"
      :loading="castSearching"
      :casting="!!activeCastDevice"
      :casting-device-name="activeCastDevice?.name"
      @select="onCastDeviceSelect"
      @refresh="refreshCastDevices"
      @stop="onStopCast"
    />
  </div>
</template>

<style scoped lang="less"></style>

<style lang="less">
/* WebView2 全屏播放时视频层可能盖住控件。用不改变亮度的滤镜让视频参与页面合成。 */
.xg-video-player.xgplayer-pc.xgplayer-is-fullscreen video {
  filter: brightness(1);
}
</style>
