<script setup lang="ts">
import type { SearchInstance } from 'vant';
import { nextTick, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

const props = defineProps<{
  search: (value: string) => void;
  mobile?: boolean;
  placeholder?: string;
}>();
const value = defineModel<string>('value', { required: true });
const searchHistories = defineModel<string[]>('searchHistories', {
  required: true,
});
const showHistory = ref(false);
const searchInput = ref<SearchInstance>();
const router = useRouter();

const draft = ref(value.value);
watch(value, (next) => {
  draft.value = next;
});

async function submit(text: string) {
  const keyword = text.trim();
  draft.value = keyword;
  value.value = keyword;
  showHistory.value = false;
  if (keyword) {
    if (props.mobile)
      searchInput.value?.blur();
    searchHistories.value = [keyword, ...searchHistories.value.filter(item => item !== keyword)].slice(0, 100);
  }
  await nextTick();
  props.search(keyword);
}

function openMobileHistory() {
  if (!props.mobile)
    return;
  searchInput.value?.focus();
  showHistory.value = searchHistories.value.length > 0;
}

function openGlobalSearch() {
  showHistory.value = false;
  searchInput.value?.blur();
  router.push({ name: 'GlobalSearch', state: { searchText: draft.value.trim() } });
}

function onFocusOut(event: FocusEvent) {
  if (props.mobile && !(event.relatedTarget instanceof Element && event.relatedTarget.closest('.mobile-history')))
    showHistory.value = false;
}

function deleteHistory(item: string) {
  searchHistories.value = searchHistories.value.filter(entry => entry !== item);
  if (!searchHistories.value.length) {
    showHistory.value = false;
    searchInput.value?.focus();
  }
}

// 清空历史记录
function clearHistory() {
  searchHistories.value = [];
  showHistory.value = false;
}
</script>

<template>
  <div
    class="search-field relative mx-auto flex w-full min-w-0 max-w-md items-center"
    @focusout="onFocusOut" @keydown.esc="showHistory = false"
  >
    <van-search
      ref="searchInput"
      v-model="draft"
      :placeholder="placeholder || '请输入搜索关键词'"
      :aria-label="placeholder || '搜索'"
      :left-icon="mobile ? 'search' : ''"
      enterkeyhint="search"
      :autofocus="false"
      autocomplete="off"
      class="min-w-0 flex-1"
      :class="{ 'mobile-search': mobile }"
      @focus="openMobileHistory"
      @click="openMobileHistory"
      @input="showHistory = false"
      @search="submit(draft)"
      @clear="submit('')"
    >
      <template v-if="!mobile" #right-icon>
        <div class="search-actions flex items-center">
          <button v-if="searchHistories.length" type="button" class="van-haptics-feedback" aria-label="搜索历史" @click="showHistory = true">
            <van-icon name="clock-o" />
          </button>
          <button type="button" class="van-haptics-feedback" aria-label="搜索" @click="submit(draft)">
            <van-icon name="search" />
          </button>
        </div>
      </template>
    </van-search>
    <template v-if="mobile">
      <Transition name="media-float">
        <div
          v-if="showHistory && searchHistories.length"
          class="mobile-history absolute inset-x-0 top-full mt-2 overflow-hidden text-sm"
          role="group" aria-label="搜索历史" @mousedown.prevent
        >
          <div class="max-h-44 overflow-y-auto overscroll-contain">
            <div v-for="item in searchHistories" :key="item" class="flex items-center">
              <button type="button" class="van-haptics-feedback flex h-11 min-w-0 flex-1 items-center gap-2 pl-3" @click="submit(item)">
                <van-icon name="clock-o" color="var(--van-text-color-3)" />
                <span class="truncate">{{ item }}</span>
              </button>
              <button type="button" class="media-tool remove" :aria-label="`删除搜索记录 ${item}`" @click="deleteHistory(item)">
                <van-icon name="cross" size="15" />
              </button>
            </div>
          </div>
          <button type="button" class="van-haptics-feedback h-11 w-full border-t border-[--van-border-color] text-[--van-text-color-2]" @click="clearHistory">
            清空历史记录
          </button>
        </div>
      </Transition>
      <button
        type="button" class="global-search media-tool ml-1 text-[13px] text-[--van-text-color-3]"
        aria-label="全局搜索" @mousedown.prevent @click="openGlobalSearch"
      >
        全局
      </button>
    </template>
    <van-dialog
      v-else
      v-model:show="showHistory"
      teleport="body"
      destroy-on-close
      :show-confirm-button="false"
      :show-cancel-button="false"
      close-on-click-overlay
    >
      <div class="list max-h-48 overflow-y-auto">
        <van-cell-group>
          <div
            v-for="(item, index) in searchHistories"
            :key="index"
            clickable
            class="active-bg-scale flex cursor-pointer items-center justify-between border-b px-4 py-2"
            @click="submit(item)"
          >
            <div
              class="flex-grow overflow-hidden text-sm text-[var(--van-text-color)]"
            >
              {{ item }}
            </div>
            <button type="button" class="media-tool" :aria-label="`删除搜索记录 ${item}`" @click.stop.prevent="deleteHistory(item)">
              <van-icon name="cross" size="15" />
            </button>
          </div>
        </van-cell-group>
      </div>
      <div
        class="van-haptics-feedback sticky bottom-0 border-t border-[var(--van-border-color)] px-4 py-2 text-center text-sm text-[var(--van-text-color-2)]"
        @click="clearHistory"
      >
        清空历史记录
      </div>
    </van-dialog>
  </div>
</template>

<style scoped lang="less">
.search-field:not(:focus-within) .global-search {
  display: none;
}

.mobile-search {
  --van-search-left-icon-color: var(--van-text-color-3);
}

.mobile-search :deep(.van-field__clear) {
  margin-right: 0;
  padding: 12px;
}

.mobile-history {
  border: 1px solid var(--van-border-color);
  border-radius: var(--media-radius);
  background: var(--van-background-2);
  box-shadow: 0 4px 16px rgb(0 0 0 / 12%);
}

:deep(.van-cell) {
  flex: 1;
  align-items: center;
  padding: 0 2px 0 0;
  height: var(--van-search-input-height, 34px);
  background-color: transparent;
}

:deep(.van-field__right-icon) {
  margin: 0;
  padding: 0;
}
.search-actions button {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--media-cover-radius);
}
</style>
