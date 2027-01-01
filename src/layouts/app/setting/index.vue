<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import ManagementPage from '@/components/ManagementPage.vue';
import VideoGestureSettings from '@/components/media/VideoGestureSettings.vue';
import MotionCollapse from '@/components/MotionCollapse.vue';
import { useDisplayStore, useSettingStore } from '@/store';

defineProps<{
  clearCache: () => void;
  clearData: () => void;
}>();
const isDark = defineModel<boolean>('isDark', { required: true });
const showHistory = defineModel<boolean>('showHistory', { required: true });
const songAutoSwitchSource = defineModel<boolean>('songAutoSwitchSource', {
  required: true,
});
const autoUpdateSubscribeSource = defineModel<boolean>(
  'autoUpdateSubscribeSource',
  {
    required: true,
  },
);
const paginationPosition = defineModel<'top' | 'bottom' | 'both'>(
  'paginationPosition',
  {
    required: true,
  },
);
const enableAutostart = defineModel<boolean>('enableAutostart', {
  required: false,
  default: false,
});
const closeAction = defineModel<'close' | 'minimize'>('closeAction', {
  required: false,
  default: 'close',
});

const router = useRouter();
const displayStore = useDisplayStore();
const settings = useSettingStore();
type Menu = 'startup' | 'pagination' | 'close';
const menu = ref<Menu>('startup');
const menuVisible = ref(false);
const gestureSettings = ref(false);
function openMenu(name: Menu) {
  menu.value = name;
  menuVisible.value = true;
}
const titles = { startup: '启动页面', pagination: '换页按钮位置', close: '关闭窗口时' };
const startOptions = computed(() => [
  { name: '上次打开的页面', value: 'last' },
  ...displayStore.tabBarPages.filter(p => p.enable)
    .map(p => ({ name: p.chineseName, value: p.name })),
]);
const pagination = [
  { name: '列表上方', value: 'top' },
  { name: '列表下方', value: 'bottom' },
  { name: '列表上下方', value: 'both' },
] as const;
const closeOptions = [
  { name: '关闭应用', value: 'close' },
  { name: '最小化到托盘', value: 'minimize' },
] as const;
const choices = computed(() => {
  switch (menu.value) {
    case 'startup':
      return startOptions.value.map(item => ({
        ...item,
        active: item.value === settings.startupPage,
        choose: () => settings.startupPage = item.value,
      }));
    case 'pagination':
      return pagination.map(item => ({
        ...item,
        active: item.value === paginationPosition.value,
        choose: () => paginationPosition.value = item.value,
      }));
    default:
      return closeOptions.map(item => ({
        ...item,
        active: item.value === closeAction.value,
        choose: () => closeAction.value = item.value,
      }));
  }
});
</script>

<template>
  <ManagementPage v-remember-scroll="'.overflow-y-auto'" title="设置">
    <div class="settings media-options">
      <div>
        <van-cell-group title="外观与布局">
          <van-cell center title="深色模式" clickable @click="isDark = !isDark">
            <template #right-icon>
              <van-switch v-model="isDark" aria-label="深色模式" @click.stop />
            </template>
          </van-cell>
          <van-cell
            title="启动页面" is-link :value="startOptions.find(o => o.value === settings.startupPage)?.name || '上次打开的页面'"
            @click="openMenu('startup')"
          />
          <van-cell
            title="换页按钮位置" is-link :value="pagination.find(o => o.value === paginationPosition)?.name"
            @click="openMenu('pagination')"
          />
        </van-cell-group>
        <van-cell-group title="浏览历史">
          <van-cell center title="记录阅读、观看和播放历史" label="关闭后暂停记录新历史和音乐接续，仍保存收藏进度" clickable @click="settings.recordHistory = !settings.recordHistory">
            <template #right-icon>
              <van-switch v-model="settings.recordHistory" aria-label="记录阅读、观看和播放历史" @click.stop />
            </template>
          </van-cell>
          <van-cell center title="显示浏览历史、接着看和接着听" clickable @click="showHistory = !showHistory">
            <template #right-icon>
              <van-switch v-model="showHistory" aria-label="显示历史和继续上次" @click.stop />
            </template>
          </van-cell>
          <MotionCollapse :show="showHistory">
            <van-cell title="管理浏览历史" is-link @click="router.push({ name: 'ActivityHistory' })" />
          </MotionCollapse>
        </van-cell-group>
      </div>
      <div>
        <van-cell-group title="播放与订阅">
          <van-cell title="视频播放手势" is-link @click="gestureSettings = true" />
          <van-cell center title="系统控制条显示歌词" label="用当前歌词替换歌手信息，无歌词时显示歌手" clickable @click="settings.songSessionLyrics = !settings.songSessionLyrics">
            <template #right-icon>
              <van-switch v-model="settings.songSessionLyrics" aria-label="系统控制条显示歌词" @click.stop />
            </template>
          </van-cell>
          <van-cell center title="音乐自动切换源" clickable @click="songAutoSwitchSource = !songAutoSwitchSource">
            <template #right-icon>
              <van-switch v-model="songAutoSwitchSource" aria-label="音乐自动切换源" @click.stop />
            </template>
          </van-cell>
          <van-cell center title="自动跳过疑似试听音源" label="仍可在播放页手动选择试听" clickable @click="settings.songSkipTrials = !settings.songSkipTrials">
            <template #right-icon>
              <van-switch v-model="settings.songSkipTrials" aria-label="自动跳过疑似试听音源" @click.stop />
            </template>
          </van-cell>
          <van-cell center title="记住手动选择的音源" label="下次播放同一首歌时优先使用" clickable @click="settings.songRememberSource = !settings.songRememberSource">
            <template #right-icon>
              <van-switch v-model="settings.songRememberSource" aria-label="记住手动选择的音源" @click.stop />
            </template>
          </van-cell>
          <van-cell center title="自动更新订阅源" clickable @click="autoUpdateSubscribeSource = !autoUpdateSubscribeSource">
            <template #right-icon>
              <van-switch v-model="autoUpdateSubscribeSource" aria-label="自动更新订阅源" @click.stop />
            </template>
          </van-cell>
          <van-cell title="管理订阅源" is-link @click="router.push({ name: 'SourceManage' })" />
        </van-cell-group>
        <van-cell-group v-if="displayStore.isWindows" title="系统">
          <van-cell center title="开机自启" clickable @click="enableAutostart = !enableAutostart">
            <template #right-icon>
              <van-switch v-model="enableAutostart" aria-label="开机自启" @click.stop />
            </template>
          </van-cell>
          <van-cell
            title="关闭窗口时" is-link :value="closeOptions.find(o => o.value === closeAction)?.name"
            @click="openMenu('close')"
          />
        </van-cell-group>
        <van-cell-group title="存储与数据">
          <van-cell title="下载管理" is-link @click="router.push({ name: 'DownloadManager' })" />
          <van-cell title="管理缓存" is-link @click="clearCache" />
          <van-cell is-link @click="clearData">
            <template #title>
              <span class="text-[--van-danger-color]">清空本地数据</span>
            </template>
          </van-cell>
        </van-cell-group>
      </div>
    </div>
  </ManagementPage>
  <VideoGestureSettings v-model:show="gestureSettings" />
  <van-action-sheet
    v-model:show="menuVisible" class="media-sheet" :title="titles[menu]" cancel-text="取消"
    teleport="body"
  >
    <van-cell
      v-for="item in choices" :key="item.value" clickable :title="item.name"
      :title-style="{ color: item.active ? 'var(--van-primary-color)' : undefined }"
      :aria-pressed="item.active" @click="item.choose(); menuVisible = false"
    >
      <template v-if="item.active" #right-icon>
        <van-icon name="success" color="var(--van-primary-color)" class="self-center" />
      </template>
    </van-cell>
  </van-action-sheet>
</template>

<style scoped>
.settings {
  --van-cell-horizontal-padding: 0;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 350px), 1fr));
  gap: var(--media-gap) 56px;
  max-width: 960px;
}
.settings :deep(.van-cell-group__title) { color: var(--van-text-color); padding: var(--media-gap) 0 var(--media-space); font-size: var(--media-title-size); font-weight: 600; }
.settings :deep(.van-cell-group__title:first-child) { padding-top: 2px; }
.settings :deep(.van-cell-group) { border-bottom: none; }
</style>
