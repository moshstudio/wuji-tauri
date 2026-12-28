<script setup lang="ts">
import type {
  ComicChapter,
  ComicContent,
  ComicItem,
} from '@wuji-tauri/source-extension';
import type { ComicSource } from '@/types';
import { onMountedOrActivated } from '@vant/use';
import { storeToRefs } from 'pinia';
import { keepScreenOn } from 'tauri-plugin-keep-screen-on-api';
import { showToast } from 'vant';
import { computed, onDeactivated, onUnmounted, ref, toRaw, useTemplateRef, watch } from 'vue';
import ComicSourcePicker from '@/components/dialog/ComicSourcePicker.vue';
import ChapterDownloadSheet from '@/components/download/ChapterDownloadSheet.vue';
import PlatformSwitch from '@/components/platform/PlatformSwitch.vue';
import ReaderFeedback from '@/components/reader/ReaderFeedback.vue';
import SourceReplacement from '@/components/reader/SourceReplacement.vue';
import { pendingSourceSwitch, previewItem } from '@/hooks/useShelfSourceSwitch';
import AppComicRead from '@/layouts/app/comic/ComicRead.vue';
import DesktopComicRead from '@/layouts/desktop/comic/ComicRead.vue';
import { router } from '@/router';
import {
  useComicShelfStore,
  useComicStore,
  useDisplayStore,
  useStore,
  useSubscribeSourceStore,
} from '@/store';
import { retryOnFalse } from '@/utils';
import { ensureSource } from '@/utils/sourceAccess';

const { chapterId, comicId, sourceId } = defineProps<{
  sourceId: string;
  comicId: string;
  chapterId: string;
}>();

const store = useStore();
const displayStore = useDisplayStore();
const comicStore = useComicStore();
const shelfStore = useComicShelfStore();
const showChapterDownload = ref(false);
const loadingMessage = ref('');
const chapterFailed = ref(false);
const subscribeStore = useSubscribeSourceStore();
const { comicShelf } = storeToRefs(shelfStore);

const comicSource = ref<ComicSource>();
const comic = ref<ComicItem>();
const chapterList = ref<ComicChapter[]>([]);
const readingChapter = ref<ComicChapter>();
const readingContent = ref<ComicContent>();
const showSettingDialog = ref(false);
const showNavBar = ref(true);

const picker = useTemplateRef('picker');
const imageReady = ref(false);
function openPicker() {
  picker.value?.open(comic.value, readingChapter.value);
}

function imageLoaded(content: ComicContent) {
  if (imageReady.value || readingContent.value !== content || !comic.value || !readingChapter.value)
    return;
  imageReady.value = true;
  if (pendingSourceSwitch('comic', comic.value))
    shelfStore.updateComicHistoryInfo(comic.value, readingChapter.value);
  else
    shelfStore.updateComicReadInfo(comic.value, readingChapter.value);
}

let generation = 0;
onUnmounted(() => generation++);

const loadData = retryOnFalse()(async (ticket: number) => {
  if (ticket !== generation)
    return true;
  comic.value = undefined;
  comicSource.value = undefined;
  chapterList.value = [];
  readingChapter.value = undefined;
  readingContent.value = undefined;

  if (!comicId || !sourceId || !chapterId) {
    return false;
  }

  const loaded = await subscribeStore.waitForLoaded();
  if (ticket !== generation)
    return true;
  if (!loaded) {
    showToast('订阅源加载超时，请稍后重试');
    return false;
  }

  const saved = shelfStore.findSavedComic(sourceId, comicId);
  const ensured = await ensureSource(sourceId, 'comic', { silentMissing: !!saved });
  if (ticket !== generation)
    return true;
  if (!ensured.ok) {
    if (saved) {
      comic.value = saved.comic;
      readingChapter.value = saved.lastReadChapter?.id === chapterId
        ? saved.lastReadChapter
        : saved.comic.chapters?.find(ch => ch.id === chapterId) ?? saved.lastReadChapter;
      if (ensured.action !== 'cancelled')
        void picker.value?.offer(comic.value, readingChapter.value);
    }
    return true;
  }
  comicSource.value = ensured.source;
  comic.value = previewItem('comic', sourceId, comicId) ?? store.getComicItem(comicSource.value, comicId);
  if (!comic.value) {
    return false;
  }

  return true;
});
async function loadChapter(reload = false) {
  const ticket = ++generation;
  const current = () => ticket === generation;
  loadingMessage.value = '正在打开漫画';
  chapterFailed.value = false;
  imageReady.value = false;
  readingContent.value = undefined;
  try {
    if ((reload || !comic.value || !comicSource.value) && !(await loadData(ticket)))
      throw new Error('漫画加载失败');
    if (!current())
      return;
    if (!comic.value || !comicSource.value)
      throw new Error('漫画加载失败');
    const item = comic.value;
    const source = comicSource.value;
    let chapter = item.chapters?.find(c => c.id === chapterId);
    if (!chapter) {
      loadingMessage.value = '正在获取目录';
      const detail = await store.comicDetail(source, item, { silent: true });
      if (!current())
        return;
      if (detail)
        Object.assign(item, detail);
      chapter = item.chapters?.find(c => c.id === chapterId);
    }
    if (!chapter)
      throw new Error('未找到本话');
    chapterList.value = item.chapters || [];
    readingChapter.value = chapter;
    showNavBar.value = true;
    loadingMessage.value = '正在加载本话图片';
    const content = await store.comicRead(source, item, chapter);
    if (!current())
      return;
    if (!content?.photos?.length)
      throw new Error('本话内容为空');
    readingContent.value = content;
  }
  catch {
    if (current())
      chapterFailed.value = true;
  }
  finally {
    if (current())
      loadingMessage.value = '';
  }
}

function prevChapter(toLast: boolean = false) {
  const index = chapterList.value.findIndex(
    chapter => chapter.id === readingChapter.value?.id,
  );
  if (index === -1) {
    return;
  }
  if (index > 0) {
    if (!toLast) {
      chapterList.value[index - 1].readingPage = undefined;
    }
    router.replace({
      // name: 'ComicRead',
      params: {
        chapterId: chapterList.value[index - 1].id,
        comicId: comic.value?.id,
        sourceId: comic.value?.sourceId,
      },
    });
  }
  else {
    showToast('没有上一章了');
  }
}

function nextChapter() {
  const index = chapterList.value.findIndex(
    chapter => chapter.id === readingChapter.value?.id,
  );
  if (index === -1) {
    return;
  }
  if (index < chapterList.value.length - 1) {
    chapterList.value[index + 1].readingPage = undefined;
    router.replace({
      // name: 'ComicRead',
      params: {
        chapterId: chapterList.value[index + 1].id,
        comicId: comic.value?.id,
        sourceId: comic.value?.sourceId,
      },
    });
  }
  else {
    showToast('没有下一章了');
  }
}
function toChapter(chapter: ComicChapter) {
  chapter.readingPage = undefined;

  router.replace({
    params: {
      chapterId: chapter.id,
      comicId: comic.value?.id,
      sourceId: comic.value?.sourceId,
    },
  });
}

async function resfreshChapter() {
  await loadChapter();
}

const comicInShelf = computed(() => {
  if (!comic.value)
    return false;
  for (const item of comicShelf.value) {
    for (const comic of item.comics) {
      if (comic.comic.id === comicId && comic.comic.sourceId === sourceId) {
        return true;
      }
    }
  }
  return false;
});

const showSelectShelf = ref(false);
function addToShelf() {
  if (!comic.value) {
    return;
  }
  if (shelfStore.comicShelf.length === 1) {
    shelfStore.addToComicSelf(comic.value);
  }
  else {
    showSelectShelf.value = true;
  }
}

const selectShelfActions = computed(() => {
  return shelfStore.comicShelf.map((shelf) => {
    return {
      name: shelf.name,
      subname: `${shelf.comics.length || 0} 本漫画`,
      callback: () => {
        if (comic.value) {
          shelfStore.addToComicSelf(comic.value, shelf.id);
          showSelectShelf.value = false;
        }
      },
    };
  });
});

function onDownload() {
  if (comic.value && comicSource.value) {
    if (!comic.value.chapters?.length) {
      showToast('章节列表加载中，请稍后');
      return;
    }
    showChapterDownload.value = true;
  }
}

watch(
  [() => chapterId, () => comicId, () => sourceId],
  () => loadChapter(true),
  { immediate: true },
);

watch(
  comic,
  (b) => {
    comicStore.readingComic = b;
  },
  { immediate: true },
);
watch(readingChapter, c => (comicStore.readingChapter = c), {
  immediate: true,
});

onMountedOrActivated(() => {
  const preview = previewItem('comic', sourceId, comicId);
  if (preview && comic.value && toRaw(comic.value) !== toRaw(preview))
    void loadChapter(true);
  if (displayStore.isAndroid && displayStore.comicKeepScreenOn) {
    keepScreenOn(true);
  }
});
onDeactivated(() => {
  if (displayStore.isAndroid && displayStore.comicKeepScreenOn) {
    keepScreenOn(false);
  }
});
</script>

<template>
  <PlatformSwitch class="relative">
    <ChapterDownloadSheet
      v-if="comic && comicSource"
      v-model:show="showChapterDownload"
      category="Comic"
      :item="comic"
      :source-id="comicSource.item.id"
      :current="readingChapter?.id"
    />
    <template #app>
      <AppComicRead
        :comic="comic"
        :comic-source="comicSource"
        :chapter-list="chapterList"
        :chapter="readingChapter"
        :chapter-content="readingContent"
        :in-shelf="comicInShelf"
        :add-to-shelf="addToShelf"
        :show-setting="() => (showSettingDialog = true)"
        :show-switch-source="openPicker"
        :on-image-loaded="imageLoaded"
        :to-chapter="toChapter"
        :prev-chapter="prevChapter"
        :next-chapter="nextChapter"
        :refresh-chapter="resfreshChapter"
        :on-download="onDownload"
      />
    </template>
    <template #desktop>
      <DesktopComicRead
        :comic="comic"
        :comic-source="comicSource"
        :chapter-list="chapterList"
        :chapter="readingChapter"
        :chapter-content="readingContent"
        :in-shelf="comicInShelf"
        :add-to-shelf="addToShelf"
        :show-setting="() => (showSettingDialog = true)"
        :show-switch-source="openPicker"
        :on-image-loaded="imageLoaded"
        :to-chapter="toChapter"
        :prev-chapter="prevChapter"
        :next-chapter="nextChapter"
        :refresh-chapter="resfreshChapter"
        :on-download="onDownload"
      />
    </template>
    <ReaderFeedback
      :pending="loadingMessage" :failed="chapterFailed" :has-content="!!readingContent?.photos?.length"
      :can-switch="!!comic" @retry="resfreshChapter" @switch="openPicker"
    />
    <ComicSourcePicker ref="picker" />
    <SourceReplacement
      kind="comic" :item="comic" :chapter="readingChapter" :source="comicSource?.item.name"
      :ready="imageReady && !chapterFailed && !loadingMessage"
    />
    <van-dialog
      v-model:show="showSettingDialog"
      title="阅读设置"
      close-on-click-overlay
      confirm-button-text="完成"
      class="media-form-dialog"
    >
      <div class="flex flex-col gap-2 p-2 text-sm">
        <van-cell v-if="displayStore.isAndroid" title="保持屏幕常亮" center>
          <template #right-icon>
            <van-switch v-model="displayStore.comicKeepScreenOn" aria-label="保持屏幕常亮" @change="keepScreenOn" />
          </template>
        </van-cell>
        <van-cell v-else title="暂无设置" />
      </div>
    </van-dialog>
    <van-action-sheet
      v-model:show="showSelectShelf"
      class="media-sheet"
      :actions="selectShelfActions"
      cancel-text="取消"
      title="选择书架"
      teleport="body"
    />
  </PlatformSwitch>
</template>

<style scoped lang="less"></style>
