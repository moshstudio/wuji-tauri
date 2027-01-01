import type { PluginListener } from '@tauri-apps/api/core';

import type { TrayIcon } from '@tauri-apps/api/tray';
import type Player from 'xgplayer';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { type as osType } from '@tauri-apps/plugin-os';
import { useDark, useStorage, useStorageAsync, useToggle } from '@vueuse/core';

import { defineStore, storeToRefs } from 'pinia';
import { set_status_bar } from 'tauri-plugin-commands-api';
import * as commands from 'tauri-plugin-commands-api';
import tinycolor from 'tinycolor2';
import { onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { isColorDark } from '@/utils';
import buildTray from '@/utils/tray';
import { shutdownWebviews } from '@/utils/webview';
import { useSettingStore } from './settingStore';
import { tauriAddPluginListener } from './utils';

export const useDisplayStore = defineStore('display', () => {
  const showTabBar = ref(true);
  const fullScreenMode = ref(false);

  // 检测是否为手机尺寸
  const mobileMediaQuery = window.matchMedia('(max-width: 420px)');
  // 检测是否为横屏
  const landscapeMediaQuery = window.matchMedia('(orientation: landscape)');

  const isAppView = ref(osType() === 'android' || mobileMediaQuery.matches);
  const isWindows = ref(osType() === 'windows');
  const isAndroid = ref(osType() === 'android');
  const isLandscape = ref(landscapeMediaQuery.matches);

  const checkMobile = (event: MediaQueryListEvent) => {
    // 全屏状态下就不刷新`isMobile`了
    if (fullScreenMode.value)
      return;
    isAppView.value = osType() === 'android' || event.matches;
  };
  const checklanscape = (event: MediaQueryListEvent) => {
    isLandscape.value = event.matches;
  };

  watch(
    fullScreenMode,
    async (val) => {
      if (val) {
        if (showTabBar.value) {
          showTabBar.value = false;
        }
        if (isAndroid.value) {
          // 横屏
          await commands.set_screen_orientation('landscape');
        }
        else if (isWindows.value) {
          await getCurrentWindow().setFullscreen(true);
        }
      }
      else {
        if (!showTabBar.value) {
          showTabBar.value = true;
        }
        if (isAndroid.value) {
          await commands.set_screen_orientation('portrait');
        }
        else if (isWindows.value) {
          await getCurrentWindow().setFullscreen(false);
        }
      }
    },
    { immediate: true },
  );

  onMounted(() => {
    // 监听变化
    mobileMediaQuery.addEventListener('change', checkMobile);
    landscapeMediaQuery.addEventListener('change', checklanscape);
  });
  onUnmounted(() => {
    mobileMediaQuery.removeEventListener('change', checkMobile);
    landscapeMediaQuery.removeEventListener('change', checklanscape);
  });

  const isDark = useDark();
  const toggleDark = useToggle(isDark);

  const showVideoPlaylist = ref(true);
  const showSongPlayingList = ref(false);
  const showLeftPopup = ref(false);

  // 书籍阅读界面弹窗状态
  const showChapters = ref(false);
  const showSettingDialog = ref(false);
  const showViewSettingDialog = ref(false);

  // 仅移动端有效
  const bookKeepScreenOn = useStorageAsync('bookKeepScreenOn', false);
  const comicKeepScreenOn = useStorageAsync('comicKeepScreenOn', false);

  // TrayIcon 的私有资源句柄必须通过原始实例访问。
  const tray = shallowRef<TrayIcon>();
  if (isWindows.value) {
    onMounted(async () => {
      let exiting: Promise<void> | undefined;
      async function closeTray() {
        const icon = tray.value;
        tray.value = undefined;
        await icon?.close().catch(error => console.warn('关闭托盘失败', error));
      }
      function prepareExit() {
        exiting ??= shutdownWebviews().then(closeTray);
        return exiting;
      }
      tray.value = await buildTray(prepareExit);

      // 监听窗口关闭请求
      const unlisten = await getCurrentWindow().onCloseRequested(
        async (event) => {
          const settingStore = useSettingStore();
          try {
            const { useCloudSyncScheduler } = await import(
              './cloudSyncScheduler'
            );
            await useCloudSyncScheduler().flushNow();
          }
          catch (error) {
            console.warn('close flush cloud sync failed', error);
          }

          if (settingStore.closeAction === 'minimize') {
            // 阻止默认关闭行为
            event.preventDefault();
            // 隐藏窗口到托盘
            await getCurrentWindow().hide();
            return;
          }
          await prepareExit();
        },
      );

      window.addEventListener('beforeunload', () => {
        unlisten();
        void closeTray();
      });
    });
  }

  const toastActive = ref(false);
  const toastId = ref('');

  const photoCollapse = useStorageAsync('photoCollapse', []);
  const songCollapse = useStorageAsync('songCollapse', []);
  const bookCollapse = useStorageAsync('bookCollapse', []);
  const comicCollapse = useStorageAsync('comicCollapse', []);
  const videoCollapse = useStorageAsync('videoCollapse', []);

  const routerCurrPath = useStorage('routerCurrPath', '/');
  const photoPath = useStorageAsync('photoPath', '/photo');
  const songPath = useStorageAsync('songPath', '/song');
  const bookPath = useStorageAsync('bookPath', '/book');
  const comicPath = useStorageAsync('comicPath', '/comic');
  const videoPath = ref('/video');

  const searchHistories = useStorageAsync<string[]>('searchHistories', []);
  onMounted(() => {
    if (searchHistories.value.length > 100) {
      searchHistories.value = searchHistories.value.slice(0, 100);
    }
  });

  const showToast = () => {
    toastActive.value = true;
    toastId.value = String(Date.now());
    return toastId.value;
  };
  const closeToast = (id?: string) => {
    if (!id || !toastId.value) {
      toastActive.value = false;
      toastId.value = '';
      return;
    }
    if (id && Number(id) >= Number(toastId.value)) {
      if (toastActive.value) {
        toastActive.value = false;
      }

      toastId.value = '';
    }
  };

  const tabBarPages = useStorageAsync('tabBarPages', [
    {
      name: 'Home',
      chineseName: '首页',
      enable: true,
    },
    {
      name: 'Photo',
      chineseName: '图片',
      enable: true,
    },
    {
      name: 'Song',
      chineseName: '歌曲',
      enable: true,
    },
    {
      name: 'Book',
      chineseName: '书籍',
      enable: true,
    },
    {
      name: 'Comic',
      chineseName: '漫画',
      enable: true,
    },
    {
      name: 'Video',
      chineseName: '影视',
      enable: true,
    },
  ]);

  /** 监听安卓的屏幕方向 */
  const androidOrientation = ref<'landscape' | 'portrait' | 'auto'>();
  const androidPlugins: PluginListener[] = [];
  if (isAndroid.value) {
    onMounted(async () => {
      const orientation = await commands.get_screen_orientation();
      androidOrientation.value = orientation;
      tauriAddPluginListener(
        'commands',
        'orientationChanged',
        async (payload: any) => {
          androidOrientation.value = payload.orientation;
        },
      ).then((listener) => {
        androidPlugins.push(listener);
      });
    });
    onUnmounted(() => {
      for (const plugin of androidPlugins) {
        plugin.unregister();
      }
    });
  }

  const exitApp = async () => {
    await commands.return_to_home();
  };

  // 从 settingStore 重新导出设置项，保持向后兼容
  const settingStore = useSettingStore();
  const {
    songAutoSwitchSource,
    showViewHistory,
    autoUpdateSubscribeSource,
    paginationPosition,
    enableAutostart,
  } = storeToRefs(settingStore);

  const videoPlayer = ref<Player>();
  const videoVolume = useStorageAsync('videoVolume', 1);
  const videoPlaybackRate = useStorageAsync('videoPlaybackRate', 1);

  // 与 palette.css 的导航栏底色保持一致，阅读器和视频仍可单独指定颜色。
  const defaultStatusBarColor = () => isDark.value ? '#1c222d' : '#ffffff';
  const statusBarColor = ref<string>(defaultStatusBarColor());
  const statusBarStyle = ref<'light' | 'dark'>(isDark.value ? 'light' : 'dark');
  const statusBarOwner = ref<symbol | null>(null);

  /**
   * 设置状态栏颜色和样式
   */
  const setStatusBar = (
    color?: string,
    style?: 'light' | 'dark',
    owner: symbol | null = null,
  ) => {
    // 如果是重置操作（无颜色），校验所有者。只有设置颜色的人能重置它。
    if (!color && owner && statusBarOwner.value !== owner) {
      return;
    }

    if (!color) {
      statusBarColor.value = defaultStatusBarColor();
      statusBarStyle.value = isDark.value ? 'light' : 'dark';
      statusBarOwner.value = null;
    }
    else {
      // 规范化颜色格式，确保 #000 变成 #000000，并处理 CSS 变量
      const tc = tinycolor(color);
      if (tc.isValid()) {
        statusBarColor.value = tc.toHexString();
      }
      else {
        statusBarColor.value = color; // 无法解析的（如变量）保持原样
      }
      statusBarStyle.value = style || (isColorDark(color) ? 'light' : 'dark');
      statusBarOwner.value = owner;
    }
  };

  // 内部监听器：增加 statusBarOwner 监听，确保即使颜色值相同也能触发指令同步
  watch(
    [statusBarColor, statusBarStyle, statusBarOwner],
    ([color, style]) => {
      if (isAndroid.value && color) {
        set_status_bar(color, style || 'light');
      }
    },
    { immediate: true },
  );

  // 监听深色模式变化，自动更新默认状态栏
  watch(isDark, () => {
    // 只有在没有手动覆盖（无主状态）时，才允许自动根据深色模式切换
    if (!statusBarOwner.value) {
      setStatusBar();
    }
  });

  return {
    fullScreenMode,
    isAppView,
    isAndroid,
    isWindows,
    androidOrientation,

    isDark,
    toggleDark,
    showTabBar,

    showVideoPlaylist,
    showSongPlayingList,
    showLeftPopup,

    showChapters,
    showSettingDialog,
    showViewSettingDialog,

    bookKeepScreenOn,
    comicKeepScreenOn,

    tray,
    toastActive,
    showToast,
    closeToast,

    photoCollapse,
    songCollapse,
    bookCollapse,
    comicCollapse,
    videoCollapse,

    routerCurrPath,
    photoPath,
    songPath,
    bookPath,
    comicPath,
    videoPath,

    searchHistories,
    tabBarPages,

    exitApp,

    songAutoSwitchSource,
    showViewHistory,
    autoUpdateSubscribeSource,

    paginationPosition,

    enableAutostart,

    videoPlayer,
    videoVolume,
    videoPlaybackRate,

    statusBarColor,
    statusBarStyle,
    setStatusBar,
  };
});
