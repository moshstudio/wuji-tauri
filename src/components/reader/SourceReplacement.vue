<script setup lang="ts">
import type { BookChapter } from '@wuji-tauri/source-extension';
import type { ReaderItem, ReaderKind } from '@/utils/readerSources';
import { showToast } from 'vant';
import { computed, toRaw } from 'vue';
import { useRoute } from 'vue-router';
import { confirmSourceSwitch, isCollected, pendingSourceSwitch, readTemporarily } from '@/hooks/useShelfSourceSwitch';
import { useDisplayStore } from '@/store';

const props = defineProps<{
  kind: ReaderKind;
  item?: ReaderItem;
  chapter?: BookChapter;
  source?: string;
  ready: boolean;
}>();
const route = useRoute();
const display = useDisplayStore();
const trial = computed(() => {
  if (!props.ready || !props.chapter || route.params.chapterId !== props.chapter.id)
    return undefined;
  const pending = pendingSourceSwitch(props.kind, props.item);
  if (pending && !pending.temporary && toRaw(props.item) === toRaw(pending.item) && isCollected(props.kind, pending.original))
    return pending;
  return undefined;
});
const merge = computed(() => trial.value && isCollected(props.kind, trial.value.item));

function confirm() {
  if (!trial.value || !props.chapter)
    return;
  const success = merge.value ? '已合并书架收藏' : '已替换书架来源';
  showToast(confirmSourceSwitch(trial.value, props.chapter) ? success : '收藏已变化，请重新换源');
}
</script>

<template>
  <Transition name="media-float">
    <aside v-if="trial" class="replacement" :class="{ lifted: display.showTabBar }" aria-label="更新书架来源" aria-live="polite" @click.stop>
      <strong class="block font-semibold">将《{{ trial.original.title }}》的来源改为「{{ source || trial.item.sourceId }}」？</strong>
      <p v-if="trial.uncertain" class="warning">
        未精确匹配原进度，请核对当前章节。
      </p>
      <p class="mt-1 text-[13px] text-[--van-text-color-2]">
        {{ merge ? '该来源已收藏，合并后保留各分组' : '保留原分组和离线缓存' }}，进度以「{{ chapter?.title }}」为准。
      </p>
      <div class="mt-2 flex justify-end gap-3">
        <button class="media-action" @click="readTemporarily">
          仅本次阅读
        </button>
        <van-button size="small" type="primary" @click="confirm">
          {{ merge ? '合并收藏' : '替换书源' }}
        </van-button>
      </div>
    </aside>
  </Transition>
</template>

<style scoped>
.replacement {
  --float-offset: 12px;
  position: fixed;
  z-index: 4;
  inset-inline: 12px;
  bottom: calc(18px + env(safe-area-inset-bottom));
  max-width: 440px;
  max-height: 50dvh;
  overflow: auto;
  margin-inline: auto;
  padding: 14px 16px;
  background: var(--van-background-2);
  color: var(--van-text-color);
  font-size: 14px;
  line-height: 1.5;
  text-align: left;
  border: 1px solid var(--van-border-color);
  border-radius: var(--media-radius);
  box-shadow: 0 4px 24px #0002;
  overflow-wrap: anywhere;
}
.warning { margin-top: 4px; color: var(--van-danger-color); }
.lifted { bottom: min(42dvh, 194px); }
@media (prefers-reduced-motion: no-preference) {
  .replacement:not(.media-float-enter-active, .media-float-leave-active) { transition: bottom 200ms var(--motion-ease); }
}
</style>
