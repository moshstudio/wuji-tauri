import type { StorageLikeAsync } from '@vueuse/core';
import { Channel, invoke, PluginListener } from '@tauri-apps/api/core';
import { Store } from '@tauri-apps/plugin-store';
import { defineStore } from 'pinia';

export async function tauriAddPluginListener<T>(
  plugin: string,
  event: string,
  cb: (payload: T) => void,
) {
  const handler = new Channel();
  handler.onmessage = (response: unknown) => {
    cb(response as T);
  };
  console.log('tauriAddPluginListener', plugin, event);
  return invoke(`plugin:${plugin}|register_listener`, { event, handler }).then(
    () => new PluginListener(plugin, event, handler.id),
  );
}

function toStorageString(value: unknown): string | null {
  if (value == null) {
    return null;
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function createKVStore(name?: string) {
  return defineStore(`KVStore${name}`, () => {
    let loading: Promise<Store> | undefined;
    const reads = new Map<string, Promise<string | null>>();
    class KVStorage implements StorageLikeAsync {
      loaded = false;

      private load() {
        loading ??= Store.load(`${name || 'KVStore'}.json`).then((store) => {
          this.loaded = true;
          return store;
        }).catch((error) => {
          loading = undefined;
          throw error;
        });
        return loading;
      }

      // 只传输当前键，避免把其他账号的历史、目录和备份一并复制到 WebView。
      getItem(key: string): Promise<string | null> {
        const pending = reads.get(key);
        if (pending)
          return pending;
        const read = this.load().then(data => data.get(key)).then(toStorageString).finally(() => {
          if (reads.get(key) === read)
            reads.delete(key);
        });
        reads.set(key, read);
        return read;
      }

      async setItem(key: string, value: string): Promise<void> {
        reads.delete(key);
        const store = await this.load();
        await store.set(key, value);
      }

      async removeItem(key: string): Promise<void> {
        reads.delete(key);
        const store = await this.load();
        await store.delete(key);
      }

      async flush(): Promise<void> {
        const store = await this.load();
        await store.save();
      }

      async clear(): Promise<void> {
        reads.clear();
        const store = await this.load();
        await store.clear();
      }
    }
    const storage = new KVStorage();

    return {
      storage,
    };
  })();
}
