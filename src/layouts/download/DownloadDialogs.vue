<script setup lang="ts">
import { inject } from 'vue';
import { DownloadManagerKey } from '@/composables/useDownloadManager';
import { useDisplayStore } from '@/store';

const manager = inject(DownloadManagerKey)!;
const {
  showSettings,
  showDeleteDialog,
  alsoDeleteFile,
  isClearingCompleted,
  deleteTargets,
  downloadStore,
  chooseDirectory,
  executeDelete,
} = manager;
const displayStore = useDisplayStore();
</script>

<template>
  <!-- 下载设置弹窗 -->
  <van-dialog
    v-model:show="showSettings"
    title="下载设置"
    show-cancel-button
    :show-confirm-button="false"
    cancel-button-text="完成"
    close-on-click-overlay
  >
    <div class="p-5 text-sm">
      <p class="mb-2 text-[--van-text-color-2]">
        当前保存路径
      </p>
      <p class="break-all rounded-lg bg-[--van-background] p-3">
        {{ downloadStore.downloadPath || '尚未配置下载路径' }}
      </p>
      <p v-if="displayStore.isAndroid" class="mt-3 text-xs text-[--van-text-color-2]">
        安卓端保存至系统下载目录，暂不支持修改。
      </p>
      <van-button v-else class="mt-4" block type="primary" plain @click="chooseDirectory">
        修改保存目录
      </van-button>
    </div>
  </van-dialog>

  <!-- 删除确认弹窗 -->
  <van-dialog
    v-model:show="showDeleteDialog"
    :title="isClearingCompleted ? '清理已完成' : '删除任务'"
    show-cancel-button
    :confirm-button-text="isClearingCompleted ? '确认清理' : '确认删除'"
    confirm-button-color="var(--van-danger-color)"
    close-on-click-overlay
    @confirm="executeDelete"
  >
    <div class="p-5 text-sm">
      <p class="mb-4">
        {{ isClearingCompleted ? `移除筛选范围内的 ${deleteTargets.length} 个已完成任务？` : '从列表中移除此下载任务？' }}
      </p>
      <van-checkbox v-model="alsoDeleteFile" icon-size="18px">
        同时删除已下载的文件
      </van-checkbox>
      <p v-if="alsoDeleteFile" class="mt-2 text-xs text-[--van-danger-color]">
        删除文件后无法恢复。
      </p>
    </div>
  </van-dialog>
</template>
