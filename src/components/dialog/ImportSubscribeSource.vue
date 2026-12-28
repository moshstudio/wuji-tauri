<script setup lang="ts">
import * as dialog from '@tauri-apps/plugin-dialog';
import { showFailToast, showSuccessToast } from 'vant';
import { ref, watch } from 'vue';
import { useDisplayStore, useStore } from '@/store';

const show = defineModel<boolean>('show');

const store = useStore();
const displayStore = useDisplayStore();
const value = ref('');

const error = ref('');
const busy = ref(false);

watch(show, (visible) => {
  if (visible) {
    value.value = '';
    error.value = '';
  }
});

async function beforeClose(action: string) {
  if (busy.value)
    return false;
  if (action !== 'confirm')
    return true;
  const url = value.value.trim();
  if (!url) {
    error.value = '请填写订阅链接';
    return false;
  }
  busy.value = true;
  try {
    if (await store.addSubscribeSource(url)) {
      showSuccessToast('已导入订阅源');
      return true;
    }
    error.value = '导入失败，请检查订阅链接后重试';
    return false;
  }
  catch {
    error.value = '导入失败，请稍后重试';
    return false;
  }
  finally {
    busy.value = false;
  }
}

async function selectLocalFile() {
  if (busy.value)
    return;
  busy.value = true;
  try {
    const file = await dialog.open({
      title: '选择本地文件',
      filters: displayStore.isAndroid ? [] : [{ name: '订阅源', extensions: ['js'] }],
      multiple: false,
      directory: false,
    });
    if (file && await store.addLocalSubscribeSource(file)) {
      show.value = false;
      showSuccessToast('已导入本地源');
    }
  }
  catch {
    showFailToast('无法导入文件，请重试');
  }
  finally {
    busy.value = false;
  }
}
</script>

<template>
  <van-dialog
    v-model:show="show" title="导入订阅源" show-cancel-button confirm-button-text="导入链接"
    class="media-form-dialog" teleport="body" :close-on-click-overlay="!busy" :close-on-popstate="!busy"
    :cancel-button-disabled="busy" :confirm-button-disabled="busy" :before-close="beforeClose"
  >
    <div class="px-5 pb-5 pt-4">
      <van-field
        v-model="value" class="entry-field" placeholder="粘贴订阅链接" aria-label="订阅链接" type="textarea"
        rows="2" :autosize="{ maxHeight: 112 }" :readonly="busy" :error-message="error" :border="false"
        @update:model-value="error = ''"
      />
      <van-cell class="!px-0" title="从本地文件导入" icon="folder-o" :is-link="!busy" @click="selectLocalFile" />
      <p class="flex items-center gap-1 text-xs leading-5 text-[--van-text-color-2]">
        <van-icon name="warning-o" color="var(--van-warning-color)" size="15" />
        仅导入可信来源的链接或文件。
      </p>
    </div>
  </van-dialog>
</template>
