<script setup lang="ts">
import type { SourceType } from '@wuji-tauri/source-extension';
import { Icon } from '@iconify/vue';
import { save as saveToDialog } from '@tauri-apps/plugin-dialog';
import * as fsApi from '@tauri-apps/plugin-fs';

import { MoreOptionsSheet } from '@wuji-tauri/components';
import { format } from 'date-fns';
import _ from 'lodash';
import { nanoid } from 'nanoid';
import { storeToRefs } from 'pinia';
import { showConfirmDialog, showLoadingToast, showToast } from 'vant';
import { computed, nextTick, ref, watch } from 'vue';
import ImportSourceCodeDialog from '@/components/codeEditor/dialogs/ImportSourceCode.vue';
import LocalSaveDialog from '@/components/codeEditor/dialogs/LocalSave.vue';
import Guide from '@/components/codeEditor/Guide.vue';
import { guideExamplesMD } from '@/components/codeEditor/guides';
import IEditor from '@/components/codeEditor/IEditor.vue';

import {
  VIDEO_CONSTRUCTOR,
  VIDEO_DETAIL,
  VIDEO_LIST,
  VIDEO_PLAY_URL,
  VIDEO_SEARCH,
} from '@/components/codeEditor/templates';
import WNavbar from '@/components/header/WNavbar.vue';
import { router } from '@/router';
import { useServerStore, useStore } from '@/store';
import { useSourceCreateStore } from '@/store/sourceCreateStore';
import { copyText } from '@/utils';
import { generateCode } from './utils';
import BookContent from './views/BookContent.vue';
import BookDetail from './views/BookDetail.vue';
import BookList from './views/BookList.vue';
import BookSearchList from './views/BookSearchList.vue';
import ComicContent from './views/ComicContent.vue';
import ComicDetail from './views/ComicDetail.vue';
import ComicList from './views/ComicList.vue';
import ComicSearchList from './views/ComicSearchList.vue';
import PhotoDetail from './views/PhotoDetail.vue';
import PhotoList from './views/PhotoList.vue';
import PhotoSearchList from './views/PhotoSearchList.vue';
import SongList from './views/SongList.vue';
import SongLyric from './views/SongLyric.vue';
import SongPlaylist from './views/SongPlaylist.vue';
import SongPlaylistDetail from './views/SongPlaylistDetail.vue';
import SongPlayUrl from './views/SongPlayUrl.vue';
import SongSearchList from './views/SongSearchList.vue';
import SongSearchPlaylist from './views/SongSearchPlaylist.vue';
import VideoDetail from './views/VideoDetail.vue';

import VideoList from './views/VideoList.vue';
import VideoPlayUrl from './views/VideoPlayUrl.vue';
import VideoSearchList from './views/VideoSearchList.vue';

type Type = 'photo' | 'song' | 'book' | 'comic' | 'video';

const store = useStore();
const serverStore = useServerStore();
const sourceCreateStore = useSourceCreateStore();
const { myMarketSources } = storeToRefs(serverStore);
const { form, showingType } = storeToRefs(sourceCreateStore);

const previewPages = {
  photo: {
    list: {
      page: PhotoList,
    },
    searchList: {
      page: PhotoSearchList,
    },
    detail: { page: PhotoDetail },
  },
  song: {
    songList: {
      page: SongList,
    },
    searchSongList: {
      page: SongSearchList,
    },
    playlist: {
      page: SongPlaylist,
    },
    searchPlaylist: {
      page: SongSearchPlaylist,
    },
    playlistDetail: {
      page: SongPlaylistDetail,
    },
    playUrl: {
      page: SongPlayUrl,
    },
    lyric: {
      page: SongLyric,
    },
  },
  book: {
    list: {
      page: BookList,
    },
    searchList: {
      page: BookSearchList,
    },
    detail: {
      page: BookDetail,
    },
    content: {
      page: BookContent,
    },
  },
  comic: {
    list: {
      page: ComicList,
    },
    searchList: {
      page: ComicSearchList,
    },
    detail: {
      page: ComicDetail,
    },
    content: {
      page: ComicContent,
    },
  },
  video: {
    list: {
      page: VideoList,
    },
    searchList: {
      page: VideoSearchList,
    },
    detail: {
      page: VideoDetail,
    },
    playUrl: {
      page: VideoPlayUrl,
    },
  },
};

// 设置监听器
watch(
  form,
  (_) => {
    if (form.value) {
      Object.values(form.value).forEach((category) => {
        category.pages.forEach((page) => {
          watch(
            () => page.code,
            (newVal, oldVal) => {
              if (newVal.trim() !== oldVal.trim()) {
                page.passed = false;
                if (page.type === 'constructor') {
                  category.pages.forEach((p) => {
                    p.passed = false;
                  });
                }
              }
            },
          );
        });
      });
    }
  },
  { once: true },
);

const logs = ref<
  {
    id: string;
    message: string;
    time: number;
  }[]
>([]);

function deepToString(
  obj: unknown,
  depth = 0,
  maxDepth = 10,
  isJsonLike = true, // 新增参数，标记是否按 JSON 风格格式化
  indent = '  ', // 缩进字符串
): string {
  if (depth > maxDepth)
    return '[Max Depth Reached]';

  if (obj === null)
    return 'null';
  if (obj === undefined)
    return 'undefined';

  if (typeof obj === 'string')
    return `"${obj}"`;
  if (typeof obj !== 'object')
    return String(obj);

  // 处理 DOM 节点
  if (obj instanceof Node) {
    if (obj.nodeType === Node.TEXT_NODE) {
      return obj.textContent || '';
    }
    return (obj as Element).outerHTML || obj.toString();
  }

  // 如果是数组
  if (Array.isArray(obj)) {
    if (obj.length === 0)
      return '[]';

    // 如果是 JSON 风格且不是深层嵌套，进行多行格式化
    if (isJsonLike && depth < 2) {
      const items = obj.map(
        item =>
          `${indent.repeat(depth + 1)}${deepToString(item, depth + 1, maxDepth, isJsonLike, indent)}`,
      );
      return `[\n${items.join(',\n')}\n${indent.repeat(depth)}]`;
    }
    return `[${obj.map(item => deepToString(item, depth + 1, maxDepth, isJsonLike, indent)).join(', ')}]`;
  }

  // 如果是普通对象
  const entries = Object.entries(obj as Record<string, unknown>);
  if (entries.length === 0)
    return '{}';

  // 检查是否是纯 JSON 对象（没有方法、DOM 节点等）
  const isPureJson
    = isJsonLike
      && entries.every(([_, value]) => {
        const type = typeof value;
        return (
          value === null
          || type === 'string'
          || type === 'number'
          || type === 'boolean'
          || (type === 'object' && !(value instanceof Node))
        );
      });

  // 如果是纯 JSON 对象且不是深层嵌套，进行多行格式化
  if (isPureJson && depth < 2) {
    const items = entries.map(
      ([key, value]) =>
        `${indent.repeat(depth + 1)}"${key}": ${deepToString(value, depth + 1, maxDepth, isJsonLike, indent)}`,
    );
    return `{\n${items.join(',\n')}\n${indent.repeat(depth)}}`;
  }

  // 默认单行输出
  const singleLineEntries = entries.map(
    ([key, value]) =>
      `"${key}": ${deepToString(value, depth + 1, maxDepth, isJsonLike, indent)}`,
  );
  return `{${singleLineEntries.join(', ')}}`;
}

function logFunction(...args: unknown[]) {
  logs.value.push({
    id: nanoid(),
    message: args
      .map((arg) => {
        return deepToString(arg);
      })
      .join(' '),
    time: Date.now(),
  });
}

const selectedPage = ref<string>('constructor');
const showingCode = computed({
  get() {
    return form.value[showingType.value].pages.find(
      p => p.type === selectedPage.value,
    )?.code;
  },
  set(newValue) {
    const page = form.value[showingType.value].pages.find(
      p => p.type === selectedPage.value,
    );
    if (page !== undefined) {
      page.code = newValue || '';
    }
  },
});

const showingContent = computed(() => {
  return form.value[showingType.value];
});

// ===== 影视类型的 CMS/自定义 模式切换 =====
const CMS_DEFAULTS: Record<string, string> = {
  constructor: `constructor() {
  super();
  this.baseUrl = 'https://360zy.com/api.php/provide/vod';
  // 可选：设置代理请求头，用于 m3u8/mp4 播放地址代理时携带
  // this.proxyHeaders = { Referer: 'https://example.com/' };
}`,
  list: `// CMS源已内置，如需自定义可覆写
async getRecommendVideos(pageNo, type) {
  return await super.getRecommendVideos(pageNo, type);
}`,
  searchList: `// CMS源已内置，如需自定义可覆写
async search(keyword, pageNo) {
  return await super.search(keyword, pageNo);
}`,
  detail: `// CMS源已内置，如需自定义可覆写
async getVideoDetail(item) {
  return await super.getVideoDetail(item);
}`,
  playUrl: `// CMS源已内置，如需自定义可覆写
async getPlayUrl(item, resource, episode) {
  return await super.getPlayUrl(item, resource, episode);
}`,
};

function toggleVideoMode(mode: 'custom' | 'cms') {
  const video = form.value.video;
  if (video.mode === mode)
    return;
  video.mode = mode;
  // 自定义模式的原始默认代码
  const CUSTOM_DEFAULTS: Record<string, string> = {
    constructor: VIDEO_CONSTRUCTOR,
    list: VIDEO_LIST,
    searchList: VIDEO_SEARCH,
    detail: VIDEO_DETAIL,
    playUrl: VIDEO_PLAY_URL,
  };
  const defaults = mode === 'cms' ? CMS_DEFAULTS : CUSTOM_DEFAULTS;
  // 重置所有页面代码为对应模式的默认代码
  video.pages.forEach((page) => {
    if (defaults[page.type]) {
      page.code = defaults[page.type];
      page.defaultCode = defaults[page.type];
    }
    page.passed = false;
    page.result = undefined;
    page.ts = undefined;
  });
}

const showTypePicker = ref(false);
const typePickerActions = computed(() =>
  Object.values(form.value).map((t) => {
    return {
      name: t.chineseName,
      color: t.type === showingType.value ? 'var(--van-primary-color)' : '',
      callback: () => {
        onSelectType(t.type as Type);
        showTypePicker.value = false;
      },
    };
  }),
);

const showGuide = ref(false);
const guideContent = computed(() => {
  const category = guideExamplesMD[showingType.value] as Record<string, string>;
  return category[selectedPage.value];
});

const showPreview = ref(false);
const previewComponent = computed(() => {
  if (selectedPage.value === 'constructor') {
    return undefined;
  }
  const categoryPages = previewPages[showingType.value];
  const pageKey = selectedPage.value as keyof typeof categoryPages;
  const page = categoryPages[pageKey] as { page: any } | undefined;

  if (page === undefined) {
    return undefined;
  }

  return page;
});
const previewComponentRef = ref(null);

const previewPage = computed(() => {
  return previewComponent.value?.page;
});

function updatePreviewResult(
  type: Type,
  page: string,
  result: unknown,
  passed: boolean,
) {
  const f = form.value[type].pages.find(p => p.type === page);
  if (f) {
    f.passed = passed;
    f.result = result;
    f.ts = Date.now();
  }
}

const allPassed = computed(() => {
  return form.value[showingType.value].pages.every((p) => {
    if (p.type === 'constructor') {
      return true;
    }
    return p.passed;
  });
});

const onCodeChange = _.debounce(() => {}, 500);

function onSelectType(typeName: Type) {
  showingType.value = typeName;
  selectedPage.value = form.value[typeName].pages[0].type;
}

function backDefaultCode() {
  const page = form.value[showingType.value].pages.find(
    p => p.type === selectedPage.value,
  );
  if (page) {
    page.code = page.defaultCode;
  }
}

async function handleRun() {
  showPreview.value = true;
  logs.value = [];
  nextTick(() => {
    (previewComponentRef.value as { initLoad: () => void } | null)?.initLoad();
  });
}

const showButtonMoreOptions = ref(false);
const showLocalSaveDialog = ref(false);
const showMarketSaveDialog = ref(false);
const showImportCodeDialog = ref(false);

function onCodeImported(type: string) {
  const sourceType = type as Type;
  selectedPage.value = form.value[sourceType].pages[0].type;
}

async function generateSaveCode(data: {
  id: string;
  name: string;
}): Promise<string | undefined> {
  return generateCode(form.value[showingType.value], data.id, data.name);
}

function showLocalSave() {
  if (allPassed.value) {
    showLocalSaveDialog.value = true;
  }
  else {
    showConfirmDialog({
      title: '保存失败',
      message: '请先运行通过所有接口',
    });
  }
}

async function handleSaveLocal(data: { id: string; name: string }) {
  const code = await generateSaveCode(data);
  if (!code)
    return;
  const path = await saveToDialog({
    filters: [
      {
        name: 'js',
        extensions: ['js'],
      },
    ],
  });

  if (!path || !code)
    return;
  try {
    await fsApi.writeTextFile(path, code);
  }
  catch (error) {
    console.log(error);
    showConfirmDialog({
      title: '保存失败',
      message: '请检查文件权限',
    });
    return;
  }
  showConfirmDialog({
    title: '保存成功',
    message: '保存成功',
  });
  showConfirmDialog({
    title: '导入',
    message: '是否立即导入到本地源进行使用？',
    confirmButtonText: '导入',
    cancelButtonText: '取消',
  }).then(async (action) => {
    if (action === 'confirm') {
      showToast('进行导入');
      await store.addLocalSubscribeSource(path);
    }
  });
}

const showAddSourceDialog = ref(false);

const addSourceDialogActions = computed(() => {
  return myMarketSources.value.map((item) => {
    const exist = item.sourceContents?.find(
      content => content._id === form.value[showingType.value].id,
    );
    return {
      name: item.name,
      subname: exist
        ? '已存在'
        : `共 ${item.sourceContents?.length || 0} 个内容`,
      disabled: !!exist,
      callback: async () => {
        console.log('添加到源', item.name);
        const data = form.value[showingType.value];
        const code = await generateSaveCode({
          id: data.id,
          name: data.name,
        });
        if (!code)
          return;
        serverStore.addMarketSourceContent({
          _id: data.id,
          name: data.name,
          type: data.type as SourceType,
          disabled: false,
          source: item._id,
          code,
          url: '',
        });
      },
    };
  });
});

function showMarketSave() {
  if (allPassed.value) {
    showMarketSaveDialog.value = true;
  }
  else {
    showConfirmDialog({
      title: '失败',
      message: '请先运行通过所有接口',
    });
  }
}

async function handleSaveMarket(data: { id: string; name: string }) {
  const code = await generateSaveCode(data);
  if (!code)
    return;
  const toast = showLoadingToast('获取中');
  await serverStore.getMyMarketSources();
  toast.close();
  if (!serverStore.myMarketSources.length) {
    showConfirmDialog({
      title: '添加失败',
      message: '你还没有创建任何订阅源，\n是否立即创建?',
      confirmButtonText: '创建订阅源',
      cancelButtonText: '取消',
    }).then(async (action) => {
      if (action === 'confirm') {
        router.push({ name: 'SourceMy' });
      }
    });
  }
  else {
    form.value[showingType.value].id = data.id;
    form.value[showingType.value].name = data.name;
    showAddSourceDialog.value = true;
  }
}
</script>

<template>
  <div class="media-page relative flex h-full w-full flex-col overflow-hidden">
    <WNavbar title="创建订阅源" />
    <div
      class="container flex h-full w-full min-w-full flex-grow overflow-hidden bg-[var(--van-background-2)]"
    >
      <div
        class="page-select flex h-full w-[120px] flex-shrink-0 lg:w-[144px] flex-col gap-2 overflow-y-auto"
      >
        <van-button size="small" @click="showTypePicker = true">
          {{ form[showingType].chineseName }}
        </van-button>
        <div
          v-if="showingType === 'video'"
          class="mode-toggle flex overflow-hidden rounded"
        >
          <button
            class="mode-btn min-h-8 flex-1 py-1 text-[13px]"
            :aria-pressed="form.video.mode !== 'cms'"
            @click="toggleVideoMode('custom')"
          >
            自定义
          </button>
          <button
            class="mode-btn min-h-8 flex-1 py-1 text-[13px]"
            :aria-pressed="form.video.mode === 'cms'"
            @click="toggleVideoMode('cms')"
          >
            CMS
          </button>
        </div>
        <van-button
          v-for="page in form[showingType].pages"
          :key="page.type"
          :icon="page.passed ? 'success' : ''"
          size="small"
          class="editor-step"
          :aria-current="selectedPage === page.type ? 'step' : undefined"
          @click="selectedPage = page.type"
        >
          {{ page.chineseName }}
        </van-button>
      </div>

      <div class="flex h-full flex-1 flex-grow flex-col overflow-hidden">
        <div
          class="flex flex-wrap items-center justify-start gap-2 border-b border-[--van-border-color] px-3 py-2.5 lg:gap-3"
        >
          <!-- 按钮组 -->
          <van-button
            v-if="selectedPage !== 'constructor'"
            size="small"
            type="primary"
            @click="handleRun"
          >
            运行
          </van-button>
          <van-button size="small" type="success" plain @click="showLocalSave">
            保存本地
          </van-button>

          <van-button size="small" type="success" plain @click="showMarketSave">
            添加到订阅源
          </van-button>
          <van-button size="small" plain @click="showImportCodeDialog = true">
            导入代码
          </van-button>
          <van-button size="small" @click="showGuide = true">
            教程
          </van-button>
          <van-button
            size="small"
            @click="() => (showButtonMoreOptions = true)"
          >
            更多
          </van-button>
        </div>
        <IEditor
          v-model:value="showingCode"
          path="create-source-content"
          lang="javascript"
          :init="() => {}"
          :editor-change="onCodeChange"
        />
      </div>
      <Guide v-model:show="showGuide" :content="guideContent" />
      <Transition name="media-side">
        <div
          v-if="showPreview"
          class="flex h-full w-[25%] flex-shrink-0 flex-col overflow-hidden border-l border-[--van-border-color] text-[--van-text-color]"
        >
          <div
            class="flex h-[40px] flex-shrink-0 items-center justify-between border-b border-[--van-border-color] px-2 text-[--van-text-color]"
          >
            <div class="media-title">
              运行结果
            </div>
            <van-icon
              name="cross"
              class="van-haptics-feedback p-2"
              @click="() => (showPreview = false)"
            />
          </div>
          <div class="flex h-full w-full flex-grow flex-col overflow-auto">
            <keep-alive>
              <component
                :is="previewPage"
                ref="previewComponentRef"
                :content="showingContent"
                :update-result="updatePreviewResult"
                :log="logFunction"
                :close="() => (showPreview = false)"
                class="code-preview-page"
              />
            </keep-alive>
          </div>
          <Transition name="logs">
            <div v-if="logs.length" class="preview-logs flex shrink-0 flex-col overflow-hidden">
              <div
                class="flex items-center justify-between p-1 text-xs"
              >
                <div>日志</div>
                <van-icon
                  name="delete"
                  class="van-haptics-feedback"
                  @click="
                    () => {
                      logs.length = 0;
                    }
                  "
                />
              </div>
              <div
                class="log-area not-mobile-scrollbar min-h-0 flex-1 overflow-auto p-1 text-xs"
              >
                <div
                  v-for="log in logs"
                  :key="log.id"
                  class="log-item border-1 border"
                >
                  <div class="flex items-center gap-2">
                    <div class="text-[var(--van-text-color-2)]">
                      {{ format(log.time, 'HH:mm:ss') }}
                    </div>
                    <Icon
                      icon="solar:copy-line-duotone"
                      width="10"
                      height="10"
                      class="van-haptics-feedback"
                      @click="() => copyText(log.message)"
                    />
                  </div>

                  <div class="h-full w-full break-all p-1 pl-2">
                    {{ log.message }}
                  </div>
                </div>
              </div>
            </div>
          </Transition>
        </div>
      </Transition>
    </div>

    <van-action-sheet
      v-model:show="showTypePicker"
      v-model:value="form[showingType].chineseName"
      class="media-sheet"
      :actions="typePickerActions"
      cancel-text="取消"
      title="更多选项"
      teleport="body"
    />
    <MoreOptionsSheet
      v-model:show="showButtonMoreOptions"
      :actions="[
        {
          name: '恢复默认代码',
          callback: backDefaultCode,
        },
      ]"
    />
    <ImportSourceCodeDialog
      v-model:show="showImportCodeDialog"
      @imported="onCodeImported"
    />
    <LocalSaveDialog
      v-model:show="showLocalSaveDialog"
      :confirm="handleSaveLocal"
    />
    <LocalSaveDialog
      v-model:show="showMarketSaveDialog"
      :confirm="handleSaveMarket"
    />
    <MoreOptionsSheet
      v-model:show="showAddSourceDialog"
      title="选择订阅源"
      :actions="addSourceDialogActions"
    />
  </div>
</template>

<style scoped lang="less">
.mode-toggle {
  border: 1px solid var(--media-outline);

  .mode-btn {
    border: none;
    cursor: pointer;
    font-weight: 500;
    line-height: 1.4;
    color: var(--van-text-color);
    background: var(--media-field);

    &[aria-pressed="true"] {
      color: white;
      background: var(--media-solid);
    }

    &:first-child {
      border-right: 1px solid var(--media-outline);
    }
  }
}

.page-select {
  padding: 12px 10px;
  border-right: 1px solid var(--van-border-color);
  background: var(--van-background);

  .editor-step {
    border: 0;
    background: transparent;
    :deep(.van-button__content) { justify-content: flex-start; }
    &[aria-current] {
      background: var(--media-selected);
      box-shadow: inset 3px 0 var(--van-primary-color);
      :deep(.van-button__text) { color: var(--van-primary-color); font-weight: 600; }
    }
  }

  .van-button {
    flex-shrink: 0;
  }
}

:deep(.code-preview-page) {
  height: 100%;
  min-height: 0;

  .create-source-preview,
  .relative.flex.h-full {
    height: 100%;
    min-height: 0;
  }
}
.preview-logs { height: 40%; }
@media (prefers-reduced-motion: no-preference) {
  .logs-enter-active, .logs-leave-active { transition: opacity 160ms, height 220ms var(--motion-ease); }
  .logs-enter-from, .logs-leave-to { height: 0; opacity: 0; }
}
</style>
