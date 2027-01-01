<script setup lang="ts">
import type { SubscribeItem, SubscribeSource } from '@/types';
import { getSourceTypeTheme } from '@wuji-tauri/components';
import { computed, onDeactivated, ref, watch } from 'vue';
import CompactDropdown from '@/components/CompactDropdown.vue';
import ContentState from '@/components/ContentState.vue';
import ManagementPage from '@/components/ManagementPage.vue';
import MotionCollapse from '@/components/MotionCollapse.vue';
import { router } from '@/router';
import { useServerStore } from '@/store';
import { sourceStatus } from '@/utils/sourceHealth';

const props = defineProps<{
  sources: SubscribeSource[];
  sourceDisabled: (source: SubscribeSource) => boolean;
  enableSource: (source: SubscribeSource, enable: boolean) => void;
  enableAllSources: () => void;
  disableAllSources: () => void;
  enableItem: (
    source: SubscribeSource,
    item: SubscribeItem,
    enable: boolean,
  ) => void;
  importSource: () => void;
  updateSources: (source?: SubscribeSource) => void;
  removeSource: (source: SubscribeSource) => void;
  isLocalSource: (source: SubscribeSource) => boolean;
  updateItem: (source: SubscribeSource, item: SubscribeItem) => void;
  removeItem: (source: SubscribeSource, item: SubscribeItem) => void;
}>();

const serverStore = useServerStore();
const query = ref('');
const state = ref('');
const filters = [
  { text: '全部状态', value: '' },
  { text: '已启用', value: 'on' },
  { text: '已禁用', value: 'off' },
];
const expanded = ref(new Set<string>());
const collapsed = ref(new Set<string>());
const filtering = computed(() => !!(query.value.trim() || state.value));
watch([query, state], () => collapsed.value.clear());
const groups = computed(() => {
  const text = query.value.trim().toLowerCase();
  return props.sources.map((source) => {
    const { name, id, urls } = source.detail;
    const matched = name?.toLowerCase().includes(text) || !text;
    const items = urls.filter(item =>
      (matched || [item.name, item.id, getSourceTypeTheme(item.type).label].some(v => v?.toLowerCase().includes(text)))
      && (!state.value || (state.value === 'off') === !!(source.disable || item.disable)));
    const enabled = source.disable ? 0 : urls.filter(item => !item.disable).length;
    const open = filtering.value ? !collapsed.value.has(id) : expanded.value.has(id);
    return { source, id, name, items, enabled, total: urls.length, open, matched };
  }).filter(group => group.items.length || (!state.value && group.matched));
});
function toggle(id: string) {
  const set = filtering.value ? collapsed.value : expanded.value;
  if (set.has(id))
    set.delete(id);
  else
    set.add(id);
}
function reset() {
  query.value = '';
  state.value = '';
}

const showMenu = ref(false);
const groupId = ref<string>();
const selected = computed(() => props.sources.find(source => source.detail.id === groupId.value));
function menu(id?: string) {
  groupId.value = id;
  showMenu.value = true;
}
const actions = computed(() => {
  const source = selected.value;
  if (source) {
    return [
      { name: '更新此订阅', run: () => props.updateSources(source) },
      { name: '删除此订阅', color: 'var(--van-danger-color)', run: () => props.removeSource(source) },
    ];
  }
  if (groupId.value !== undefined)
    return [];
  return [
    { name: '更新全部订阅', run: () => props.updateSources() },
    { name: '启用所有订阅源', run: props.enableAllSources },
    { name: '禁用所有订阅源', color: 'var(--van-danger-color)', run: props.disableAllSources },
  ];
});
onDeactivated(() => showMenu.value = false);
</script>

<template>
  <ManagementPage title="管理订阅源" right-text="导入" :reset-on="JSON.stringify([query, state])" @action="importSource">
    <template #tools>
      <div class="flex flex-wrap items-center gap-1 py-2">
        <span class="media-count mr-auto">{{ filtering ? '匹配 ' : '' }}{{ groups.length }} 个订阅</span>
        <button class="media-action" @click="router.push({ name: 'SourceMarket' })">
          订阅源市场
        </button>
        <button class="media-action" @click="router.push({ name: 'SourceCheck' })">
          检测
        </button>
        <button class="media-action" :disabled="!sources.length" @click="menu()">
          批量
        </button>
      </div>
      <div class="flex items-center gap-2">
        <van-search v-model="query" class="flex-1" aria-label="搜索订阅源" placeholder="订阅、源名称或类型" />
        <CompactDropdown v-model="state" class="h-9 w-24 bg-[--media-field]" label="启用状态" :options="filters" />
      </div>
    </template>
    <ContentState v-if="!sources.length" icon="apps-o" title="暂无订阅源" action="前往订阅源市场" @action="router.push({ name: 'SourceMarket' })" />
    <ContentState v-else-if="!groups.length" title="没有匹配的订阅源" action="重置筛选" @action="reset" />
    <div v-else class="grid grid-cols-1">
      <section v-for="{ id, source, name, items, enabled, total, open } in groups" :key="id" class="border-b border-[--van-border-color]">
        <header class="flex items-center gap-2">
          <button class="flex min-w-0 flex-1 items-center gap-2 py-3 text-left" :aria-expanded="open" @click="toggle(id)">
            <van-icon name="arrow" class="group-arrow" color="var(--van-text-color-2)" />
            <span class="min-w-0">
              <span class="media-item-title block truncate" :title="name">{{ name }}</span>
              <span class="media-count mt-1 block">已启用 {{ enabled }} / {{ total }}{{ filtering ? ` · 匹配 ${items.length} 项` : '' }}</span>
            </span>
          </button>
          <van-switch
            v-if="items.length === total" :model-value="!sourceDisabled(source)" :disabled="!total" :aria-label="`整组启用或禁用 ${name}`"
            @update:model-value="value => enableSource(source, value)"
          />
          <button class="media-action" :aria-label="`管理 ${name}`" @click="menu(id)">
            <van-icon name="ellipsis" size="20" />
          </button>
        </header>
        <MotionCollapse :show="open">
          <p v-if="!items.length" class="px-4 pb-3 text-sm text-[--van-text-color-2]">
            暂无订阅项
          </p>
          <div v-for="item in items" :key="item.id" class="van-hairline--top py-1.5 pl-6">
            <div class="flex items-center gap-2">
              <span class="w-8 shrink-0 text-xs" :style="{ color: getSourceTypeTheme(item.type).textColor }">{{ getSourceTypeTheme(item.type).label }}</span>
              <span class="min-w-0 flex-1 break-all py-2 text-sm" :class="{ muted: source.disable || item.disable }">{{ item.name }}</span>
              <button v-if="serverStore.hasFeature('vip_market_source')" class="media-action" :aria-label="`编辑 ${item.name}`" @click="updateItem(source, item)">
                <van-icon name="edit" size="18" />
              </button>
              <button v-if="isLocalSource(source)" class="media-action remove" :aria-label="`删除 ${item.name}`" @click="removeItem(source, item)">
                <van-icon name="delete-o" size="18" />
              </button>
              <van-switch
                :model-value="!source.disable && !item.disable" :aria-label="`启用或禁用 ${item.name}`"
                @update:model-value="value => enableItem(source, item, value)"
              />
            </div>
            <p v-for="status in sourceStatus(item.id, source.detail.id)" :key="status.key" class="mt-1 text-xs" :class="status.failed ? 'text-[--van-danger-color]' : 'muted'">
              {{ status.text }}
            </p>
          </div>
        </MotionCollapse>
      </section>
    </div>
    <van-action-sheet
      v-model:show="showMenu" :description="selected?.detail.name || '对所有订阅源生效，不受当前筛选条件限制'"
      class="media-sheet" teleport="body"
      :actions="actions" close-on-click-action cancel-text="取消" @select="action => action.run()"
    />
  </ManagementPage>
</template>

<style scoped>
.muted, .remove { color: var(--van-text-color-2); }
button:disabled { opacity: .45; }
[aria-expanded="true"] .group-arrow { transform: rotate(90deg); }
@media (prefers-reduced-motion: no-preference) {
  .group-arrow { transition: transform 220ms var(--motion-ease); }
}
</style>
