<script setup lang="ts">
import type { MarketSource } from '@wuji-tauri/source-extension';
import type { TagProps } from 'vant';
import { computed } from 'vue';
import { getSourceTypeTheme } from '../../../utils/source';
import LikeButton from '../../LikeButton.vue';

const props = defineProps<{
  source: MarketSource;
  isImported: boolean;
  importing?: boolean;
  click: (source: MarketSource) => void;
  onImport: (source: MarketSource) => void;
  permissionText: (source: MarketSource) => string | undefined;
  permissionStyle: (source: MarketSource) => Partial<TagProps> | undefined;
  onLike: (source: MarketSource) => void;
}>();

const categories = computed(() => [...new Set(props.source.sourceContents?.map(item => getSourceTypeTheme(item.type).label))].join(' · '));
</script>

<template>
  <article class="package">
    <button class="details" :title="source.name" @click="click(source)">
      <strong class="media-item-title block truncate">{{ source.name }}</strong>
      <span class="media-count mt-1 block truncate">
        v{{ source.version }} · {{ source.sourceContents?.length || 0 }} 个源
      </span>
    </button>
    <van-button
      size="small" :type="isImported ? 'default' : 'primary'" :loading="importing"
      :aria-label="`${isImported ? '管理' : '导入'} ${source.name}`" @click="onImport(source)"
    >
      {{ isImported ? '已导入' : '导入' }}
    </van-button>
    <div class="flex min-w-0 items-center gap-2">
      <van-tag v-if="permissionText(source)" class="shrink-0" v-bind="permissionStyle(source)">
        {{ permissionText(source) }}
      </van-tag>
      <span class="truncate text-[13px] text-[--van-text-color-2]" :title="categories">{{ categories }}</span>
    </div>
    <LikeButton :count="source.thumbsUp" :like-action="() => onLike(source)" :aria-label="`点赞 ${source.name}`" />
  </article>
</template>

<style scoped>
.package { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px 12px; align-items:center; padding-block:12px; border-bottom:1px solid var(--van-border-color); }
.details { min-width:0; padding-block:4px; text-align:left; }
.package :deep(.van-button) { min-width:60px; }
.package :deep(.van-button--mini) { border-color:transparent; color:var(--van-text-color-2); background:transparent; }
</style>
