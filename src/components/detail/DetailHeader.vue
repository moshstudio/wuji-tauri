<script setup lang="ts">
import { LoadImage } from '@wuji-tauri/components';
import { nextTick, ref } from 'vue';
import { reduceMotion } from '@/utils/motion';

defineProps<{
  title: string;
  cover?: string;
  headers?: Record<string, string> | null;
  icon: string;
  square?: boolean;
  intro?: string;
}>();

const summary = ref<HTMLElement>();
let resize: Animation | undefined;
async function resizeIntro() {
  const el = summary.value;
  if (!el?.animate || reduceMotion())
    return;
  // Vant 已切换展开状态，文本会在下一次渲染更新。快速反向点击时从当前高度继续。
  const start = el.getBoundingClientRect().height;
  resize?.cancel();
  await nextTick();
  if (summary.value !== el)
    return;
  const end = el.getBoundingClientRect().height;
  if (start !== end) {
    resize = el.animate([{ height: `${start}px` }, { height: `${end}px` }], {
      duration: 220,
      easing: 'cubic-bezier(.22, .75, .25, 1)',
    });
  }
}
</script>

<template>
  <section class="detail-head">
    <div class="flex min-w-0 items-center gap-4">
      <div class="art" :class="{ square }">
        <LoadImage v-if="cover" :src="cover" :headers="headers" fit="cover" width="100%" height="100%" reveal-cover>
          <template #error>
            <van-icon :name="icon" size="30" />
          </template>
        </LoadImage>
        <van-icon v-else :name="icon" size="30" />
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-1.5 text-[13px] leading-5 text-[--van-text-color-2]">
        <h1 class="media-page-title line-clamp-2 break-words text-[--van-text-color]" :title="title">
          {{ title }}
        </h1>
        <slot />
      </div>
    </div>
    <div v-if="$slots.actions" class="actions">
      <slot name="actions" />
    </div>
    <div v-if="intro" :key="intro" ref="summary" class="intro text-sm leading-6 text-[--van-text-color-2]">
      <van-text-ellipsis :content="intro" rows="2" @click-action="resizeIntro">
        <template #action="{ expanded }">
          <button type="button" :aria-expanded="expanded">
            {{ expanded ? '收起' : '展开' }}
          </button>
        </template>
      </van-text-ellipsis>
    </div>
  </section>
</template>

<style scoped>
.detail-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  padding-bottom: var(--media-gap);
  border-bottom: 1px solid var(--van-border-color);
}
.art {
  width: clamp(84px, 23vw, 128px);
  aspect-ratio: 4 / 5;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: var(--media-cover-radius);
  color: var(--van-text-color-2);
  background: var(--media-field);
}
.art.square { aspect-ratio: 1; }
.intro { max-width: 72ch; overflow: hidden; --van-text-ellipsis-line-height: 1.5rem; }
.actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.actions :deep(.van-button:first-child) { flex: 1; }
@media (min-width: 800px) {
  .detail-head { grid-template-columns: minmax(0, 1fr) auto; align-items: center; }
  .intro { grid-column: 1 / -1; }
  .actions { max-width: 340px; }
}
</style>
