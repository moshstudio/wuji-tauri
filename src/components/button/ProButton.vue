<script setup lang="ts">
defineProps<{
  isPro: boolean;
  onClick?: () => void;
}>();
</script>

<template>
  <span class="membership" :class="{ active: isPro }" @click="onClick">
    PRO{{ isPro ? '' : '+' }}
  </span>
</template>

<style scoped>
.membership {
  padding: 3px 7px;
  border-radius: 4px;
  background: var(--media-field);
  color: var(--van-text-color-2);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}
.active {
  background: var(--media-song-soft);
  color: var(--media-song);
}
</style>
