<script setup lang="ts">
defineProps<{ title: string; hint?: string; loading?: boolean; error?: boolean; action?: string; icon?: string }>();
defineEmits<{ action: [] }>();
</script>

<template>
  <section class="media-state flex flex-col items-center gap-3 px-5 py-10 sm:py-14 text-center text-[--van-text-color-2]" role="status">
    <van-loading v-if="loading" size="26" />
    <slot v-else name="icon">
      <van-icon :name="icon || (error ? 'warning-o' : 'search')" size="30" :color="error ? 'var(--van-warning-color)' : 'var(--van-text-color-3)'" />
    </slot>
    <p class="text-[15px] font-medium leading-6 text-[--van-text-color]">
      {{ title }}
    </p>
    <p v-if="hint" class="max-w-md text-[13px] leading-5">
      {{ hint }}
    </p>
    <div v-if="action || $slots.default" class="mt-2 flex flex-wrap justify-center gap-2">
      <van-button v-if="action" size="small" plain type="primary" class="rounded-[--media-cover-radius]" @click="$emit('action')">
        {{ action }}
      </van-button>
      <slot />
    </div>
  </section>
</template>
