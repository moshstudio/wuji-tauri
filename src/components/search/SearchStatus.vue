<script setup lang="ts">
import { computed, inject, nextTick, ref, watch } from 'vue';
import ContentState from '@/components/ContentState.vue';
import { searchKey } from '@/hooks/useSourceSearch';

const status = inject(searchKey, null);
const root = ref<HTMLElement>();
const recommendation = computed(() => status?.recommendation.value);
const items = computed(() => status?.entries.value || []);
const matches = computed(() => items.value.filter(i => i.state === 'matches').length);
const pending = computed(() => items.value.filter(i => i.state === 'loading').length);
const failed = computed(() => items.value.filter(i => i.state === 'unavailable'));
let savedTop = 0;
watch(items, async (next, previous) => {
  const scroll = root.value?.parentElement?.querySelector<HTMLElement>('[data-source-scroll]');
  if (!scroll)
    return;
  if (!previous.length && next.length)
    savedTop = scroll.scrollTop;
  await nextTick();
  scroll.scrollTop = next.length ? 0 : savedTop;
});
</script>

<template>
  <ContentState
    v-if="recommendation && recommendation !== 'loading'" class="shrink-0 !py-4"
    :title="recommendation === 'empty' ? '暂无推荐内容' : '推荐加载失败'"
    :error="recommendation === 'unavailable'"
    action="重新加载"
    @action="status?.reload()"
  />
  <div v-show="items.length" ref="root" class="shrink-0 bg-[--van-background-2] px-4 pb-2 text-xs text-[--van-text-color-2]" role="status">
    <div class="flex items-center justify-between gap-2">
      <span>
        <van-loading v-if="pending" size="12" class="mr-1 inline-block" />
        <template v-if="pending">已返回 {{ items.length - pending }}/{{ items.length }} · </template>
        <template v-if="matches">{{ matches }} 组有结果</template>
        <template v-else-if="!pending">{{ failed.length === items.length ? '未收到可用数据' : '未找到匹配内容' }}</template>
        <template v-else>搜索中</template>
      </span>
      <button v-if="failed.length" class="media-action" @click="status?.retry()">
        重试失败项 ({{ failed.length }})
      </button>
    </div>
    <details v-if="failed.length">
      <summary class="-ml-2 w-fit cursor-pointer rounded-lg p-2 text-[13px]">
        查看未返回数据的来源
      </summary>
      <p class="max-h-16 overflow-y-auto leading-5">
        {{ failed.map(item => item.name).join('、') }}
      </p>
    </details>
  </div>
</template>
