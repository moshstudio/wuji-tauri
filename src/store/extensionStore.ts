import type { Extension, MarketSourceContent } from '@wuji-tauri/source-extension';
import type { SubscribeItem } from '@/types';
import { fetch } from '@wuji-tauri/fetch';
import { defineStore } from 'pinia';
import { showFailToast } from 'vant';
import { SourceType } from '@/types';
import { tryCatchProxy } from '@/utils';
import { createSharedTask } from '@/utils/sharedTask';
import { marketFailureReason } from '@/utils/subscribeSourceUpdate';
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

  async function fetchCode(item: SourceItem, onFailure?: (reason: string) => void, signal?: AbortSignal) {
    if (item.url.startsWith('http')) {
      const response = await fetch(item.url, { signal });
      if (!response.ok)
        throw new Error(String(response.status));
      return response.text();
    }
    return serverStore.sendRequest<string | undefined>(
      item.url,
      { silent: true, marketRead: true, signal },
      async response => (await response.json()).code,
      async (response, context) => {
        if (signal)
          throw new Error(response?.status ? `HTTP ${response.status}` : 'network error');
        if (context?.guestUnauthorized) {
          onFailure?.('请先登录');
          showFailToast('请先登录');
          return undefined;
        }
        const error = await response?.json().catch(() => ({}));
        const message = marketFailureReason(response?.status, error?.message);
        onFailure?.(message);
        if (typeof message === 'string' && message.includes('专属源'))
          void showVipDialog(message, '专属源');
        else
          showFailToast({ message });
        return undefined;
      },
    );
  }

  // 检测独立加载实例，避免同 ID 的订阅包共享脚本，也不影响正在使用的扩展。
  async function createCheckExtension(item: SubscribeItem, signal: AbortSignal) {
    const code = item.code || await fetchCode(item, undefined, signal);
    if (!code || signal.aborted)
      return;
    const extension = await createExtension(item.type, code);
    if (extension)
      extension.codeString = code;
    return extension;
  }

  const getSourceClass = async (item: SourceItem, onFailure?: (reason: string) => void): Promise<Extension | null> => {
    const idKey = ('_id' in item ? item._id : item.id) || item.url;
    const cached = sourceClasses.get(idKey);
    if (cached)
      return cached;

    return loading.run(idKey, async (current) => {
      try {
        const code = item.code || await fetchCode(item, onFailure);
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
    createCheckExtension,
    getSourceClass,
    deleteSourceClass,
  };
});
