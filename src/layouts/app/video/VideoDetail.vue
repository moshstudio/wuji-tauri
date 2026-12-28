<script setup lang="ts">
import type {
  VideoEpisode,
  VideoItem,
  VideoResource,
  VideoSource,
  VideoUrlMap,
} from '@wuji-tauri/source-extension';
import type Player from 'xgplayer';
import { Icon } from '@iconify/vue';
import { computed, nextTick, ref, useSlots, watch } from 'vue';
import MembershipFeatureWrap from '@/components/badge/MembershipFeatureWrap.vue';
import ContentState from '@/components/ContentState.vue';
import { useDisplayStore } from '@/store';
import { MembershipFeature } from '@/utils/membershipBadge';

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
const panel = ref<HTMLElement>();
const resources = computed(() => props.videoItem?.resources ?? []);
const selected = computed(() => resources.value[active.value]);
const episodes = computed(() => {
  const list = selected.value?.episodes ?? [];
  return reversed.value ? [...list].reverse() : list;
});
const metadata = computed(() => {
  const item = props.videoItem;
  const tags = Array.isArray(item?.tags) ? item.tags.join(' / ') : item?.tags;
  return [item?.releaseDate, item?.country, item?.duration, tags].filter(Boolean).join(' · ');
});
const stacked = computed(() => displayStore.isAppView && !displayStore.fullScreenMode);

function followResource() {
  active.value = Math.max(0, resources.value.findIndex(r => r.id === props.playingResource?.id));
}
watch([resources, () => props.playingResource?.id], followResource, { immediate: true });
watch([() => props.videoItem?.id, () => props.videoItem?.sourceId], () => {
  reversed.value = false;
  if (panel.value)
    panel.value.scrollTop = 0;
});

async function locate() {
  followResource();
  await nextTick();
  panel.value?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'center' });
}
function changeTab(index: number | string) {
  const resource = resources.value[Number(index)];
  if (props.preview && resource)
    props.onPreviewResource?.(resource);
}
const longTitles = computed(() => episodes.value.some(episode => (episode.title?.length ?? 0) > 6));

function playEpisode(episode: VideoEpisode) {
  const resource = selected.value;
  if (!resource)
    return;
  if (props.preview)
    props.onPreviewEpisode?.(resource, episode);
  else
    void props.play?.(resource, episode);
}
</script>

<template>
  <div
    class="xgplayer-container grid h-full min-h-0 w-full overflow-hidden"
    :class="preview ? 'bg-[--van-background-2]' : 'bg-black'"
    :style="preview
      ? { gridTemplateRows: hasPlayerSlot ? 'auto minmax(0, 1fr)' : 'minmax(0, 1fr)' }
      : stacked
        ? { gridTemplateRows: showPlaylist ? 'minmax(0, 35fr) minmax(0, 65fr)' : 'minmax(0, 1fr)' }
        : { gridTemplateColumns: showPlaylist ? 'minmax(0, 1fr) clamp(min(280px, 45%), 34%, 440px)' : 'minmax(0, 1fr)' }"
  >
    <slot />
    <aside v-if="preview || showPlaylist" class="video-list media-page flex min-h-0 flex-col overflow-hidden">
      <div v-if="!preview" class="toolbar van-hairline--bottom">
        <span class="media-title mr-auto truncate">选集</span>
        <button :aria-label="inShelf ? '管理收藏' : '收藏'" :aria-pressed="inShelf" @click="videoItem && addToShelf?.(videoItem)">
          <van-icon :name="inShelf ? 'like' : 'like-o'" :color="inShelf ? 'var(--van-danger-color)' : undefined" />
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
        <div class="flex flex-col gap-1.5 py-4 text-[13px] leading-5 text-[--van-text-color-2]">
          <h2 class="media-page-title line-clamp-2 break-all text-[--van-text-color]">
            {{ videoItem?.title }}
          </h2>
          <p v-if="metadata" class="truncate" :title="metadata">
            {{ metadata }}
          </p>
          <p v-if="videoItem?.director" class="truncate">
            导演 {{ videoItem.director }}
          </p>
          <van-text-ellipsis v-if="videoItem?.intro" :key="videoItem.intro" rows="2" :content="videoItem.intro" expand-text="展开" collapse-text="收起" />
        </div>
        <ContentState v-if="detailState === 'loading'" loading title="正在获取播放线路" />
        <ContentState v-else-if="detailState === 'failed'" error title="详情加载失败" action="重试" @action="reload?.()" />
        <template v-else-if="resources.length">
          <div class="sticky top-0 z-[1] bg-[--van-background-2] pb-1">
            <van-tabs v-model:active="active" shrink :ellipsis="false" @change="changeTab">
              <van-tab v-for="(resource, index) in resources" :key="resource.id" :name="index" :title="resource.title || `线路 ${index + 1}`" />
            </van-tabs>
            <div class="flex items-center gap-1 text-sm text-[--van-text-color-2]">
              <span class="media-count mr-auto shrink-0">{{ episodes.length }} 集</span>
              <button v-if="playingEpisode && !preview" class="min-w-0 truncate p-2 text-[--van-primary-color]" title="定位当前播放" @click="locate">
                <van-icon name="location-o" /> 正在播放 {{ playingEpisode.title }}
              </button>
              <button v-if="episodes.length > 1" class="media-tool" @click="reversed = !reversed">
                <van-icon :name="reversed ? 'descending' : 'ascending'" /> {{ reversed ? '倒序' : '正序' }}
              </button>
            </div>
          </div>
          <div v-if="episodes.length" class="episodes" :class="{ named: longTitles }">
            <button
              v-for="episode in episodes" :key="episode.id" class="truncate"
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
  </div>
</template>

<style scoped>
.video-list { background: var(--van-background-2); cursor: auto; }
.toolbar { display: flex; align-items: center; flex: none; padding: 8px 8px 8px 16px; }
.toolbar button { display:grid; place-items:center; flex:none; width:var(--media-control-height); height:var(--media-control-height); font-size:20px; }
.toolbar button:disabled { opacity:.4; }
.video-list :deep(.van-tabs__nav--line) { padding-inline: 0; }
.episodes { display:grid; grid-template-columns:repeat(auto-fill, minmax(72px, 1fr)); gap:10px; }
.episodes.named { grid-template-columns: 1fr; gap: 0; }
.episodes.named button { min-width: 0; height: auto; min-height: var(--media-row-height); font-size: var(--media-row-size); padding: 10px 8px; text-align: left; white-space: normal; overflow-wrap: anywhere; border-radius: 0; border-bottom: 1px solid var(--van-border-color); }
.episodes.named button:where(:not([aria-current], :active)) { background: transparent; }
.episodes button { height:40px; padding:0 6px; border-radius:var(--media-cover-radius); background:var(--media-field); font-size:14px; scroll-margin-top:90px; }
.episodes button[aria-current] { color:white; background:var(--media-solid); font-weight:600; }
</style>
