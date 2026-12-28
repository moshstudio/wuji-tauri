<script setup lang="ts">
defineProps<{ count: number }>();
defineEmits<{ clear: [] }>();
</script>

<template>
  <van-collapse-item name="历史记录" class="source-history">
    <template #title>
      历史记录 <span class="media-count ml-1">{{ count }}</span>
    </template>
    <template #value>
      <button
        class="media-tool van-haptics-feedback font-normal text-[--van-text-color-2]"
        aria-label="清空历史记录" @keydown.stop @click.stop="$emit('clear')"
      >
        清空
      </button>
    </template>
    <slot />
  </van-collapse-item>
</template>

<style scoped>
.source-history :deep(.van-cell__value) { flex: none; }
.source-history :deep(.van-collapse-item__title:not(.van-collapse-item__title--expanded) .van-cell__value) { display: none; }
</style>
