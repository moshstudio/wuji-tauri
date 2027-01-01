<script setup lang="ts">
import type { PhotoDetail, PhotoItem } from '@wuji-tauri/source-extension';
import type { SwipeInstance } from 'vant';
import { LoadImage } from '@wuji-tauri/components';
import { computed, onDeactivated, ref, shallowReactive, watch } from 'vue';
import ContentState from '@/components/ContentState.vue';
import MediaSkeleton from '@/components/grid/MediaSkeleton.vue';
import MNavBar from '@/components/header/MNavBar.vue';
import MPagination from '@/components/pagination/MPagination.vue';
import { vReflow } from '@/utils/motion';

const props = withDefaults(
  defineProps<{
    photoItem?: PhotoItem;
    photoDetail?: PhotoDetail;
    pageNo?: number;
    preview?: boolean;
    failed?: boolean;
    inShelf?: boolean;
    back?: () => void;
    toPage: (pageNo?: number) => void;
    toShelf?: (item: PhotoItem) => void;
    savePic?: (url: string, headers?: Record<string, string>) => void;
    onDownload?: () => void;
  }>(),
  { pageNo: 1, preview: false },
);

const photos = computed(() => props.photoDetail?.photos ?? []);
const pageCount = computed(() => Number(props.photoDetail?.totalPage || 1));
const scroll = ref<HTMLElement>();
const grid = ref(false);
const opened = ref(false);
const swipe = ref<SwipeInstance>();
const start = ref(0);
const current = ref(0);
const active = computed(() => photos.value[current.value]);

// 复用列表已解析的 blob 或代理地址，blob 的生命周期仍由列表中的 LoadImage 管理。
const loadedSources = shallowReactive(new Map<number, string>());
function rememberSource(index: number, event: Event) {
  const image = event.target;
  if (image instanceof HTMLImageElement && image.src)
    loadedSources.set(index, image.src);
}
watch([photos, () => props.photoDetail?.photosHeaders], () => loadedSources.clear());

function view(index: number) {
  if (props.preview)
    return;
  start.value = index;
  current.value = index;
  opened.value = true;
}
watch([photos, grid], () => {
  opened.value = false;
  if (scroll.value)
    scroll.value.scrollTop = 0;
});
onDeactivated(() => opened.value = false);
</script>

<template>
  <div class="media-page flex h-full min-h-0 flex-col overflow-hidden">
    <MNavBar v-if="!preview" :title="photoItem?.title || '图片详情'" :click-left="back">
      <template #right>
        <button
          class="media-action" :disabled="!photoItem" :aria-pressed="inShelf"
          :aria-label="inShelf ? '已收藏，选择收藏夹' : '收藏'" @click="photoItem && toShelf?.(photoItem)"
        >
          <Transition name="media-icon">
            <van-icon :key="Number(inShelf)" :name="inShelf ? 'star' : 'star-o'" size="20" />
          </Transition>
        </button>
        <button class="media-action" aria-label="下载全集" title="下载全集" :disabled="!photos.length" @click="onDownload?.()">
          <van-icon name="down" size="20" />
        </button>
      </template>
    </MNavBar>
    <div v-if="photos.length > 1 || pageCount > 1" class="tools">
      <span class="media-count mr-auto">{{ pageCount > 1 ? '本页 ' : '' }}{{ photos.length }} 张</span>
      <MPagination v-if="pageCount > 1" :page-no="pageNo" :page-count="pageCount" :to-page="toPage" />
      <button v-if="photos.length > 1" class="media-action" @click="grid = !grid">
        <van-icon :name="grid ? 'orders-o' : 'apps-o'" />{{ grid ? '长图' : '网格' }}
      </button>
    </div>
    <main ref="scroll" v-remember-scroll="!preview" class="photo-detail min-h-0 flex-1 select-none overflow-x-hidden overflow-y-auto">
      <ContentState v-if="!photos.length && failed" error title="图集加载失败" action="重新加载" @action="toPage(pageNo)" />
      <MediaSkeleton v-else-if="!photoDetail && !photos.length" kind="photo" label="正在加载图片" />
      <ContentState v-else-if="!photos.length" title="暂无图片" />
      <div v-else v-reflow="grid" class="gallery media-reveal" :class="{ tiles: grid }">
        <button
          v-for="(url, index) in photos" :key="`${index}-${url}`" class="picture"
          :aria-label="`查看第 ${index + 1} 张`" :disabled="preview" @click="view(index)"
        >
          <LoadImage
            :src="url" :headers="photoDetail?.photosHeaders" :fit="grid ? 'cover' : 'contain'"
            :compress="false" lazy-load @load="rememberSource(index, $event)"
          />
        </button>
      </div>
    </main>
    <van-popup
      v-if="!preview" v-model:show="opened" destroy-on-close transition="photo-view" teleport="body" close-on-popstate
      class="viewer" :tabindex="0" @keydown.esc="opened = false"
      @keydown.left.prevent="swipe?.prev()" @keydown.right.prevent="swipe?.next()"
    >
      <van-swipe
        ref="swipe" :initial-swipe="start" :loop="false" :show-indicators="false" lazy-render
        class="h-full" @change="index => current = index"
      >
        <van-swipe-item v-for="(url, index) in photos" :key="index" @click="opened = false">
          <img
            v-if="loadedSources.has(index)" :src="loadedSources.get(index)" alt=""
            class="h-full w-full object-contain" @error="loadedSources.delete(index)"
          >
          <LoadImage v-else :src="url" :headers="photoDetail?.photosHeaders" :compress="false" width="100%" height="100%" fit="contain" />
        </van-swipe-item>
      </van-swipe>
      <button v-if="current > 0" class="step left-3" aria-label="上一张" @click="swipe?.prev()">
        <van-icon name="arrow-left" />
      </button>
      <button v-if="current + 1 < photos.length" class="step right-3" aria-label="下一张" @click="swipe?.next()">
        <van-icon name="arrow" />
      </button>
      <div class="viewer-bar">
        <button aria-label="关闭预览" @click="opened = false">
          <van-icon name="cross" size="18" />
        </button>
        <span>{{ current + 1 }} / {{ photos.length }}</span>
        <button @click="active && savePic?.(active, photoDetail?.photosHeaders || undefined)">
          保存
        </button>
      </div>
    </van-popup>
  </div>
</template>

<style scoped>
.tools { display:flex; align-items:center; gap:8px; padding: 6px var(--media-gutter); width:100%; max-width:1120px; margin-inline:auto; background:var(--van-background-2); }
.gallery { max-width: 960px; margin: auto; }
.picture { display:block; width:100%; line-height:0; min-width:0; }
.picture :deep(.van-image) { max-width:100%; }
.tiles { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,clamp(88px, 14vw, 168px)),1fr)); gap:clamp(4px, 0.8vw, 10px); padding: 4px var(--media-gutter) var(--media-gap); max-width:1120px; }
.tiles .picture { aspect-ratio:1; overflow:hidden; border-radius:var(--media-cover-radius); }
.tiles :deep(.van-image) { width:100%; height:100%; }
button:disabled { cursor:default; }
.viewer.van-popup { --van-popup-transition: none; max-width: 100%; background:#0a0a0a; width:100%; height:100%; color:white; }
.step { position:absolute; top:calc(50% - 20px); width:40px; height:40px; border-radius:50%; background:#0006; font-size:20px; }
.viewer-bar { position:absolute; top:0; width:100%; display:flex; justify-content:space-between; align-items:center; padding:env(safe-area-inset-top) 8px 0; background:linear-gradient(#0009,transparent); font-size:14px; }
.viewer-bar button { width:52px; height:48px; }
@media (min-width: 640px) {
  .tiles { grid-template-columns:repeat(auto-fill,minmax(148px,1fr)); }
}
@media (prefers-reduced-motion: no-preference) {
  .photo-view-enter-active, .photo-view-leave-active { transition: opacity 200ms, scale 240ms var(--motion-ease); transform-origin: top center; }
  .photo-view-enter-from, .photo-view-leave-to { opacity: 0; scale: .96; }
}
</style>
