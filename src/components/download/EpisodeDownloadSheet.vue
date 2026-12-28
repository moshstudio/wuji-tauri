<script setup lang="ts">
import type { VideoResource } from '@wuji-tauri/source-extension';
import { computed, ref, watch } from 'vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';

const props = defineProps<{ resource: VideoResource; current?: string; busy: boolean }>();
defineEmits<{ download: [ids: string[]] }>();
const show = defineModel<boolean>('show', { required: true });
const episodes = computed(() => props.resource.episodes || []);
const selected = ref<string[]>([]);
const currentId = computed(() => episodes.value.find(e => e.id === props.current)?.id ?? episodes.value[0]?.id);
function onlyCurrent() {
  selected.value = currentId.value ? [currentId.value] : [];
}
watch(show, (open) => {
  if (open)
    onlyCurrent();
}, { immediate: true });
useAndroidOverlayBack(show);
</script>

<template>
  <van-popup v-model:show="show" teleport="body" round closeable class="media-sheet">
    <div class="flex max-h-[80vh] flex-col p-5">
      <h3 class="media-title pr-8">
        选择下载剧集
      </h3>
      <p class="media-count mt-1 truncate">
        {{ resource.title }} · 共 {{ episodes.length }} 集
      </p>
      <div class="my-2 -ml-2 flex shrink-0 flex-wrap gap-1">
        <button class="media-action" @click="onlyCurrent">
          {{ current ? '仅本集' : '仅第一集' }}
        </button>
        <button class="media-action" @click="selected = episodes.map(e => e.id)">
          全选
        </button>
        <button class="media-action" @click="selected = []">
          清空
        </button>
      </div>
      <van-checkbox-group v-model="selected" :disabled="busy" class="grid min-h-0 grid-cols-[repeat(auto-fit,minmax(min(100%,144px),1fr))] gap-2 overflow-y-auto">
        <van-checkbox
          v-for="(episode, index) in episodes" :key="episode.id"
          :name="episode.id" shape="square" icon-size="16px"
          class="rounded-lg bg-[--van-background] px-3 py-3 text-sm"
        >
          {{ episode.title || `第 ${index + 1} 集` }}
          <span v-if="current === episode.id" class="whitespace-nowrap text-xs text-[--van-primary-color]">当前</span>
        </van-checkbox>
      </van-checkbox-group>
      <van-button class="mt-4 shrink-0" type="primary" block round :disabled="!selected.length" :loading="busy" @click="$emit('download', [...selected])">
        下载所选 {{ selected.length }} 集
      </van-button>
    </div>
  </van-popup>
</template>
