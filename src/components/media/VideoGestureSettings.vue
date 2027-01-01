<script setup lang="ts">
import { onDeactivated } from 'vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import { videoOverlayTarget } from '@/composables/useVideoOverlayTarget';
import { useSettingStore } from '@/store';

const show = defineModel<boolean>('show', { required: true });
const settings = useSettingStore();
const choices = [
  { key: 'seekSeconds', title: '双击两侧快进或快退', options: [[0, '关闭'], [5, '5 秒'], [10, '10 秒'], [15, '15 秒'], [30, '30 秒']] },
  { key: 'holdRate', title: '长按临时倍速', options: [[0, '关闭'], [1.5, '1.5×'], [2, '2×'], [2.5, '2.5×'], [3, '3×']] },
  { key: 'sensitivity', title: '横滑进度灵敏度', options: [[0.5, '精细'], [1, '适中'], [1.5, '快速']] },
] as const;
const switches = [
  { key: 'brightness', title: '左侧上下滑动调亮度' },
  { key: 'volume', title: '右侧上下滑动调播放器音量' },
  { key: 'swipeEpisodes', title: '中间上下滑动切集' },
  { key: 'showLock', title: '全屏显示锁定按钮' },
] as const;
useAndroidOverlayBack(show);
onDeactivated(() => {
  show.value = false;
});
</script>

<template>
  <van-action-sheet v-model:show="show" class="media-sheet" :teleport="videoOverlayTarget()" title="视频播放手势" cancel-text="完成">
    <div class="gesture-options">
      <p class="text-[13px] text-[--van-text-color-2]">
        触屏时单击显示或隐藏控件，双击中间播放或暂停。横滑预览进度，松手跳转。
      </p>
      <div v-for="item in choices" :key="item.key" class="my-4">
        <div class="mb-2 text-sm">
          {{ item.title }}
        </div>
        <div class="flex gap-1.5" role="group" :aria-label="item.title">
          <button
            v-for="[value, text] in item.options" :key="value"
            :aria-pressed="settings.videoGestures[item.key] === value"
            @click="settings.videoGestures[item.key] = value"
          >
            {{ text }}
          </button>
        </div>
      </div>
      <van-cell v-for="item in switches" :key="item.key" center clickable :title="item.title" @click="settings.videoGestures[item.key] = !settings.videoGestures[item.key]">
        <template #right-icon>
          <van-switch v-model="settings.videoGestures[item.key]" :aria-label="item.title" @click.stop />
        </template>
      </van-cell>
    </div>
  </van-action-sheet>
</template>

<style scoped>
.gesture-options { padding: 4px 16px 12px; --van-cell-horizontal-padding: 0; }
.gesture-options button { flex: 1; border-radius: 6px; min-height: 40px; background: var(--media-field); font-size: 13px; }
.gesture-options button[aria-pressed=true] { background: var(--media-solid); color: white; font-weight: 600; }
</style>
