<script setup lang="ts">
import { ref, watch } from 'vue';
import { useSongShelfStore } from '@/store';
import { extractNeteasePlaylistId, playlistDetail } from '@/utils/neteaseMusic';

const show = defineModel<boolean>('show');

const shelfStore = useSongShelfStore();
const link = ref('');
const error = ref('');
const busy = ref(false);

watch(show, (visible) => {
  if (visible) {
    link.value = '';
    error.value = '';
  }
});

async function beforeClose(action: string): Promise<boolean> {
  if (busy.value)
    return false;
  if (action !== 'confirm')
    return true;

  const id = extractNeteasePlaylistId(link.value.trim());
  if (!id) {
    error.value = '请输入有效的网易云歌单链接或 ID';
    return false;
  }

  busy.value = true;
  error.value = '';
  try {
    const playlist = await playlistDetail(id);
    if (!playlist) {
      error.value = '歌单不存在或无法获取';
      return false;
    }

    const shelf = shelfStore.importNeteasePlaylist(playlist);
    if (!shelf) {
      error.value = '导入失败，同名歌单已存在';
      return false;
    }

    return true;
  }
  catch {
    error.value = '导入失败，请检查网络后重试';
    return false;
  }
  finally {
    busy.value = false;
  }
}
</script>

<template>
  <van-dialog
    v-model:show="show" title="导入歌单" show-cancel-button confirm-button-text="导入"
    class="media-form-dialog" teleport="body" :close-on-click-overlay="!busy" :close-on-popstate="!busy"
    :cancel-button-disabled="busy" :confirm-button-disabled="busy" :before-close="beforeClose"
  >
    <div class="px-5 pb-5 pt-4">
      <van-field
        v-model="link" class="entry-field" type="textarea" rows="3" :autosize="{ maxHeight: 112 }"
        :readonly="busy" :border="false" :error-message="error" aria-label="网易云歌单"
        placeholder="粘贴网易云音乐的歌单分享链接或歌单 ID" @update:model-value="error = ''"
      />
      <p class="mt-3 text-xs leading-5 text-[--van-text-color-2]">
        导入后将通过已配置的音乐源播放。
      </p>
    </div>
  </van-dialog>
</template>
