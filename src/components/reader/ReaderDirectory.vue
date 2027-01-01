<script setup lang="ts">
import type { BookChapter, BookItem } from '@wuji-tauri/source-extension';
import { computed, nextTick, ref, watch } from 'vue';
import ContentState from '@/components/ContentState.vue';
import { useBookChapterStore } from '@/store';
import { chapterPages } from '@/utils/chapterDirectory';
import { scrollToCenter, vSwap } from '@/utils/motion';

const props = defineProps<{
  chapters?: BookChapter[];
  current?: string;
  book?: BookItem;
  position: 'left' | 'right';
}>();
const emit = defineEmits<{ select: [chapter: BookChapter] }>();
const show = defineModel<boolean>('show', { required: true });
const cache = useBookChapterStore();
const query = ref('');
const reverse = ref(false);
const page = ref(0);
const list = ref<HTMLElement>();
const matches = computed(() => chapterPages(props.chapters ?? [], query.value, reverse.value));
const items = computed(() => matches.value.pages[page.value]?.items ?? []);

function currentPage() {
  return Math.max(0, matches.value.pages.findIndex(group => group.items.some(chapter => chapter.id === props.current)));
}
watch([matches, show], () => {
  if (show.value)
    page.value = query.value.trim() || reverse.value ? 0 : currentPage();
}, { immediate: true });
watch(items, () => {
  if (list.value)
    list.value.scrollTop = 0;
});
async function locate(smooth = false) {
  query.value = '';
  await nextTick();
  page.value = currentPage();
  await nextTick();
  scrollToCenter(list.value?.querySelector('[aria-current="step"]'), smooth);
}
function select(chapter: BookChapter) {
  show.value = false;
  emit('select', chapter);
}
</script>

<template>
  <van-popup
    v-model:show="show" :position="position" teleport="body" close-on-popstate class="media-page drawer"
    @opened="!query && locate()" @closed="query = ''" @keydown.esc="show = false"
  >
    <header class="flex flex-wrap items-center gap-1 px-3 py-2 sm:gap-3 sm:px-4">
      <h2 class="media-title mr-auto">
        目录 <span class="media-count ml-1">{{ matches.count }}</span>
      </h2>
      <button class="media-action" @click="reverse = !reverse">
        <van-icon :key="Number(reverse)" class="media-reveal" :name="reverse ? 'descending' : 'ascending'" />{{ reverse ? '倒序' : '正序' }}
      </button>
      <button v-if="current" class="media-action" @click="locate(true)">
        <van-icon name="location-o" />定位
      </button>
      <button class="media-action" aria-label="关闭目录" @click="show = false">
        <van-icon name="cross" size="18" />
      </button>
    </header>
    <p v-if="book && !book.chapters?.length && chapters?.length" class="mx-4 mb-2 text-[13px] leading-5 text-[--van-text-color-2]">
      暂时只显示已缓存的章节。章节可能不连续，请选择要阅读的章节。
    </p>
    <div class="mx-4 mb-3">
      <van-search v-model="query" placeholder="搜索章节名称" aria-label="搜索章节" />
    </div>
    <van-tabs v-if="matches.pages.length > 1" v-model:active="page" shrink :ellipsis="false">
      <van-tab v-for="(group, index) in matches.pages" :key="index" :name="index" :title="group.label" />
    </van-tabs>
    <div ref="list" v-swap="[page, reverse, query]" class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      <ContentState v-if="!chapters?.length" title="暂无章节" />
      <ContentState v-else-if="!matches.count" title="没有匹配的章节" action="清除搜索" @action="query = ''" />
      <button
        v-for="chapter in items" :key="chapter.id" class="chapter" :title="chapter.title"
        :aria-current="current === chapter.id ? 'step' : undefined" @click="select(chapter)"
      >
        <van-icon v-if="current === chapter.id" name="location-o" />
        <span class="min-w-0 flex-1 truncate">{{ chapter.title }}</span>
        <van-icon v-if="book && cache.chapterInCache(book, chapter)" name="down" aria-label="已缓存" title="已缓存" color="var(--van-text-color-2)" />
      </button>
    </div>
  </van-popup>
</template>

<style scoped>
.drawer.van-popup { display:flex; flex-direction:column; height:100%; width:min(86vw,380px); padding-block:env(safe-area-inset-top) env(safe-area-inset-bottom); background:var(--van-background-2); overflow:hidden; }
.drawer :deep(.van-tabs__nav--line) { padding-inline: 6px; }
.chapter { display:flex; align-items:center; width:100%; text-align:left; gap:8px; padding:0 10px; min-height:var(--media-row-height); border-radius:var(--media-cover-radius); font-size:var(--media-row-size); }
.chapter[aria-current] { color:var(--van-primary-color); background:var(--media-selected); }
</style>
