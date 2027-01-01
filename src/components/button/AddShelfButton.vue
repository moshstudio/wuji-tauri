<script setup lang="ts">
import type { ButtonSize } from 'vant';
import { vSwap } from '@/utils/motion';

withDefaults(
  defineProps<{
    isAdded: boolean;
    addText?: string;
    addedText?: string;
    size?: ButtonSize;
    addClick: () => void;
    addedClick: () => void;
  }>(),
  {
    addText: '收藏',
    addedText: '已收藏',
    size: 'small',
  },
);
</script>

<template>
  <div class="flex items-center justify-center">
    <van-button :size="size" type="primary" @click="isAdded ? addedClick() : addClick()">
      <span v-swap="isAdded">{{ isAdded ? addedText : addText }}</span>
    </van-button>
  </div>
</template>
