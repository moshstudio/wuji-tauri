<script setup lang="ts">
import type { MarketSource } from '@wuji-tauri/source-extension';
import type { TagProps } from 'vant';
import { computed } from 'vue';

const props = defineProps<{
  source: MarketSource;
  click: (source: MarketSource) => void;
  permissionText: (source: MarketSource) => string | undefined;
  permissionStyle: (source: MarketSource) => Partial<TagProps> | undefined;
  showMoreOptions: (source: MarketSource) => void;
}>();

const permissionStyle = computed(() => {
  return props.permissionStyle(props.source);
});
</script>

<template>
  <div
    class="active-bg-scale flex min-w-0 flex-col gap-2 border-b border-[--van-border-color] py-3"
    @click="() => click(source)"
  >
    <div class="flex items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="media-item-title truncate" :title="source.name">
          {{ source.name }}
        </div>
        <div class="media-count mt-1 truncate">
          v{{ source.version }} · {{ source.sourceContents?.length || 0 }} 个源
        </div>
      </div>
      <button type="button" class="media-action" :aria-label="`管理 ${source.name}`" @click.stop="showMoreOptions(source)">
        <van-icon name="ellipsis" size="20" />
      </button>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <van-tag
        type="success"
        :plain="source.isPublic ? false : true"
      >
        {{ source.isPublic ? '公开' : '私有' }}
      </van-tag>
      <van-tag v-if="source.isBanned" type="danger">
        封禁
      </van-tag>
      <van-tag v-if="permissionText(source)" v-bind="permissionStyle">
        {{ permissionText(source) }}
      </van-tag>
    </div>
  </div>
</template>
