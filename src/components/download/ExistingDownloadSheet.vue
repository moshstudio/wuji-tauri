<script setup lang="ts">
import { useEventListener } from '@vueuse/core';
import { onBeforeUnmount, shallowRef, watch } from 'vue';
import { useVideoOverlayTarget } from '@/composables/useVideoOverlayTarget';
import { downloadPrompt, finishDownloadChoice } from '@/store/download/conflict';
import { registerOverlayBackHandler } from '@/utils/overlayBack';

const target = useVideoOverlayTarget();

// 关闭动画结束前保留文案和高度，避免面板瞬间缩小。
const content = shallowRef(downloadPrompt.value);
function cancel() {
  finishDownloadChoice();
}

watch(downloadPrompt, (prompt, _, onCleanup) => {
  if (prompt) {
    content.value = prompt;
    onCleanup(registerOverlayBackHandler(() => {
      cancel();
      return true;
    }));
  }
}, { immediate: true });

useEventListener(window, 'keydown', (event) => {
  if (downloadPrompt.value && event.key === 'Escape') {
    event.preventDefault();
    event.stopImmediatePropagation();
    cancel();
  }
}, { capture: true });
onBeforeUnmount(cancel);
</script>

<template>
  <van-action-sheet
    :show="!!downloadPrompt" class="media-sheet download-choice" :teleport="target"
    :title="content?.title" :description="content?.name"
    :actions="content?.actions" cancel-text="取消"
    :close-on-click-action="false" close-on-popstate
    @closed="content = downloadPrompt"
    @select="item => finishDownloadChoice(item.value)"
    @update:show="visible => !visible && cancel()"
  />
</template>

<style>
.download-choice .van-action-sheet__description,
.download-choice .van-action-sheet__subname {
  color: var(--van-text-color-2);
}

.download-choice .van-action-sheet__description {
  overflow-wrap: anywhere;
  max-height: 20vh;
  overflow-y: auto;
}
</style>
