<script setup lang="ts">
import type { BookChapter, BookItem, ComicItem } from '@wuji-tauri/source-extension';
import { computed, nextTick, ref, watch } from 'vue';
import ContentState from '@/components/ContentState.vue';
import MNavBar from '@/components/header/MNavBar.vue';
import { router } from '@/router';
import { chapterPages } from '@/utils/chapterDirectory';
import { scrollToCenter, vSwap } from '@/utils/motion';
import DetailHeader from './DetailHeader.vue';

const props = defineProps<{
  kind: 'book' | 'comic';
  work?: BookItem | ComicItem;
  sourceName?: string;
  preview?: boolean;
  inShelf?: boolean;
  failed?: boolean;
  lastRead?: BookChapter;
}>();
const emit = defineEmits<{ read: [chapter: BookChapter]; add: []; download: []; retry: [] }>();
const comic = props.kind === 'comic';
const unit = comic ? '话' : '章';
const query = ref('');
const descending = ref(false);
const page = ref(0);
const scroll = ref<HTMLElement>();
const directory = ref<HTMLElement>();
const chapters = computed<BookChapter[]>(() => props.work?.chapters ?? []);
const current = computed(() => props.lastRead && chapters.value.find(c => c.id === props.lastRead?.id));
const latest = computed(() => {
  const chapter = props.work?.latestChapter;
  return (typeof chapter === 'string' ? chapter : chapter?.title) || chapters.value.at(-1)?.title;
});
const tags = computed(() => {
  const t = props.work?.tags;
  return [props.work?.author, props.work?.status, Array.isArray(t) ? t.join(' / ') : t].filter(Boolean).join(' · ');
});
const matches = computed(() => chapterPages(chapters.value, query.value, descending.value));
const visible = computed(() => matches.value.pages[page.value]?.items ?? []);

function selectCurrentPage() {
  page.value = current.value
    ? Math.max(0, matches.value.pages.findIndex(p => p.items.some(c => c.id === current.value?.id)))
    : 0;
}
watch([() => props.work?.sourceId, () => props.work?.id], () => {
  query.value = '';
  descending.value = false;
  if (scroll.value)
    scroll.value.scrollTop = 0;
});
watch([matches, current], () => {
  if (query.value || descending.value)
    page.value = 0;
  else
    selectCurrentPage();
}, { immediate: true });

async function locate() {
  query.value = '';
  await nextTick();
  selectCurrentPage();
  await nextTick();
  scrollToCenter(directory.value?.querySelector<HTMLElement>('[aria-current="step"]'));
}

function read() {
  const chapter = current.value ?? chapters.value[0];
  if (chapter)
    emit('read', chapter);
}
</script>

<template>
  <div class="media-page flex h-full w-full flex-col overflow-hidden">
    <MNavBar v-if="!preview" :title="comic ? '漫画详情' : '书籍详情'" />
    <div ref="scroll" class="min-h-0 flex-1 overflow-y-auto">
      <main class="detail-body">
        <ContentState v-if="!work && failed" title="详情加载失败" error action="重新加载" @action="emit('retry')" />
        <ContentState v-else-if="!work" title="正在加载详情" loading />
        <template v-else>
          <DetailHeader
            :title="work.title" :cover="work.cover" :headers="work.coverHeaders" :intro="work.intro"
            :icon="comic ? 'comment-circle-o' : 'bookmark-o'"
          >
            <p v-if="tags" class="truncate" :title="tags">
              {{ tags }}
            </p>
            <p v-if="sourceName" class="truncate">
              {{ sourceName }}
            </p>
            <p v-if="latest" class="truncate" :title="latest">
              最新 {{ latest }}
            </p>
            <template v-if="!preview" #actions>
              <van-button size="small" type="primary" :disabled="!chapters.length" @click="read">
                {{ current ? '继续阅读' : '开始阅读' }}
              </van-button>
              <van-button
                size="small"
                @click="inShelf ? router.push({ name: comic ? 'ComicShelf' : 'BookShelf' }) : emit('add')"
              >
                <template #icon>
                  <Transition name="media-icon">
                    <van-icon :key="Number(inShelf)" :name="inShelf ? 'success' : 'plus'" />
                  </Transition>
                </template>
                {{ inShelf ? '已加书架' : '加入书架' }}
              </van-button>
              <van-button size="small" :disabled="!chapters.length" @click="emit('download')">
                下载
              </van-button>
            </template>
          </DetailHeader>
          <section ref="directory" class="directory">
            <div class="directory-tools">
              <h2 class="media-title">
                目录 <span class="media-count ml-1">{{ query ? `${matches.count} / ` : '' }}{{ chapters.length }} {{ unit }}</span>
              </h2>
              <button v-if="chapters.length" class="media-action" @click="descending = !descending">
                <van-icon :key="Number(descending)" class="media-reveal" :name="descending ? 'descending' : 'ascending'" />{{ descending ? '倒序' : '正序' }}
              </button>
              <van-search v-if="chapters.length" v-model="query" placeholder="搜索章节名称" aria-label="搜索章节" />
            </div>
            <button v-if="current" class="flex w-full items-center gap-2 py-2 text-left text-sm text-[--van-primary-color]" @click="locate">
              <van-icon name="location-o" />
              <span class="min-w-0 flex-1 truncate">上次读到 {{ current.title }}</span>
              <span class="shrink-0">定位</span>
            </button>
            <p v-else-if="lastRead && chapters.length" class="py-2 text-xs text-[--van-text-color-2]">
              上次阅读的「{{ lastRead.title }}」已不在目录中，请重新选择章节。
            </p>
            <van-tabs v-if="matches.pages.length > 1" v-model:active="page" shrink :ellipsis="false">
              <van-tab v-for="(group, index) in matches.pages" :key="index" :name="index" :title="group.label" />
            </van-tabs>
            <ContentState v-if="!chapters.length && failed" title="未获取到目录" error action="重试" @action="emit('retry')" />
            <ContentState v-else-if="!chapters.length" :title="preview ? '暂无章节' : '正在加载目录'" :loading="!preview" />
            <ContentState v-else-if="!matches.count" title="没有匹配的章节" action="清除搜索" @action="query = ''" />
            <div v-else v-swap="[page, descending, query]" class="chapters media-reveal">
              <button
                v-for="chapter in visible" :key="chapter.id" class="chapter"
                :disabled="preview" :title="chapter.title" :aria-current="chapter.id === current?.id ? 'step' : undefined"
                @click="emit('read', chapter)"
              >
                <span class="min-w-0 flex-1 truncate">{{ chapter.title }}</span>
                <span v-if="chapter.id === current?.id" class="shrink-0 text-[13px]">上次阅读</span>
                <span v-else-if="(chapter.readingPage ?? 0) > 0 || (chapter.readingParagraph ?? 0) > 0" class="shrink-0 text-[13px] text-[--van-text-color-2]">读过</span>
              </button>
            </div>
          </section>
        </template>
      </main>
      <van-back-top bottom="60" right="14">
        <van-icon name="arrow-up" />
      </van-back-top>
    </div>
  </div>
</template>

<style scoped>
.detail-body { max-width: 1120px; margin: auto; padding: var(--media-gap) var(--media-gutter) 58px; }
.directory { margin-top: var(--media-space); }
.directory-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.directory-tools h2 { margin-right: auto; }
.directory-tools .van-search { flex: 0 1 300px; }
@media (max-width: 620px) {
  .directory-tools .van-search { flex-basis: 100%; }
}
.chapters { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 270px), 1fr)); gap: 0 var(--media-gap); margin-top: 12px; }
.chapter { display: flex; align-items: center; min-width: 0; min-height: var(--media-row-height); padding: 8px 4px; border-bottom: 1px solid var(--van-border-color); gap: 8px; text-align: left; font-size: var(--media-row-size); }
.chapter[aria-current] { color: var(--van-primary-color); background: var(--media-selected); font-weight: 600; }
.directory :deep(.van-tabs__nav--line) { padding-inline: 0; }
</style>
