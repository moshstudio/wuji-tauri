<script setup lang="ts">
import type {
  ComicChapter,
  ComicContent,
  ComicItem,
} from '@wuji-tauri/source-extension';

import type { ComicSource } from '@/types';
import { LiquidGlassContainer } from '@tinymomentum/liquid-glass-vue';
import { LoadImage } from '@wuji-tauri/components';
import { storeToRefs } from 'pinia';
import { onActivated, onDeactivated, onMounted, ref, watch } from 'vue';
import ReaderDirectory from '@/components/reader/ReaderDirectory.vue';
import ReaderHeader from '@/components/reader/ReaderHeader.vue';
import ReaderToolbar from '@/components/reader/ReaderToolbar.vue';
import { router } from '@/router';
import { useDisplayStore } from '@/store';
import { useBackStore } from '@/store/backStore';

defineProps<{
  comic?: ComicItem;
  comicSource?: ComicSource;
  chapterList?: ComicChapter[];
  chapter?: ComicChapter;
  chapterContent?: ComicContent;
  onImageLoaded: (content: ComicContent) => void;
  inShelf: boolean;
  addToShelf: () => void;
  showSetting: () => void;
  showSwitchSource: () => void;
  toChapter: (chapter: ComicChapter) => void;
  prevChapter: () => void;
  nextChapter: () => void;
  refreshChapter: () => void;
  onDownload?: () => void;
}>();

const backStore = useBackStore();
const displayStore = useDisplayStore();

const { showTabBar } = storeToRefs(displayStore);

const bubbleOffset = ref({
  x: 2000,
  y: 0,
});

onMounted(() => {
  bubbleOffset.value.x = window.innerWidth - 50;
  bubbleOffset.value.y = window.innerHeight - 260;
});

watch(
  bubbleOffset,
  (offset) => {
    const ch = window.innerHeight;
    if (offset.y > ch - 140) {
      offset.y = ch - 140;
    }
  },
  { deep: true },
);

const isShowChapterList = ref(false);
function showChapterList() {
  isShowChapterList.value = true;
}

const showMenu = ref(false);
watch(
  showMenu,
  () => {
    showTabBar.value = showMenu.value;
  },
  { immediate: true },
);
onActivated(() => {
  showTabBar.value = showMenu.value;
});
onDeactivated(() => {
  showTabBar.value = true;
});
</script>

<template>
  <div
    class="relative flex h-full w-full flex-col items-center overflow-hidden"
    :class="[showMenu ? '' : 'hide_menu']"
  >
    <!-- 顶部菜单 -->
    <div
      class="top_menu fixed left-0 top-0 z-[5] flex w-full flex-col gap-2 bg-[var(--van-background)] p-2 shadow transition"
    >
      <ReaderHeader
        :title="comic?.title" :chapter="chapter?.title" :source="comicSource?.item.name" :in-shelf="inShelf"
        @back="backStore.back()" @download="onDownload?.()" @refresh="refreshChapter()" @switch-source="showSwitchSource()"
        @add="addToShelf()" @shelf="router.push({ name: 'ComicShelf' })"
      />
    </div>
    <div
      v-remember-scroll
      class="comic-scroll-container flex h-full w-full overflow-y-auto"
    >
      <div
        id="comic-read-content"
        class="relative w-full py-2 text-justify leading-[0] text-[--van-text-color]"
        @click="() => (showMenu = !showMenu)"
      >
        <div
          v-for="(item, index) in chapterContent?.photos"
          :key="JSON.stringify([chapter?.id, index, item])"
          class="min-h-[50px] w-full text-center leading-[0]"
        >
          <LoadImage
            :src="item"
            :headers="chapterContent?.photosHeaders"
            :compress="false"
            fit="contain"
            :lazy-load="true"
            :load="() => chapterContent && onImageLoaded(chapterContent)"
          />
        </div>
      </div>
    </div>

    <van-floating-bubble
      v-model:offset="bubbleOffset"
      axis="xy"
      magnetic="x"
      :gap="6"
      teleport="body"
      class="!h-[90px] !w-[40px] !rounded-[20px] !border-none !bg-transparent active:!opacity-100 select-none"
    >
      <LiquidGlassContainer
        :width="40"
        :height="90"
        glass-tint-color="#000000"
        :glass-tint-opacity="20"
        :frost-blur-radius="1"
        class="flex-col"
      >
        <div
          class="flex h-full w-full flex-col items-center gap-0 leading-[0]"
        >
          <button
            class="glass-step z-10 flex h-full w-full flex-1 items-center justify-center p-2"
            aria-label="上一话"
            @click.stop="prevChapter()"
          >
            <van-icon name="arrow-up" size="14" color="white" />
          </button>
          <button
            class="glass-step z-10 flex h-full w-full flex-1 items-center justify-center p-2"
            aria-label="下一话"
            @click.stop="nextChapter()"
          >
            <van-icon name="arrow-down" size="14" color="white" />
          </button>
        </div>
      </LiquidGlassContainer>
    </van-floating-bubble>

    <!-- 底部菜单 -->
    <div
      class="bottom up-shadow fixed bottom-0 left-0 z-[6] flex w-full flex-col bg-[var(--van-background-2)] p-2 pb-[50px] text-[var(--van-text-color)] transition"
    >
      <ReaderToolbar comic :settings="displayStore.isAndroid" @previous="prevChapter()" @next="nextChapter()" @directory="showChapterList" @settings="showSetting" />
    </div>
    <ReaderDirectory
      v-model:show="isShowChapterList" position="left"
      :chapters="chapterList?.length ? chapterList : comic?.chapters" :current="chapter?.id"
      @select="item => { toChapter(item); showMenu = false }"
    />
  </div>
</template>

<style scoped lang="less">
.hide_menu {
  .top_menu {
    transform: translateY(-100%);
  }
  .bottom {
    transform: translateY(100%);
  }
}
</style>
