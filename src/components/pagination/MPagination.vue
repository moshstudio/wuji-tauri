<script setup lang="ts">
import type { PickerConfirmEventParams } from 'vant';
import { LiquidGlassContainer } from '@tinymomentum/liquid-glass-vue';
import { computed, ref } from 'vue';

const props = withDefaults(
  defineProps<{
    pageNo?: number;
    pageCount?: number | string;
    toPage: (page: number) => void;
    useGlass?: boolean;
  }>(),
  {
    pageNo: 1,
    pageCount: 1,
    useGlass: false,
  },
);

const showPicker = ref(false);
const selectedValues = computed({
  get() {
    return [props.pageNo];
  },
  set(_) {},
});

const columns = computed(() => {
  const pageCount = Number(props.pageCount);
  const pages = [];
  for (let i = 1; i <= pageCount; i++) {
    pages.push({ text: i, value: i });
  }
  return pages;
});

function changePage(params: PickerConfirmEventParams) {
  if (params.selectedValues.length) {
    const newPage = Number(params.selectedValues[0]);
    if (newPage !== props.pageNo) {
      props.toPage(newPage);
    }
  }
  showPicker.value = false;
}
</script>

<template>
  <component
    :is="useGlass ? LiquidGlassContainer : 'div'"
    :width="120"
    :height="40"
    :border-radius="6"
    glass-tint-color="#000000"
    :glass-tint-opacity="20"
    :inner-shadow-blur="1"
    class="select-none text-[var(--van-text-color)]"
    :class="[
      useGlass
        ? 'use-glass'
        : 'bg-[var(--van-background)]/50 h-[40px] w-[120px]',
    ]"
  >
    <div class="flex h-full w-full items-center justify-around">
      <button
        type="button"
        class="pagination-btn z-[10] flex h-full w-full flex-1 items-center justify-center rounded-l-[6px] p-1"
        :disabled="pageNo <= 1" aria-label="上一页"
        @click="toPage(pageNo - 1)"
      >
        <van-icon
          name="arrow-left"
          size="14"
          :color="useGlass ? 'white' : 'var(--van-text-color)'"
        />
      </button>
      <button
        type="button"
        class="pagination-btn z-[10] flex h-full w-full flex-1 items-center justify-center whitespace-nowrap px-1 text-[13px] tabular-nums"
        :class="useGlass ? 'text-white' : 'text-[var(--van-text-color)]'"
        aria-label="选择页码"
        @click="showPicker = true"
      >
        {{ pageNo }}/{{ pageCount }}
      </button>
      <button
        type="button"
        class="pagination-btn z-[10] flex h-full w-full flex-1 items-center justify-center rounded-r-[6px] p-1"
        :disabled="pageNo >= Number(pageCount)" aria-label="下一页"
        @click="toPage(pageNo + 1)"
      >
        <van-icon
          name="arrow"
          size="14"
          :color="useGlass ? 'white' : 'var(--van-text-color)'"
        />
      </button>
      <van-popup
        v-model:show="showPicker"
        close-on-popstate
        destroy-on-close
        round
        position="bottom"
        teleport="body"
      >
        <van-picker
          v-model="selectedValues"
          title="选择页码"
          :columns="columns"
          class="text-[var(--van-text-color)]"
          @cancel="showPicker = false"
          @confirm="changePage"
        />
      </van-popup>
    </div>
  </component>
</template>

<style scoped lang="less">
.pagination-btn:disabled {
  opacity: .4;
  cursor: not-allowed;
}

:deep(.van-pagination__items) {
  gap: 6px;
}
</style>
