<script setup lang="ts">
import type { BookItem, ComicItem } from '@wuji-tauri/source-extension';
import { showFailToast } from 'vant';
import { computed, ref, watch } from 'vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import { useDownloadStore } from '@/store';

const props = defineProps<{
  category: 'Book' | 'Comic';
  item: BookItem | ComicItem;
  sourceId: string;
  current?: string;
}>();
const show = defineModel<boolean>('show', { required: true });
const downloads = useDownloadStore();
const start = ref(1);
const count = ref(1);
const busy = ref(false);
const unit = computed(() => props.category === 'Book' ? '章' : '话');
const chapters = computed(() => props.item.chapters || []);
const total = computed(() => chapters.value.length);
const current = computed(() => chapters.value.findIndex(c => c.id === props.current) + 1);
const remaining = computed(() => total.value - Number(start.value) + 1);
const end = computed(() => Number(start.value) + Number(count.value) - 1);
const valid = computed(() => start.value >= 1 && count.value >= 1 && end.value <= total.value);

function select(from: number, size: number) {
  start.value = from;
  count.value = Math.min(size, total.value - from + 1);
}
watch(show, (open) => {
  if (open)
    select(current.value || 1, props.current ? 1 : total.value);
}, { immediate: true });
watch(() => [props.item.id, props.sourceId, chapters.value], () => {
  show.value = false;
});
useAndroidOverlayBack(show);

async function submit() {
  if (!valid.value || busy.value)
    return;
  busy.value = true;
  try {
    if (await downloads.startChapterDownload(props.category, props.item, props.sourceId, Number(start.value), Number(count.value)))
      show.value = false;
  }
  catch (error) {
    showFailToast(error instanceof Error ? error.message : '添加下载任务失败');
  }
  finally {
    busy.value = false;
  }
}
</script>

<template>
  <van-popup v-model:show="show" teleport="body" closeable round class="media-sheet">
    <div class="max-h-[80vh] overflow-y-auto p-5">
      <h3 class="media-title pr-8">
        选择下载范围
      </h3>
      <p class="media-count mt-1 truncate">
        {{ item.title }} · 共 {{ total }} {{ unit }}
      </p>
      <div class="my-2 -ml-2 flex shrink-0 flex-wrap gap-1">
        <button v-if="current" class="media-action" :disabled="busy" @click="select(current, 1)">
          仅本{{ unit }}
        </button>
        <button v-if="current && current < total" class="media-action" :disabled="busy" @click="select(current, 10)">
          从本{{ unit }}起 {{ Math.min(10, total - current + 1) }} {{ unit }}
        </button>
        <button class="media-action" :disabled="busy" @click="select(1, total)">
          全部
        </button>
      </div>
      <label class="mb-3 flex items-center justify-between text-sm">
        起始序号
        <van-stepper v-model="start" integer :min="1" :max="total" :disabled="busy" input-width="68px" />
      </label>
      <label class="mb-3 flex items-center justify-between text-sm">
        下载数量
        <van-stepper v-model="count" integer :min="1" :max="Math.max(1, remaining)" :disabled="busy" input-width="68px" />
      </label>
      <div v-if="valid" class="my-4 rounded-lg bg-[--van-background] p-3 text-sm">
        <p class="truncate">
          {{ start }} · {{ chapters[start - 1]?.title }}
        </p>
        <p v-if="count > 1" class="mt-1 truncate">
          {{ end }} · {{ chapters[end - 1]?.title }}
        </p>
      </div>
      <van-button block round type="primary" :loading="busy" :disabled="!valid" @click="submit">
        下载所选 {{ count }} {{ unit }}
      </van-button>
    </div>
  </van-popup>
</template>
