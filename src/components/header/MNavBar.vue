<script setup lang="ts">
import { useBackStore } from '@/store/backStore';

withDefaults(
  defineProps<{
    title?: string;
    rightText?: string;
    clickLeft?: () => void;
    clickRight?: () => void;
  }>(),
  {
    clickLeft: () => {
      const backStore = useBackStore();
      backStore.back();
    },
  },
);
</script>

<template>
  <van-nav-bar
    :title="title"
    left-arrow
    :right-text="rightText"
    @click-left="() => clickLeft()"
    @click-right="() => clickRight?.()"
  >
    <template v-if="Object.keys($slots).includes('title')" #title>
      <slot name="title" />
    </template>
    <template v-if="Object.keys($slots).includes('left')" #left>
      <slot name="left" />
    </template>
    <template v-if="Object.keys($slots).includes('right')" #right>
      <slot name="right" />
    </template>
  </van-nav-bar>
</template>

<style scoped>
/* 两边操作区按实际宽度占位。标题短时居中，长时在按钮之前截断。 */
.van-nav-bar :deep(.van-nav-bar__left),
.van-nav-bar :deep(.van-nav-bar__right) {
  position: static;
  align-self: stretch;
  white-space: nowrap;
}
@media (max-width: 799px) {
  .van-nav-bar :deep(.van-nav-bar__content) {
    display: grid;
    grid-template-columns: 1fr minmax(0, max-content) 1fr;
  }
  .van-nav-bar :deep(.van-nav-bar__left),
  .van-nav-bar :deep(.van-nav-bar__right) {
    padding-inline: var(--media-gutter);
  }
  .van-nav-bar :deep(.van-nav-bar__left) { justify-self: start; }
  .van-nav-bar :deep(.van-nav-bar__right) { justify-self: end; }
  .van-nav-bar :deep(.van-nav-bar__title) { grid-column: 2; max-width: 100%; }
}
@media (min-width: 800px) {
  .van-nav-bar :deep(.van-nav-bar__content) {
    justify-content: flex-start;
    padding-inline: var(--media-gutter);
    gap: 8px;
  }
  .van-nav-bar :deep(.van-nav-bar__left),
  .van-nav-bar :deep(.van-nav-bar__right) {
    padding: 0;
  }
  .van-nav-bar :deep(.van-nav-bar__left) { min-width: 36px; }
  .van-nav-bar :deep(.van-nav-bar__title) { margin: 0; }
  .van-nav-bar :deep(.van-nav-bar__right) { margin-left: auto; }
  .van-nav-bar :deep(.van-nav-bar__arrow) { color: var(--van-text-color-2); }
}
</style>
