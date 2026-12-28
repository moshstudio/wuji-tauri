<script setup lang="ts">
import { ref, watch } from 'vue';
import MNavBar from '@/components/header/MNavBar.vue';

const props = defineProps<{ title: string; rightText?: string; resetOn?: string }>();
defineEmits<{ action: [] }>();
const scroll = ref<HTMLElement>();
watch(() => props.resetOn, () => {
  if (scroll.value)
    scroll.value.scrollTop = 0;
});
</script>

<template>
  <div class="media-page flex h-full min-h-0 w-full flex-col overflow-hidden">
    <MNavBar :title="title" :right-text="rightText" :click-right="() => $emit('action')" />
    <div v-if="$slots.tools" class="shrink-0 border-b border-[--van-border-color]">
      <div class="content tools">
        <slot name="tools" />
      </div>
    </div>
    <div ref="scroll" class="min-h-0 flex-1 overflow-y-auto">
      <main class="content">
        <slot />
      </main>
    </div>
  </div>
</template>

<style scoped>
.content { max-width: 1120px; margin: auto; padding: var(--media-gap) var(--media-gutter); }
.tools { padding-block: 4px var(--media-space); }
.tools :deep(.van-tabs__nav--line) { padding-inline: 0; }
.tools :deep(.van-search) { max-width: 440px; }
</style>
