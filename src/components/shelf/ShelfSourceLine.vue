<script setup lang="ts">
import type { ShelfSource } from '@/utils/shelf';
import { showToast } from 'vant';
import { computed } from 'vue';

const props = defineProps<{ source: ShelfSource; details: string[] }>();
const label = computed(() => props.source.issue === 'disabled'
  ? ['源未启用', props.source.name].filter(Boolean).join(' · ')
  : '源不存在');
const text = computed(() => [props.source.issue ? '' : props.source.name, ...props.details].filter(Boolean).join(' · '));
</script>

<template>
  <span class="flex h-4 min-w-0 items-center gap-1 text-xs text-[--van-text-color-2]">
    <span
      v-if="source.issue" class="-m-1 inline-flex shrink-0 cursor-help p-1"
      role="img" :aria-label="label" :title="label"
      @pointerdown.stop @click.stop="showToast(label)"
    >
      <svg
        width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
        :style="{ color: source.issue === 'disabled' ? 'var(--van-warning-color)' : 'var(--van-danger-color)' }"
      >
        <g v-if="source.issue === 'disabled'">
          <circle cx="12" cy="12" r="9" />
          <path d="M9.5 8.5v7m5-7v7" />
        </g>
        <path v-else d="M7 7a5 5 0 0 0 0 10h3m4-10h3a5 5 0 0 1 3 9M8 12h4m4 0h.1M3 3l18 18" />
      </svg>
    </span>
    <span v-if="text" class="truncate">{{ text }}</span>
  </span>
</template>
