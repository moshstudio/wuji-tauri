<script setup lang="ts">
import { ref } from 'vue';

defineProps<{ index?: number; total?: number; unit?: string; comic?: boolean; settings?: boolean }>();
const emit = defineEmits<{ previous: []; next: []; directory: []; appearance: []; settings: []; seek: [number] }>();
const preview = ref<number>();
function commit(value: number) {
  preview.value = undefined;
  emit('seek', value);
}
</script>

<template>
  <div class="reader-tools">
    <div class="navigation">
      <button @click="emit('previous')">
        <van-icon name="arrow-left" />{{ comic ? '上一话' : '上一章' }}
      </button>
      <button v-if="comic" class="directory" @click="emit('directory')">
        <van-icon name="orders-o" />目录
      </button>
      <div v-else class="min-w-0 flex-1">
        <div class="media-count text-center">
          {{ preview ?? index }} / {{ total }} {{ unit }}
        </div>
        <van-slider
          :model-value="preview ?? index" :min="1" :max="Math.max(2, total || 0)" :disabled="!total || total < 2"
          button-size="14px" class="my-2" @drag-start="preview = index" @drag-end="preview = undefined"
          @update:model-value="value => { if (preview !== undefined) preview = value }" @change="commit"
        />
      </div>
      <button @click="emit('next')">
        {{ comic ? '下一话' : '下一章' }}<van-icon name="arrow" />
      </button>
      <button v-if="comic && settings" aria-label="阅读设置" @click="emit('settings')">
        <van-icon name="setting-o" size="20" />
      </button>
    </div>
    <div v-if="!comic" class="actions">
      <button @click="emit('directory')">
        <van-icon name="orders-o" size="20" />目录
      </button>
      <slot />
      <button @click="emit('appearance')">
        <van-icon name="font-o" size="20" />界面
      </button>
      <button @click="emit('settings')">
        <van-icon name="setting-o" size="20" />设置
      </button>
    </div>
  </div>
</template>

<style scoped>
.reader-tools { max-width:680px; margin-inline:auto; width:100%; font-size:var(--media-control-size); }
.navigation, .actions { display:flex; justify-content:space-between; align-items:center; gap:12px; }
.reader-tools button { display:inline-flex; align-items:center; justify-content:center; gap:4px; min-height:40px; padding-inline:6px; border-radius:8px; }
.actions { margin-top:8px; padding-top:8px; border-top:1px solid var(--van-border-color); gap:4px; }
.actions > :deep(button) {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  padding: 6px 4px;
  gap: 6px;
  border-radius: var(--media-cover-radius);
  font-size: var(--media-label-size);
  line-height: 20px;
}
.reader-tools button:active, .directory { color:var(--van-primary-color); }
</style>
