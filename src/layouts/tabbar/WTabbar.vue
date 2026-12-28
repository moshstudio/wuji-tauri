<script setup lang="ts">
import { useElementSize } from '@vueuse/core';
import { storeToRefs } from 'pinia';
import { provide, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import GlobalAnnouncementBar from '@/components/announcement/GlobalAnnouncementBar.vue';
import WLoginButton from '@/components/button/WLoginButton.vue';
import GlobalToastProgress from '@/components/GlobalToastProgress.vue';
import { router } from '@/router';
import { useDisplayStore, useServerStore } from '@/store';
import { sidebarWidthKey } from './context';
import { useTabPages } from './useTabPages';

const displayStore = useDisplayStore();
const serverStore = useServerStore();

const sidebar = ref<HTMLElement>();
const { width: sidebarWidth } = useElementSize(sidebar, undefined, { box: 'border-box' });
provide(sidebarWidthKey, sidebarWidth);

const { photoPath, songPath, bookPath, comicPath, videoPath, showTabBar } = storeToRefs(displayStore);
const pages = useTabPages();
const activeKey = ref('0');

const route = useRoute();
const showSettingPopover = ref(false);

const showSourcePopover = ref(false);
interface PopoverAction {
  text: string;
  color?: string;
  onClick: () => void;
}

const settingActions: PopoverAction[] = [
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
const sourceActions: PopoverAction[] = [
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
    text: '创建订阅源',
    onClick: () => {
      router.push({ name: 'SourceContentCreate' });
    },
  },
];
function onClickAction(action: PopoverAction) {
  action.onClick();
}

function updateActiveKey(newPath?: string) {
  newPath ||= route.fullPath;
  displayStore.routerCurrPath = newPath;
  const pathName = route.name;
  if (typeof pathName !== 'string')
    return;
  if (
    pathName !== 'BookRead'
    && pathName !== 'ComicRead'
    && !displayStore.fullScreenMode
  ) {
    displayStore.showTabBar = true;
  }
  if (pathName.startsWith('Home')) {
    activeKey.value = String(
      pages.value.findIndex(page => page.name === 'Home'),
    );
  }
  else if (pathName.startsWith('Photo')) {
    photoPath.value = newPath;
    activeKey.value = String(
      pages.value.findIndex(page => page.name === 'Photo'),
    );
  }
  else if (pathName.startsWith('Song')) {
    songPath.value = newPath;
    activeKey.value = String(
      pages.value.findIndex(page => page.name === 'Song'),
    );
  }
  else if (pathName.startsWith('Book')) {
    bookPath.value = newPath;
    activeKey.value = String(
      pages.value.findIndex(page => page.name === 'Book'),
    );
  }
  else if (pathName.startsWith('Comic')) {
    comicPath.value = newPath;
    activeKey.value = String(
      pages.value.findIndex(page => page.name === 'Comic'),
    );
  }
  else if (pathName.startsWith('Video')) {
    videoPath.value = newPath;
    activeKey.value = String(
      pages.value.findIndex(page => page.name === 'Video'),
    );
  }
}

watch(
  [() => route.fullPath, pages],
  ([newPath, _newPages]) => {
    updateActiveKey(newPath);
  },
  { immediate: true },
);
</script>

<template>
  <div class="flex h-screen w-screen bg-[var(--van-background-2)]">
    <transition
      enter-active-class="transition-all duration-100 ease-out"
      enter-from-class="opacity-0 transform -translate-x-full"
      enter-to-class="opacity-100 transform translate-x-0"
      leave-active-class="transition-all duration-100 ease-in absolute"
      leave-from-class="opacity-100 transform translate-x-0"
      leave-to-class="opacity-0 transform -translate-x-full"
    >
      <div
        v-show="showTabBar"
        ref="sidebar"
        class="sidebar z-[1002] flex w-[64px] shrink-0 flex-col bg-[--van-background]"
      >
        <button
          class="flex h-12 shrink-0 items-center justify-center text-[--van-text-color-2]"
          title="全局搜索 (Ctrl + K)" aria-label="全局搜索" @click="router.push({ name: 'GlobalSearch' })"
        >
          <van-icon name="search" size="20" />
        </button>
        <van-sidebar v-model="activeKey" class="grow">
          <van-sidebar-item
            v-for="(page, index) in pages"
            :key="page.name"
            :title="`${page.theme.label} (Alt + ${index + 1})`"
            :aria-label="page.theme.label"
            :to="page.to"
            :style="{ '--accent': page.theme.textColor }"
          >
            <template #title>
              <van-icon
                :name="activeKey === `${index}` ? page.selectedIcon : page.icon"
                :color="activeKey === `${index}` ? page.theme.textColor : 'inherit'"
                size="20"
              />
              <span class="tab-label">{{ page.theme.label }}</span>
            </template>
          </van-sidebar-item>
        </van-sidebar>
        <div class="flex flex-col items-center justify-center gap-2 pb-2">
          <WLoginButton :user-info="serverStore.userInfo" />
          <van-popover
            v-model:show="showSettingPopover"
            placement="right-end"
            :actions="settingActions"
            @select="onClickAction"
          >
            <template #reference>
              <button class="media-tool" aria-label="设置" :aria-expanded="showSettingPopover">
                <van-icon name="setting-o" size="20" />
              </button>
            </template>
          </van-popover>
          <van-popover
            v-model:show="showSourcePopover"
            placement="right-end"
            :actions="sourceActions"
            @select="onClickAction"
          >
            <template #reference>
              <button class="media-tool" aria-label="订阅源" :aria-expanded="showSourcePopover">
                <van-icon name="apps-o" size="20" />
              </button>
            </template>
          </van-popover>
        </div>
      </div>
    </transition>

    <div class="content flex h-full w-full grow flex-col overflow-hidden">
      <GlobalAnnouncementBar />
      <div class="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        <slot />
      </div>
    </div>

    <div class="absolute top-0 z-[999999999] w-screen">
      <GlobalToastProgress
        :active="displayStore.toastActive"
        @click="() => displayStore.closeToast()"
      />
    </div>
  </div>
</template>

<style scoped lang="less">
:deep(.van-pagination) {
  font-size: 12px;
}

.sidebar {
  --van-sidebar-background: transparent;
  --van-sidebar-active-color: transparent;
  --van-sidebar-text-color: var(--van-text-color-2);
  border-right: 1px solid var(--van-border-color);
}
:deep(.van-sidebar) { width: 100%; min-height: 0; }
:deep(.van-sidebar-item) {
  display: flex;
  justify-content: center;
  padding: 11px 0;
}
:deep(.van-sidebar-item__text) {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  font-size: var(--media-label-size);
  line-height: 16px;
}
@media (max-height: 590px) {
  .tab-label { display: none; }
}
@media (hover: hover) and (pointer: fine) {
  :deep(.van-sidebar-item:not(.van-sidebar-item--select, .van-sidebar-item--disabled):hover) {
    background-color: color-mix(in srgb, var(--accent) 8%, var(--van-background-2));
  }
}

:deep(.van-sidebar-item--select) {
  background-color: transparent;
  color: var(--accent);
}

:deep(.van-sidebar-item--select::before) {
  width: 3px;
  border-radius: 999px;
  background: var(--accent);
}

.van-toast .van-toast__icon {
  font-size: var(--van-toast-icon-size);
}
</style>
