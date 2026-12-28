<script setup lang="ts">
import MLoginButton from '@/components/button/MLoginButton.vue';
import { router } from '@/router';
import { useDisplayStore, useServerStore } from '@/store';

const displayStore = useDisplayStore();
const serverStore = useServerStore();

interface SidebarOption {
  text: string;
  color?: string;
  feature?: string;
  onClick: () => void;
}

const options: SidebarOption[] = [
  {
    text: '管理订阅源',
    color: 'var(--van-primary-color)',
    onClick: () => {
      router.push({ name: 'SourceManage' });
    },
  },
  {
    text: '订阅源市场',
    color: 'var(--van-success-color)',
    onClick: () => {
      router.push({ name: 'SourceMarket' });
    },
  },
  {
    text: '下载管理',
    onClick: () => {
      router.push({ name: 'DownloadManager' });
    },
  },
  {
    text: '设置',
    onClick: () => {
      router.push({ name: 'Setting' });
    },
  },
  {
    text: '关于',
    onClick: () => {
      router.push({ name: 'About' });
    },
  },
];
</script>

<template>
  <div>
    <button
      class="media-tool text-[--van-text-color]"
      aria-label="打开侧边栏" :aria-expanded="displayStore.showLeftPopup"
      @click="displayStore.showLeftPopup = !displayStore.showLeftPopup"
    >
      <van-icon name="wap-nav" size="20" />
    </button>
    <van-popup
      v-model:show="displayStore.showLeftPopup"
      close-on-popstate
      z-index="1004"
      position="left"
      teleport="body"
      destroy-on-close
      :style="{ width: 'min(224px, 80vw)', height: '100%' }"
    >
      <div class="p-4">
        <!-- Logo 和软件名 -->
        <div class="my-5 flex flex-col items-center justify-center">
          <!-- <van-image width="50" height="50" radius="4" :src="logo" /> -->
          <div class="text-lg font-bold text-[--van-text-color]">
            无极
          </div>
        </div>
        <MLoginButton :user-info="serverStore.userInfo" />

        <van-cell-group class="mt-4">
          <van-cell
            v-for="(option, index) in options"
            :key="index"
            clickable
            is-link
            class="mb-2"
            @click="option.onClick"
          >
            <template #title>
              <div class="flex items-center gap-1">
                <span :style="{ color: option.color }">{{ option.text }}</span>
              </div>
            </template>
          </van-cell>
        </van-cell-group>
      </div>
    </van-popup>
  </div>
</template>

<style scoped lang="less"></style>
