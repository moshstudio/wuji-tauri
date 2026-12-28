<script setup lang="ts">
import type { LoadedChapter } from '@/hooks/useBookReadScroll';
import { computed } from 'vue';
import { useBookStore, useTTSStore } from '@/store';

defineProps<{
  loadedChapters: LoadedChapter[];
}>();

const bookStore = useBookStore();
const ttsStore = useTTSStore();
const reading = computed(() => ttsStore.isReading ? ttsStore.speakingParagraph : undefined);
const typography = computed(() => ({
  'fontFamily': bookStore.fontFamily,
  'fontSize': `${bookStore.fontSize}px`,
  'fontWeight': bookStore.fontWeight,
  'lineHeight': bookStore.lineHeight,
  '--paragraph-gap': `${bookStore.readPGap}px`,
  '--heading-weight': Math.min(bookStore.fontWeight + 200, 900),
  '--heading-height': bookStore.lineHeight * 1.3,
}));
</script>

<template>
  <div
    v-for="lc in loadedChapters"
    :key="lc.chapter.id"
    :data-chapter-id="lc.chapter.id"
    class="chapter-wrapper" :style="typography"
  >
    <!-- 章节段落 -->
    <p
      v-for="(p, index) in lc.paragraphs"
      :key="index"
      :data-p-index="index"
      :class="{ speaking: reading?.chapterId === lc.chapter.id && reading?.index === index }"
    >
      {{ p }}
    </p>

    <!-- 章节之间的分隔线 -->
    <div
      v-if="lc !== loadedChapters[loadedChapters.length - 1]"
      class="my-6 flex items-center gap-3 opacity-30"
    >
      <div class="h-px flex-1 bg-current" />
      <span class="text-xs shrink-0">{{ lc.chapter.title }} · 完</span>
      <div class="h-px flex-1 bg-current" />
    </div>
  </div>
</template>

<style scoped>
.chapter-wrapper {
  width: 100%;
}
.chapter-wrapper p {
  text-indent: 2em;
  padding-top: var(--paragraph-gap);
  text-align: justify;
  overflow-wrap: anywhere;
  transition: background-color 0.3s ease;
}
.chapter-wrapper p:first-child {
  font-size: 1.3em;
  font-weight: var(--heading-weight);
  line-height: var(--heading-height);
  padding: 0 0 calc(var(--paragraph-gap) * 1.3);
  text-align: center;
  text-indent: 0;
}
.speaking {
  background-color: rgba(255, 165, 0, 0.3);
}
</style>
