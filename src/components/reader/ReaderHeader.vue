<script setup lang="ts">
import AddShelfButton from '@/components/button/AddShelfButton.vue';

defineProps<{
  title?: string;
  chapter?: string;
  source?: string;
  inShelf: boolean;
}>();

const emit = defineEmits<{
  back: [];
  download: [];
  refresh: [];
  switchSource: [];
  add: [];
  shelf: [];
}>();
</script>

<template>
  <div class="reader-heading">
    <div class="flex items-center">
      <button class="media-tool" aria-label="返回" @click="emit('back')">
        <van-icon name="arrow-left" size="18" />
      </button>
      <strong class="min-w-0 flex-1 truncate px-1 text-[15px] font-semibold" :title="title">{{ title }}</strong>
      <button class="media-tool" aria-label="下载" @click="emit('download')">
        <van-icon name="down" />
      </button>
      <button class="media-tool" aria-label="刷新章节" @click="emit('refresh')">
        <van-icon name="replay" />
      </button>
      <button class="media-tool" aria-label="切换来源" @click="emit('switchSource')">
        <van-icon name="exchange" />
      </button>
      <AddShelfButton
        class="ml-1 shrink-0" size="mini" :is-added="inShelf"
        :add-click="() => emit('add')" :added-click="() => emit('shelf')"
      />
    </div>
    <div v-if="chapter || source" class="mt-1 flex items-center justify-between gap-3 px-2 py-1 text-[13px] leading-5 text-[--van-text-color-2]">
      <span class="truncate">{{ chapter }}</span>
      <span v-if="source" class="max-w-[45%] shrink-0 truncate">{{ source }}</span>
    </div>
  </div>
</template>

<style scoped>
.reader-heading {
  max-width: 960px;
  width: 100%;
  margin-inline: auto;
  color: var(--van-text-color);
}
.media-tool { font-size: 18px; }
.reader-heading :deep(.van-button) { min-width: 58px; }
</style>
