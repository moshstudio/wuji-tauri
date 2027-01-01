<script setup lang="ts">
import type {
  VideoEpisode,
  VideoItem,
  VideoResource,
  VideoSource,
  VideoUrlMap,
} from '@wuji-tauri/source-extension';
import type { TabsInstance } from 'vant';
import type Player from 'xgplayer';
import { Icon } from '@iconify/vue';
import { useElementSize } from '@vueuse/core';
import { computed, nextTick, ref, useSlots, watch } from 'vue';
import MembershipFeatureWrap from '@/components/badge/MembershipFeatureWrap.vue';
import ContentState from '@/components/ContentState.vue';
import { useDisplayStore } from '@/store';
import { MembershipFeature } from '@/utils/membershipBadge';
import { scrollToCenter, vSwap } from '@/utils/motion';
import { episodeGroups, getEpisodeIndex } from '@/utils/videoEpisode';

const props = withDefaults(
  defineProps<{
    player?: Player;
    videoItem?: VideoItem;
    detailState?: 'loading' | 'ready' | 'failed';
    reload?: () => void;
    videoSource?: VideoSource;
    playingResource?: VideoResource;
    playingEpisode?: VideoEpisode;
    videoSrc?: VideoUrlMap;
    inShelf?: boolean;
    preview?: boolean;
    play?: (resource: VideoResource, episode: VideoEpisode) => Promise<void>;
    addToShelf?: (video: VideoItem) => void;
    onDownload?: (resource: VideoResource) => void;
    onCast?: () => void;
    showSearch?: () => void;
    switchLine?: (resource: VideoResource) => Promise<void>;
    onPreviewEpisode?: (
      resource: VideoResource,
      episode: VideoEpisode,
    ) => void;
    onPreviewResource?: (resource: VideoResource) => void;
  }>(),
  {
    inShelf: false,
    preview: false,
  },
);
const showPlaylist = defineModel<boolean>('showPlaylist', {
  default: false,
});
const slots = useSlots();
const hasPlayerSlot = computed(() => !!slots.default);
const displayStore = useDisplayStore();
const active = ref(0);
const reversed = ref(false);
const groupStart = ref(0);
const groupBar = ref<HTMLElement>();
const panel = ref<HTMLElement>();
const tabs = ref<TabsInstance>();
const resources = computed(() => props.videoItem?.resources ?? []);
const selected = computed(() => resources.value[active.value]);
const episodes = computed(() => selected.value?.episodes ?? []);
const groups = computed(() => episodeGroups(episodes.value.length, reversed.value));
const group = computed(() => groups.value.find(g => g.start === groupStart.value) ?? groups.value[0]);
const visibleEpisodes = computed(() => {
  const range = group.value;
  if (!range)
    return [];
  const list = episodes.value.slice(range.start, range.end);
  return reversed.value ? list.reverse() : list;
});
const metadata = computed(() => {
  const item = props.videoItem;
  const tags = Array.isArray(item?.tags) ? item.tags.join(' / ') : item?.tags;
  return [item?.releaseDate, item?.country, item?.duration, tags].filter(Boolean).join(' · ');
});
const drawer = computed(() => !props.preview && displayStore.fullScreenMode);
const container = ref<HTMLElement>();
const { width } = useElementSize(container);
const stacked = computed(() => !props.preview && !drawer.value && (displayStore.isAppView || width.value < 680));

function revealGroup() {
  const bar = groupBar.value;
  const current = bar?.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (bar && current)
    bar.scrollLeft = current.offsetLeft - (bar.clientWidth - current.offsetWidth) / 2;
}
function selectGroup(start: number) {
  groupStart.value = start;
  if (panel.value)
    panel.value.scrollTop = 0;
  void nextTick(revealGroup);
}
function followGroup() {
  const index = selected.value?.id === props.playingResource?.id
    ? getEpisodeIndex(episodes.value, props.playingEpisode?.id)
    : -1;
  const match = groups.value.find(g => g.start <= index && index < g.end);
  selectGroup(match?.start ?? groups.value[0]?.start ?? 0);
}
watch([selected, () => episodes.value.length], followGroup);
watch([resources, () => props.playingResource?.id, () => props.playingEpisode?.id, showPlaylist], () => {
  void locate(false);
}, { immediate: true });
watch(reversed, () => nextTick(revealGroup));
watch([() => props.videoItem?.id, () => props.videoItem?.sourceId], () => {
  reversed.value = false;
  if (panel.value)
    panel.value.scrollTop = 0;
});

function revealCurrent(smooth = false) {
  const current = panel.value?.querySelector<HTMLElement>('[aria-current="true"]');
  if (current && panel.value && (smooth || current.getBoundingClientRect().bottom > panel.value.getBoundingClientRect().bottom))
    scrollToCenter(current, smooth);
}
async function locate(smooth = true) {
  active.value = Math.max(0, resources.value.findIndex(r => r.id === props.playingResource?.id));
  followGroup();
  await nextTick();
  if (!panel.value)
    return;
  revealCurrent(smooth);
  // 首次加载字体时中文标题可能重新换行，等字体稳定后校正位置。
  if (!smooth && document.fonts?.status === 'loading') {
    const top = panel.value.scrollTop;
    await document.fonts.ready;
    if (panel.value?.scrollTop === top)
      revealCurrent();
  }
}
function onPanelOpen() {
  tabs.value?.resize();
  revealGroup();
  revealCurrent();
}
function scrollGroups(event: WheelEvent) {
  const bar = groupBar.value;
  if (!bar || event.deltaX || event.shiftKey || event.ctrlKey)
    return;
  const before = bar.scrollLeft;
  bar.scrollLeft += event.deltaY;
  if (bar.scrollLeft !== before)
    event.preventDefault();
}
function changeTab(index: number | string) {
  const resource = resources.value[Number(index)];
  if (!resource)
    return;
  if (props.preview)
    props.onPreviewResource?.(resource);
  else
    void props.switchLine?.(resource);
}
const longTitles = computed(() => visibleEpisodes.value.some(episode => (episode.title?.length ?? 0) > 6));
const shortTitles = computed(() => visibleEpisodes.value.every(episode => /^(?:第\s*)?\d{1,3}(?:\s*集)?$/.test(episode.title)));

function playEpisode(episode: VideoEpisode) {
  const resource = selected.value;
  if (!resource)
    return;
  if (props.preview) {
    props.onPreviewEpisode?.(resource, episode);
  }
  else {
    if (drawer.value)
      showPlaylist.value = false;
    if (resource.id !== props.playingResource?.id || episode.id !== props.playingEpisode?.id || !props.videoSrc)
      void props.play?.(resource, episode);
  }
}
</script>

<template>
  <div
    ref="container"
    class="xgplayer-container relative grid h-full min-h-0 w-full overflow-hidden"
    :class="[preview ? 'bg-[--van-background-2]' : 'bg-black', { stacked, drawer }]"
    :style="preview
      ? { gridTemplateRows: hasPlayerSlot ? 'auto minmax(0, 1fr)' : 'minmax(0, 1fr)' }
      : stacked
        ? { gridTemplateRows: showPlaylist ? `min(${width * 9 / 16}px, 60%) minmax(0, 1fr)` : '100% minmax(0, 0fr)' }
        : { gridTemplateColumns: showPlaylist && !drawer ? 'minmax(0, 1fr) clamp(min(280px, 45%), 32%, 400px)' : 'minmax(0, 1fr) 0px' }"
  >
    <slot />
    <button v-if="drawer && showPlaylist" class="absolute inset-0 z-20 bg-black/30" aria-label="收起选集" @click="showPlaylist = false" />
    <Transition name="playlist" @after-enter="onPanelOpen">
      <aside v-if="preview || showPlaylist" class="video-list media-page flex min-w-0 min-h-0 flex-col overflow-hidden">
        <div v-if="!preview" class="toolbar van-hairline--bottom">
          <span class="media-title mr-auto truncate">选集</span>
          <button :aria-label="inShelf ? '管理收藏' : '收藏'" :aria-pressed="inShelf" @click="videoItem && addToShelf?.(videoItem)">
            <Transition name="media-icon">
              <van-icon :key="Number(inShelf)" :name="inShelf ? 'like' : 'like-o'" :color="inShelf ? 'var(--van-danger-color)' : undefined" />
            </Transition>
          </button>
          <button v-if="displayStore.isAndroid" aria-label="投屏" @click="onCast?.()">
            <MembershipFeatureWrap :feature="MembershipFeature.VideoCast">
              <Icon icon="mdi:cast" width="20" />
            </MembershipFeatureWrap>
          </button>
          <button aria-label="下载当前线路" title="下载当前线路" :disabled="!episodes.length" @click="selected && onDownload?.(selected)">
            <van-icon name="down" />
          </button>
          <button aria-label="搜索剧集" title="搜索剧集" @click="showSearch?.()">
            <van-icon name="search" />
          </button>
          <button aria-label="关闭选集" @click="showPlaylist = false">
            <van-icon name="cross" />
          </button>
        </div>
        <div ref="panel" class="min-h-0 flex-1 overflow-y-auto px-[--media-gutter] pb-4">
          <div v-if="videoItem && !drawer" class="flex flex-col gap-1.5 py-3 text-[13px] leading-5 text-[--van-text-color-2]">
            <h2 class="media-page-title break-all text-[--van-text-color]">
              {{ videoItem.title }}
            </h2>
            <p v-if="metadata">
              {{ metadata }}
            </p>
            <p v-if="videoItem.director">
              导演 {{ videoItem.director }}
            </p>
            <p v-if="videoItem.intro" class="whitespace-pre-line break-words">
              {{ videoItem.intro }}
            </p>
          </div>
          <ContentState v-if="detailState === 'loading'" loading title="正在获取播放线路" />
          <ContentState v-else-if="detailState === 'failed'" error title="详情加载失败" action="重试" @action="reload?.()" />
          <template v-else-if="resources.length">
            <div class="sticky top-0 z-[1] bg-[--van-background-2] pb-1">
              <van-tabs v-if="resources.length > 1" ref="tabs" v-model:active="active" shrink :ellipsis="false" @change="changeTab">
                <van-tab v-for="(resource, index) in resources" :key="resource.id" :name="index" :title="resource.title || String(index + 1)" />
              </van-tabs>
              <div class="flex items-center gap-1 text-sm text-[--van-text-color-2]">
                <span class="media-count mr-auto shrink-0">{{ episodes.length }} 集</span>
                <button v-if="playingEpisode && !preview" class="min-w-0 truncate p-2 text-[--van-primary-color]" title="定位当前播放" @click="locate()">
                  <van-icon name="location-o" /> 正在播放 {{ playingEpisode.title }}
                </button>
                <button v-if="episodes.length > 1" class="media-tool" @click="reversed = !reversed">
                  <van-icon :key="Number(reversed)" class="media-reveal" :name="reversed ? 'descending' : 'ascending'" /> {{ reversed ? '倒序' : '正序' }}
                </button>
              </div>
              <div v-if="groups.length > 1" ref="groupBar" class="group-bar" aria-label="剧集分组" @wheel="scrollGroups">
                <button v-for="range in groups" :key="range.start" :aria-pressed="group?.start === range.start" @click="selectGroup(range.start)">
                  {{ range.label }}
                </button>
              </div>
            </div>
            <div v-if="episodes.length" v-swap="[active, reversed, groupStart]" class="episodes media-reveal" :class="{ named: longTitles, compact: shortTitles }">
              <button
                v-for="episode in visibleEpisodes" :key="episode.id" class="truncate"
                :aria-current="selected?.id === playingResource?.id && episode.id === playingEpisode?.id ? 'true' : undefined"
                :title="episode.title" @click="playEpisode(episode)"
              >
                {{ episode.title }}
              </button>
            </div>
            <ContentState v-else title="这条线路暂无剧集" icon="video-o" />
          </template>
          <ContentState v-else-if="videoItem" title="暂无播放线路" icon="video-o" />
          <ContentState v-else loading title="正在加载详情" />
        </div>
      </aside>
    </Transition>
  </div>
</template>

<style scoped>
.playlist-leave-active { pointer-events: none; }
@media (prefers-reduced-motion: no-preference) {
  .xgplayer-container { transition: grid-template-rows 240ms var(--motion-ease), grid-template-columns 240ms var(--motion-ease); }
  .playlist-enter-active, .playlist-leave-active { transition: opacity 200ms, transform 240ms var(--motion-ease); }
  .playlist-enter-from, .playlist-leave-to { opacity: 0; transform: translateX(24px); }
  .stacked .playlist-enter-from, .stacked .playlist-leave-to { transform: translateY(24px); }
}
.video-list { background: var(--van-background-2); cursor: auto; }
.drawer .video-list {
  position: absolute;
  z-index: 21;
  inset: 0 0 0 auto;
  width: min(88%, clamp(300px, 36%, 400px));
  --van-tabs-line-height: 38px;
  --media-gutter: 14px;
}
.drawer.xgplayer-container { transition: none; }
.drawer .playlist-enter-from, .drawer .playlist-leave-to { transform: translateX(100%); }
.group-bar { display: flex; position: relative; gap: 4px; overflow-x: auto; padding-bottom: 6px; }
.group-bar button { flex: none; min-width: 48px; padding: 8px; font-size: 13px; border-radius: var(--media-cover-radius); color: var(--van-text-color-2); }
.group-bar button[aria-pressed=true] { color: var(--van-primary-color); background: var(--media-field); font-weight: 600; }
.toolbar { display: flex; align-items: center; flex: none; padding: 8px 8px 8px 16px; }
.toolbar button { display:grid; place-items:center; flex:none; width:var(--media-control-height); height:var(--media-control-height); font-size:20px; }
.toolbar button:disabled { opacity:.4; }
.video-list :deep(.van-tabs__nav--line) { padding-inline: 0; }
.episodes { display:grid; grid-template-columns:repeat(auto-fill, minmax(96px, 1fr)); gap:8px; }
.episodes.compact { grid-template-columns:repeat(auto-fill, minmax(60px, 1fr)); }
.episodes.compact button { padding: 0 2px; }
.episodes.named { grid-template-columns: 1fr; gap: 0; }
.episodes.named button { min-width: 0; height: auto; min-height: var(--media-row-height); font-size: var(--media-row-size); padding: 10px 8px; text-align: left; white-space: normal; overflow-wrap: anywhere; border-radius: 0; border-bottom: 1px solid var(--van-border-color); }
.episodes.named button:where(:not([aria-current], :active)) { background: transparent; }
.episodes button { height:44px; padding:0 6px; border-radius:var(--media-cover-radius); background:var(--media-field); font-size:14px; scroll-margin-top:130px; }
.episodes button[aria-current] { color:white; background:var(--media-solid); font-weight:600; }
</style>
