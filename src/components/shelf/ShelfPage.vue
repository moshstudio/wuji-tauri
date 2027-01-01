<script setup lang="ts">
import type { ActionSheetAction } from 'vant';
import type { ComputedRef } from 'vue';
import type { Entry, Layout, Shelf, ShelfKind, ShelfRow } from '@/utils/shelf';
import { useStorage } from '@vueuse/core';
import { LoadImage } from '@wuji-tauri/components';
import { showConfirmDialog, showToast } from 'vant';
import { computed, onActivated, onDeactivated, ref, shallowRef, watch } from 'vue';
import CompactDropdown from '@/components/CompactDropdown.vue';
import ContentState from '@/components/ContentState.vue';
import MNavBar from '@/components/header/MNavBar.vue';
import MotionCollapse from '@/components/MotionCollapse.vue';
import { useAndroidOverlayBack } from '@/composables/useAndroidOverlayBack';
import { useShelfSources } from '@/hooks/useShelfSources';
import { useShelfTasks } from '@/hooks/useShelfTasks';
import { router } from '@/router';
import { useBookChapterStore } from '@/store';
import { batchEnqueue, enqueueOp } from '@/store/cloudSyncOps';
import { vSwap } from '@/utils/motion';
import { changeEntries, collectEntries, describeEntry, entries, filterRows, media, shelfTypes } from '@/utils/shelf';
import { mediaKey } from '@/utils/shelfIdentity';
import { showPromptDialog } from '@/utils/usePromptDialog';
import ShelfCard from './ShelfCard.vue';
import ShelfToolbar from './ShelfToolbar.vue';
import WindowGrid from './WindowGrid.vue';

const props = defineProps<{
  kind: ShelfKind;
  shelves: Shelf[];
  create: (name: string) => void;
  remove: (id: string) => void;
}>();
const emit = defineEmits<{ resume: [row: ShelfRow]; switchSource: [row: ShelfRow] }>();
const kind = props.kind;
const title = { book: '小说书架', comic: '漫画书架', photo: '图片收藏', video: '视频收藏' }[kind];
const discovery = { book: 'Book', comic: 'Comic', photo: 'Photo', video: 'Video' }[kind];
const reading = kind === 'book' || kind === 'comic';
const folder = reading ? '书架' : '收藏夹';
const getSource = useShelfSources(kind);
const prefix = `shelf.${kind}.`;
const tab = useStorage(`${prefix}folder`, '');
const sort = useStorage(`${prefix}sort`, kind === 'photo' ? 'added' : 'recent');
// 旧版会把默认网格写入本地存储。漫画改用新布局键，首次打开对齐首页，之后记住用户的选择。
const layoutKey = kind === 'comic' ? 'shelf.comic.layout.v2' : `${prefix}layout`;
const layout = useStorage<Layout>(layoutKey, reading ? 'list' : 'grid');
const order = useStorage<string[]>(`${prefix}order`, []);
const groups = computed(() => {
  const rank = new Map(order.value.map((id, index) => [id, index]));
  return [...props.shelves].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity));
});
const active = computed(() => groups.value.find(s => s.id === tab.value));
const all = computed(() => collectEntries(groups.value));
const tabs = computed(() => [
  { value: '', text: '全部', count: all.value.length },
  ...groups.value.map(g => ({ value: g.id, text: g.name, count: entries(g).length })),
]);
const scope = computed(() => active.value ? entries(active.value) : all.value);
// 刷新某一本的目录时，仅重新计算该条目的章节位置。
const descriptions = new WeakMap<Entry, ComputedRef<ShelfRow>>();
const rows = computed(() => scope.value.map((entry) => {
  let description = descriptions.get(entry);
  if (!description) {
    description = computed(() => describeEntry(entry, getSource(media(entry).sourceId)));
    descriptions.set(entry, description);
  }
  return description.value;
}));
const sourceOptions = computed(() => [
  { text: '全部来源', value: '' },
  ...[...new Set(rows.value.map(row => row.sourceId))].map(id => ({ text: getSource(id).name || id, value: id })),
]);
const query = ref('');
const source = ref('');
const state = ref('');
const sorts = [
  ...(kind === 'photo' ? [] : [{ text: kind === 'video' ? '最近观看' : '最近阅读', value: 'recent' }]),
  { text: '最近收藏', value: 'added' },
  ...(kind === 'photo' ? [] : [{ text: '最近更新', value: 'updated' }]),
  ...(reading ? [{ text: '未读最多', value: 'unread' }] : []),
  { text: '名称排序', value: 'name' },
];
const states = [
  { text: '全部状态', value: '' },
  ...(kind === 'photo'
    ? []
    : [
        { text: reading ? '未开始' : '未观看', value: 'new' },
        { text: reading ? '已开始' : '观看中', value: 'started' },
        { text: reading ? '有未读' : '有未看剧集', value: 'more' },
        { text: reading ? '已追平' : '已看完', value: reading ? 'caught' : 'finished' },
      ]),
  { text: '源未启用', value: 'disabled' },
  { text: '源不存在', value: 'missing' },
];
const layouts: { text: string; value: Layout }[] = [
  { text: '列表', value: 'list' },
  { text: '网格', value: 'grid' },
  { text: '大图', value: 'large' },
];
if (kind === 'photo')
  layouts.push({ text: '瀑布流', value: 'waterfall' });
const filtered = computed(() => filterRows(rows.value, query.value, source.value, state.value, sort.value));
const list = computed(() => layout.value === 'list');
const grid = ref<{ reset: () => void; animateRemoval: () => void }>();
const editing = ref(false);
const selected = ref(new Set<string>());
const picked = computed(() => filtered.value.filter(row => selected.value.has(row.key)));
const cached = shallowRef(new Set<string>());
const cache = useBookChapterStore();
async function readCache() {
  if (kind !== 'book')
    return;
  const chapters = await cache.listCachedChapters().catch(() => []);
  cached.value = new Set(chapters.map(c => mediaKey({ id: c.book_id, sourceId: c.source_id })));
}
onActivated(readCache);
const { refresh, progress, download, stop } = useShelfTasks(() => props.shelves);
const menu = ref(false);
const menuTitle = ref('');
const actions = shallowRef<ActionSheetAction[]>([]);
const preview = shallowRef<ShelfRow>();
const showPreview = ref(false);
function exit() {
  editing.value = false;
  selected.value.clear();
}
useAndroidOverlayBack(editing, exit);
useAndroidOverlayBack(menu);
useAndroidOverlayBack(showPreview);
onDeactivated(() => {
  menu.value = showPreview.value = false;
  exit();
});
function clearFilters() {
  query.value = source.value = state.value = '';
}
watch(active, (current, old) => {
  if (current?.id !== old?.id) {
    clearFilters();
    exit();
    grid.value?.reset();
  }
});
watch([query, source, state, sort], () => {
  selected.value.clear();
  grid.value?.reset();
});
watch(filtered, (next) => {
  if (selected.value.size) {
    const visible = new Set(next.map(r => r.key));
    selected.value.forEach((key) => {
      if (!visible.has(key))
        selected.value.delete(key);
    });
  }
});
function choose(title: string, items: ActionSheetAction[]) {
  menuTitle.value = title;
  actions.value = items;
  menu.value = true;
}
function action(name: string, run: () => unknown, danger = false): ActionSheetAction {
  return { name, color: danger ? 'var(--van-danger-color)' : undefined, callback: () => {
    menu.value = false;
    run();
  } };
}
async function nameGroup(group?: Shelf) {
  const name = await showPromptDialog({
    title: (group ? '重命名' : '新建') + folder,
    placeholder: '请输入名称',
    defaultValue: group?.name,
    formatter: v => v.slice(0, 40),
  });
  if (!name || name === group?.name)
    return;
  if (props.shelves.some(s => s.name === name)) {
    showToast('名称已存在');
    return;
  }
  if (group) {
    if (!props.shelves.includes(group))
      return;
    group.name = name;
    const { id, createTime } = group;
    const now = Date.now();
    Object.assign(group, { _modifiedAt: now });
    enqueueOp({ type: shelfTypes[kind], op: 'upsertShelf', entityId: id, payload: { id, name, createTime, _modifiedAt: now }, clientUpdatedAt: now });
  }
  else {
    props.create(name);
    tab.value = props.shelves.find(s => s.name === name)?.id || '';
  }
}
async function deleteGroup(group: Shelf) {
  const size = entries(group).length;
  const ok = await showConfirmDialog({
    title: `删除${folder}「${group.name}」？`,
    message: `将移除其中 ${size} 项收藏。${kind === 'book' ? '仅在此书架的书籍也会清除章节缓存。' : ''}此操作无法撤销。`,
    confirmButtonText: '删除',
    confirmButtonColor: 'var(--van-danger-color)',
  }).catch(() => false);
  if (!ok)
    return;
  if (!props.shelves.includes(group) || size !== entries(group).length) {
    showToast('收藏已变化，请重新确认');
    return;
  }
  props.remove(group.id);
  tab.value = '';
}
function manage() {
  const group = active.value;
  const options = [action(`新建${folder}`, () => nameGroup())];
  if (group) {
    options.push(action('重命名', () => nameGroup(group)));
    if (groups.value.length > 1) {
      options.push(action('移到最前', () => {
        order.value = [group.id, ...groups.value.filter(s => s !== group).map(s => s.id)];
      }));
      options.push(action(`删除${folder}`, () => deleteGroup(group), true));
    }
  }
  else {
    for (const g of groups.value) {
      options.push(action(`管理「${g.name}」`, () => {
        tab.value = g.id;
        manage();
      }));
    }
  }
  choose(group?.name || `管理${folder}`, options);
}
function apply(group: Shelf, items: ShelfRow[], target?: Shelf) {
  if (!props.shelves.includes(group) || (target && !props.shelves.includes(target))) {
    showToast('收藏已变化，请重新选择');
    exit();
    return;
  }
  const keys = new Set(items.map(row => row.key));
  const { changed, ops } = changeEntries(kind, group, keys, target);
  if (changed)
    grid.value?.animateRemoval();
  batchEnqueue(() => {
    for (const op of ops)
      enqueueOp(op);
  });
  showToast(`${(target ? '已移动 ' : '已移除 ') + changed} 项${changed < keys.size ? `，跳过重复或已变化的收藏 ${keys.size - changed} 项` : ''}`);
  exit();
}
function groupAction(items: ShelfRow[], moving: boolean, group = active.value) {
  if (!items.length)
    return;
  if (!group) {
    const ids = new Set(items.map(r => r.key));
    const groupsWithItems = groups.value.map((g) => {
      const members = new Set(entries(g).map(e => mediaKey(media(e))).filter(key => ids.has(key)));
      return { group: g, items: items.filter(row => members.has(row.key)) };
    }).filter(g => g.items.length);
    if (groupsWithItems.length === 1) {
      const match = groupsWithItems[0];
      groupAction(match.items, moving, match.group);
      return;
    }
    if (!groupsWithItems.length) {
      showToast('收藏已变化，请重新选择');
      exit();
      return;
    }
    choose(`选择要操作的${folder}`, groupsWithItems.map(g =>
      action(`${g.group.name} · ${g.items.length} 项`, () => groupAction(g.items, moving, g.group))));
    return;
  }
  if (moving) {
    choose(`从「${group.name}」移动到`, groups.value.filter(g => g !== group).map(target =>
      action(target.name, () => apply(group, items, target))));
    return;
  }
  showConfirmDialog({
    title: `从「${group.name}」移除？`,
    message: items.length === 1 ? items[0].title : `仅移除这个${folder}中的 ${items.length} 项收藏。`,
    confirmButtonText: '移除',
    confirmButtonColor: 'var(--van-danger-color)',
  }).then(() => apply(group, items)).catch(() => {});
}
function details(row: ShelfRow) {
  const { id, sourceId } = media(row.entry);
  if (kind === 'photo')
    router.push({ name: 'PhotoDetail', params: { sourceId, id } });
  else if (kind === 'video')
    router.push({ name: 'VideoDetail', params: { sourceId, videoId: id } });
  else if (kind === 'book')
    router.push({ name: 'BookDetail', params: { sourceId, bookId: id } });
  else router.push({ name: 'ComicDetail', params: { sourceId, comicId: id } });
}
function startSelection(row: ShelfRow) {
  editing.value = true;
  selected.value.add(row.key);
}
function open(row: ShelfRow) {
  if (editing.value) {
    if (selected.value.has(row.key))
      selected.value.delete(row.key);
    else selected.value.add(row.key);
  }
  else if (reading) {
    emit('resume', row);
  }
  else {
    details(row);
  }
}
function more(row: ShelfRow) {
  const options = [action('查看详情', () => details(row))];
  if (kind === 'book' || kind === 'comic')
    options.push(action('换源搜索', () => emit('switchSource', row)));
  if (kind === 'photo' && row.cover) {
    options.push(action('预览大图', () => {
      preview.value = row;
      showPreview.value = true;
    }));
  }
  if (!progress.value)
    options.push(action('下载', () => download([row])));
  if (groups.value.length > 1)
    options.push(action(`移动到其他${folder}`, () => groupAction([row], true)));
  options.push(action(`从${folder}移除`, () => groupAction([row], false), true));
  choose(row.title, options);
}
function select(invert: boolean) {
  selected.value = new Set(filtered.value.filter(row => !invert || !selected.value.has(row.key)).map(row => row.key));
}
</script>

<template>
  <div class="media-page flex h-full flex-col overflow-hidden">
    <MNavBar :title="title" :click-left="editing ? exit : undefined">
      <template #right>
        <button v-if="!editing" class="media-action" :aria-label="`管理${folder}`" @click="manage">
          <van-icon name="ellipsis" size="20" />
        </button>
        <button class="media-action" @click="editing ? exit() : editing = true">
          {{ editing ? '完成' : '多选' }}
        </button>
      </template>
    </MNavBar>
    <ShelfToolbar
      v-model="tab" v-model:query="query" :tabs="tabs" multiple
      :placeholder="reading ? '搜索书名、作者或来源' : '搜索标题或来源'"
    >
      <template #add>
        <button class="media-action" :aria-label="`新建${folder}`" :title="`新建${folder}`" @click="nameGroup()">
          <van-icon name="plus" size="18" />
        </button>
      </template>
      <CompactDropdown v-model="sort" label="排序" :options="sorts" />
      <CompactDropdown v-model="source" label="来源" :options="sourceOptions" />
      <CompactDropdown v-model="state" label="状态" :options="states" />
      <CompactDropdown v-model="layout" label="布局" :options="layouts" />
      <template v-if="kind !== 'photo' && !progress" #refresh>
        <button class="media-action" :disabled="!filtered.length" title="刷新筛选结果" @click="refresh(filtered)">
          <van-icon name="replay" />刷新
        </button>
      </template>
      <template #status>
        <MotionCollapse :show="!!(progress || query || source || state)">
          <div class="flex items-center justify-between gap-2 pb-2 text-xs text-[--van-text-color-2]">
            <span role="status">{{ progress || `找到 ${filtered.length} 项` }}</span>
            <button class="media-action" @click="progress ? stop() : clearFilters()">
              {{ progress ? '停止' : '清除筛选' }}
            </button>
          </div>
        </MotionCollapse>
      </template>
    </ShelfToolbar>
    <WindowGrid
      ref="grid" v-swap="[tab, sort, source, state]" :items="filtered" :item-key="row => row.key"
      :kind="list ? 'list' : kind" :large="layout === 'large'"
      :waterfall="layout === 'waterfall'"
    >
      <template #default="{ item }">
        <ShelfCard
          :row="item" :kind="kind" :list="list" :waterfall="layout === 'waterfall'"
          :selected="selected.has(item.key)" :editing="editing" :cached="cached.has(item.key)"
          @open="open(item)" @select="startSelection(item)" @more="more(item)"
        />
      </template>
      <template #empty>
        <ContentState v-if="rows.length" title="没有匹配的收藏" action="清除筛选" @action="clearFilters" />
        <ContentState v-else icon="star-o" :title="active ? `这个${folder}还是空的` : '暂无收藏'" action="去发现" @action="router.push({ name: discovery })" />
      </template>
    </WindowGrid>
    <MotionCollapse :show="editing" bottom>
      <div class="media-selection-bar">
        <span>已选 {{ picked.length }}</span>
        <button @click="select(false)">
          全选
        </button>
        <button @click="select(true)">
          反选
        </button>
        <button :disabled="!picked.length || !!progress" @click="download(picked)">
          下载
        </button>
        <button v-if="groups.length > 1" :disabled="!picked.length" @click="groupAction(picked, true)">
          移动
        </button>
        <button class="remove text-[--van-danger-color]" :disabled="!picked.length" @click="groupAction(picked, false)">
          移除
        </button>
      </div>
    </MotionCollapse>
    <van-action-sheet v-model:show="menu" class="media-sheet" teleport="body" :title="menuTitle" :actions="actions" cancel-text="取消" />
    <van-popup v-model:show="showPreview" teleport="body" closeable destroy-on-close class="w-full bg-transparent" @click="showPreview = false">
      <LoadImage v-if="preview" :src="preview.cover" :headers="preview.headers" fit="contain" width="100%" height="85vh" :compress="false" />
    </van-popup>
  </div>
</template>

<style scoped>
button:disabled { opacity:.4; }
</style>
