<script setup lang="ts">
import type { MarketSource } from '@wuji-tauri/source-extension';
import { MarketSourceContentCard } from '@wuji-tauri/components';
import { permissionStyle, permissionText } from '@/utils/marketSource';

defineProps<{
  source?: MarketSource;
}>();

const show = defineModel<boolean>('show');
</script>

<template>
  <van-action-sheet v-model:show="show" title="订阅源详情" class="media-sheet p-2" teleport="body">
    <van-cell title="名称" :value="source?.name" />
    <div v-if="source" class="flex items-center gap-2 px-4 py-1">
      <van-tag type="primary">
        v{{ source.version }}
      </van-tag>
      <van-tag v-bind="permissionStyle(source)">
        {{ permissionText(source) }}
      </van-tag>
    </div>
    <van-list v-if="source">
      <MarketSourceContentCard
        v-for="(sourceContent, index) in source.sourceContents"
        :key="index"
        :source="source"
        :item="sourceContent"
        :on-click="() => {}"
      />
    </van-list>
  </van-action-sheet>
</template>

<style scoped lang="less">
:deep(.van-cell__title) {
  width: 40px;
}
</style>
