<script setup lang="ts">
import { computed, onActivated, onMounted, ref, watch } from 'vue';
import { vTabSlide } from '@/utils/motion';

const props = defineProps<{
  tabs: { value: string; text: string; count: number }[];
  placeholder: string;
  multiple?: boolean;
}>();
const model = defineModel<string>({ required: true });
const query = defineModel<string>('query', { required: true });
const nav = ref<HTMLElement>();
const current = computed(() => props.tabs.find(tab => tab.value === model.value) ?? props.tabs[0]);

function revealActive() {
  const strip = nav.value;
  const active = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!strip || !active)
    return;
  const left = active.offsetLeft - strip.scrollLeft;
  const right = left + active.offsetWidth + 12 - strip.clientWidth;
  if (left < 0 || right > 0)
    strip.scrollLeft += left < 0 ? left : right;
}
onMounted(revealActive);
onActivated(revealActive);
watch(current, revealActive, { flush: 'post' });
</script>

<template>
  <div class="shelf-toolbar">
    <div class="flex items-center gap-2">
      <nav ref="nav" v-tab-slide="current?.value" class="scrollbar-hide relative -ml-2 flex min-w-0 flex-1 gap-2 overflow-x-auto" aria-label="收藏分组">
        <button v-for="tab in tabs" :key="tab.value" class="media-tab" :aria-pressed="current?.value === tab.value" @click="model = tab.value">
          <span class="truncate" :title="tab.text">{{ tab.text }}</span>
          <span class="media-count">{{ tab.count }}</span>
        </button>
      </nav>
      <slot name="add" />
    </div>
    <div class="tools" :class="{ multiple, 'has-refresh': $slots.refresh }">
      <van-search v-model="query" :placeholder="placeholder" :aria-label="placeholder" />
      <div class="filters">
        <slot />
      </div>
      <slot name="refresh" />
    </div>
    <slot name="status" />
  </div>
</template>

<style scoped>
.shelf-toolbar {
  flex: none;
  padding-inline: var(--media-gutter);
  border-bottom: 1px solid var(--van-border-color);
  margin-bottom: var(--media-space);
  background: var(--van-background-2);
  container-type: inline-size;
}
nav {
  padding-right: 12px;
  mask-image: linear-gradient(to left, transparent, #000 12px);
}
.media-tab { max-width: min(65%, 260px); }
.tools { display: flex; gap: var(--media-space); align-items: center; padding: var(--media-space) 0; }
.tools > .van-search { flex: 1; max-width: 440px; }
.filters { display: flex; min-width: 0; height: var(--media-control-height); }
.multiple .filters { flex: 1.7; max-width: 620px; }
.multiple :deep(.compact-dropdown) { flex: 1; }
@container (max-width: 680px) {
  .tools.multiple {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px 10px;
    padding-bottom: 6px;
  }
  .multiple > .van-search { max-width: none; }
  .multiple:not(.has-refresh) > .van-search { grid-column: 1 / -1; }
  .multiple .filters { grid-row: 2; grid-column: 1 / -1; max-width: none; }
  .multiple :deep(.compact-dropdown) { --van-dropdown-menu-title-padding: 0 14px 0 2px; }
  .multiple :deep(.van-dropdown-menu__title::after) { right: 3px; }
}
</style>
