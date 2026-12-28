import type { Extension, MarketSourceContent } from '@wuji-tauri/source-extension';
import type { SubscribeItem } from '@/types';
import { fetch } from '@wuji-tauri/fetch';
import { defineStore } from 'pinia';
import { showFailToast } from 'vant';
import { SourceType } from '@/types';
import { tryCatchProxy } from '@/utils';
import { createSharedTask } from '@/utils/sharedTask';
import { showVipDialog } from '@/utils/vip';
import { useServerStore } from './serverStore';

type SourceItem = SubscribeItem | MarketSourceContent;

async function createExtension(type: SourceType, code: string) {
  if (code === 'test') {
    switch (type) {
      case SourceType.Photo: {
        const { default: TestExtension } = await import('@/test/photo/test');
        return new TestExtension();
      }
      case SourceType.Song: {
        const { default: TestExtension } = await import('@/test/song/test');
        return new TestExtension();
      }
      case SourceType.Book: {
        const { default: TestExtension } = await import('@/test/book/test');
        return new TestExtension();
      }
      case SourceType.Comic: {
        const { default: TestExtension } = await import('@/test/comic/test');
        return new TestExtension();
      }
      case SourceType.Video: {
        const { default: TestExtension } = await import('@/test/video/test');
        return new TestExtension();
      }
    }
  }

  const loaders = await import('@wuji-tauri/source-extension');
  switch (type) {
    case SourceType.Photo:
      return loaders.loadPhotoExtensionString(code);
    case SourceType.Song:
      return loaders.loadSongExtensionString(code);
    case SourceType.Book:
      return loaders.loadBookExtensionString(code);
    case SourceType.Comic:
      return loaders.loadComicExtensionString(code);
    case SourceType.Video:
      return loaders.loadVideoExtensionString(code);
  }
}

export const useExtensionStore = defineStore('extension', () => {
  const serverStore = useServerStore();
  const sourceClasses = new Map<string, Extension>();
  const loading = createSharedTask<string, Extension | null>();

  async function fetchCode(item: SourceItem) {
    if (item.url.startsWith('http')) {
      const response = await fetch(item.url);
      if (!response.ok)
        throw new Error(String(response.status));
      return response.text();
    }
    return serverStore.sendRequest<string | undefined>(
      item.url,
      { silent: true },
      async response => (await response.json()).code,
      async (response, context) => {
        if (context?.guestUnauthorized) {
          showFailToast('请先登录');
          return undefined;
        }
        const error = await response?.json().catch(() => ({}));
        const message = error?.message || `加载 ${item.name} 失败`;
        if (typeof message === 'string' && message.includes('专属源'))
          void showVipDialog(message, '专属源');
        else
          showFailToast({ message });
        return undefined;
      },
    );
  }

  const getSourceClass = async (item: SourceItem): Promise<Extension | null> => {
    const idKey = ('_id' in item ? item._id : item.id) || item.url;
    const cached = sourceClasses.get(idKey);
    if (cached)
      return cached;

    return loading.run(idKey, async (current) => {
      try {
        const code = item.code || await fetchCode(item);
        if (!current() || code === undefined)
          return null;
        const instance = await createExtension(item.type, code);
        if (!current())
          return null;
        if (!instance) {
          showFailToast(`添加 ${item.name} 订阅失败`);
          return null;
        }

        const extension = code === 'test' ? instance : tryCatchProxy(instance);
        if (code !== 'test') {
          extension.codeString = code;
          item.code = code;
          if ('id' in item)
            item.id ||= extension.id;
          else
            item._id = extension.id;
          item.name ||= extension.name;
        }
        sourceClasses.set(idKey, extension);
        return extension;
      }
      catch {
        if (current())
          showFailToast(`加载扩展失败: ${item.name}`);
        return null;
      }
    });
  };

  const deleteSourceClass = (id: string) => {
    loading.invalidate(id);
    sourceClasses.delete(id);
  };

  return {
    sourceClasses,
    getSourceClass,
    deleteSourceClass,
  };
});
