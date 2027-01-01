<script setup lang="ts">
import type { ShelfKind, ShelfRow } from '@/utils/shelf';
import { onLongPress, useElementVisibility } from '@vueuse/core';
import { LoadImage } from '@wuji-tauri/components';
import { computed, ref, watch } from 'vue';
import { mediaKinds } from '@/utils/discovery';
import ShelfSourceLine from './ShelfSourceLine.vue';

const props = defineProps<{
  row: ShelfRow;
  kind: ShelfKind;
  list: boolean;
  waterfall: boolean;
  editing: boolean;
  selected: boolean;
  cached: boolean;
}>();
const emit = defineEmits<{ open: []; more: []; select: [] }>();
const poster = computed(() => !props.list && !props.waterfall && (props.kind === 'photo' || props.kind === 'video'));
const coverBadge = computed(() => props.row.badge || (props.kind === 'video' && !props.list ? props.row.latest : ''));
const root = ref<HTMLElement>();
const button = ref<HTMLButtonElement>();
let held = false;
let touch = false;
onLongPress(button, (event) => {
  if (event.pointerType === 'touch' && !props.editing && root.value?.isConnected) {
    held = true;
    emit('select');
  }
}, { delay: 450 });
function down(event: PointerEvent) {
  held = false;
  touch = event.pointerType === 'touch';
}
const visible = useElementVisibility(root, { rootMargin: '200px' });
const load = ref(false);
watch(visible, (value) => {
  if (value)
    load.value = true;
}, { immediate: true });
</script>

<template>
  <article ref="root" class="media-card shelf-card" :class="{ 'is-selected': selected, list, waterfall }" @contextmenu.prevent="!touch && !editing && emit('more')">
    <button
      ref="button" class="body" :aria-pressed="editing ? selected : undefined" :title="row.title"
      @pointerdown="down" @click="!held && emit('open')"
    >
      <span class="cover">
        <LoadImage v-if="row.cover && load" :src="row.cover" :headers="row.headers" width="100%" :height="waterfall ? undefined : '100%'" fit="cover" reveal-cover>
          <template #error><van-icon :name="mediaKinds[kind].icon" size="28" /></template>
        </LoadImage>
        <van-icon v-else :name="mediaKinds[kind].icon" size="28" />
        <Transition name="media-press">
          <span v-if="editing" class="check"><van-icon :key="Number(selected)" class="media-reveal" :name="selected ? 'checked' : 'circle'" /></span>
        </Transition>
        <span v-if="coverBadge" class="badge" :title="coverBadge" :class="{ accent: row.remaining }">{{ coverBadge }}</span>
        <span v-if="row.percent" class="meter"><span :style="{ width: `${row.percent}%` }" /></span>
      </span>
      <span :class="poster ? 'poster-info' : 'info'">
        <span class="media-card-title block truncate" :data-kind="kind" :class="{ 'pr-6': list }">{{ row.title }}</span>
        <ShelfSourceLine :source="row.source" :details="[cached ? '已缓存' : '', row.subtitle]" :class="{ 'pointer-events-none': editing }" />
        <span v-if="row.progress" class="block truncate" :class="{ 'text-[--van-primary-color]': row.started }">{{ row.progress }}</span>
        <span v-if="row.latest && (list || kind !== 'video')" class="block truncate">最新 {{ row.latest }}</span>
      </span>
    </button>
    <Transition name="media-press">
      <button v-if="!editing" :class="list ? 'more' : 'poster-more'" :aria-label="`更多操作 ${row.title}`" @click="emit('more')">
        <van-icon name="ellipsis" />
      </button>
    </Transition>
  </article>
</template>

<style scoped>
.shelf-card {
  position: relative;
  height: 100%;
  overflow: hidden;
}
.body { display:flex; flex-direction:column; width:100%; height:100%; text-align:left; color:var(--van-text-color); }
.list .body { flex-direction: row; align-items:center; padding:12px 0; }
.cover {
  position: relative;
  flex: 1;
  display:grid;
  grid-template: minmax(0,1fr) / minmax(0,1fr);
  place-items:center;
  overflow:hidden;
  min-height:0;
  width:100%;
  border-radius:var(--media-cover-radius);
  background:var(--media-field);
  user-select:none;
  color:var(--van-text-color-2);
}
.cover :deep(img) { -webkit-user-drag:none; }
.list .cover { flex:none; width:var(--media-book-width); height:var(--media-book-height); border-radius:var(--media-cover-radius); }
.info { display:flex; flex-direction:column; justify-content:center; gap:5px; min-width:0; width:100%; padding:10px 0; font-size:var(--media-meta-size); line-height:16px; color:var(--van-text-color-2); }
.info .media-card-title { color:var(--van-text-color); }
.list .info { flex:1; gap:8px; padding:0 0 0 var(--media-space); }
.waterfall, .waterfall .body { height:auto; }
.waterfall .cover { flex:none; min-height:80px; }
.waterfall :deep(.van-image__img) { height:auto; }
.more { position:absolute; right:0; width:var(--media-control-height); height:var(--media-control-height); font-size:18px; color:var(--van-text-color-2); }
.list .more { top:10px; }
.shelf-card.is-selected .info, .shelf-card.is-selected .poster-info { padding-inline: 6px; }
.shelf-card.list.is-selected .info { padding-left: var(--media-space); }
.check { position:absolute; top:5px; left:5px; display:grid; background:var(--van-background-2); color:var(--van-text-color-2); font-size:22px; border-radius:50%; }
.is-selected .check { color:var(--van-primary-color); }
.badge { position:absolute; left:4px; bottom:6px; font-size:var(--media-meta-size); line-height:16px; color:white; padding:2px 4px; max-width:calc(100% - 8px); overflow:hidden; white-space:nowrap; text-overflow:ellipsis; border-radius:4px; background:#151920bb; }
.badge.accent { background:var(--media-solid); }
.meter { position:absolute; bottom:0; width:100%; height:3px; background:#0004; }
.meter span { display:block; height:100%; background:var(--van-primary-color); }
</style>
