<script setup lang="ts">
import { getScrollParent } from '@vant/use';
import { ref } from 'vue';

defineProps<{ disabled?: boolean }>();

const scrollingToTop = ref(false);

function onTouchStart(event: TouchEvent) {
  // Vant 会在滑动中重新判断是否到顶。只有从顶部开始的手势才允许刷新。
  const scroll = getScrollParent(event.currentTarget as HTMLElement);
  scrollingToTop.value = (scroll instanceof Element ? scroll.scrollTop : window.scrollY) > 0;
}
</script>

<template>
  <van-pull-refresh
    :disabled="disabled || scrollingToTop"
    @touchstart.passive="onTouchStart"
    @touchend="scrollingToTop = false"
    @touchcancel="scrollingToTop = false"
  >
    <slot />
  </van-pull-refresh>
</template>

<style scoped>
/* 只有显式指定滚动的列表才由自身滚动，其他页面由 Vant 查找外层滚动容器。 */
.van-pull-refresh.overflow-y-auto {
  overflow-y: auto;
}
</style>
