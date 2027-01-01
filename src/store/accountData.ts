import type { SyncTypes } from '@wuji-tauri/sync';
import type { Ref } from 'vue';
import { nextTick, ref, toRaw, watch } from 'vue';

interface Storage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
  flush: () => Promise<void>;
  clear: () => Promise<void>;
}

interface Entry {
  key: string;
  type: SyncTypes;
  storage: Storage;
  state: Ref<any>;
  initial: string;
  timer?: ReturnType<typeof setTimeout>;
  writes: Promise<void>;
}

const guest = 'guest';
const entries: Entry[] = [];
export const accountReady = ref(false);
let scope = '';
let revision = 0;
let switching = Promise.resolve();
let notifyReady: () => void;
const firstLoad = new Promise<void>((resolve) => {
  notifyReady = resolve;
});
export const waitForAccount = () => firstLoad;
export function currentAccountGuard() {
  const current = revision;
  return () => current === revision && accountReady.value;
}

// 仅供用户确认“清空本地数据”后调用。静默重置所有分区，不生成云端删除操作。
export async function clearAccountData() {
  await switching;
  accountReady.value = false;
  revision++;
  entries.forEach(cancel);
  try {
    await Promise.allSettled(entries.map(e => e.writes));
    for (const storage of new Set(entries.map(e => e.storage))) {
      await storage.clear();
      await storage.flush();
    }
    for (const entry of entries)
      entry.state.value = JSON.parse(entry.initial);
    await nextTick();
  }
  finally {
    accountReady.value = true;
  }
}

function cancel(entry: Entry) {
  clearTimeout(entry.timer);
  entry.timer = undefined;
}

// 捕获写入时的账号和快照，串行提交同一个键，避免慢写覆盖新数据。
function save(entry: Entry, owner: string) {
  cancel(entry);
  const value = JSON.stringify(toRaw(entry.state.value));
  const write = entry.writes.catch(() => {}).then(async () => {
    await entry.storage.setItem(`${owner}:${entry.key}`, value);
    await entry.storage.flush();
  });
  entry.writes = write;
  return write;
}

export function useAccountData<T>(
  type: SyncTypes,
  key: string,
  initial: T,
  storage: Storage,
  delay: number,
  deep: true | number = true,
): Ref<T> {
  const state = ref(initial) as Ref<T>;
  const entry: Entry = { key, type, state, storage, initial: JSON.stringify(initial), writes: Promise.resolve() };
  entries.push(entry);
  watch(state, () => {
    if (!accountReady.value)
      return;
    cancel(entry);
    entry.timer = setTimeout(() => {
      void save(entry, scope).catch(error => console.error('保存本地数据失败', error));
    }, delay);
  }, { deep });
  return state;
}

export async function flushAccountData(types: SyncTypes[]) {
  if (!accountReady.value)
    throw new Error('账号数据尚未就绪');
  const current = revision;
  await Promise.all(entries.filter(e => types.includes(e.type)).map(e => save(e, scope)));
  if (current !== revision)
    throw new Error('账号已切换');
}

function parse(raw: string, initial: string) {
  let value = JSON.parse(raw);
  if (typeof value === 'string')
    value = JSON.parse(value);
  if (!value || typeof value !== 'object' || Array.isArray(value) !== initial.startsWith('['))
    throw new Error('本地同步数据格式异常');
  return value;
}

function hasContent(key: string, data: any) {
  if (key === 'songLikeShelf')
    return !!data.playlist?.list?.list?.length;
  if (key === 'subscribeSyncTombs')
    return false;
  if (Array.isArray(data) && data.length === 1 && data[0]?.id?.startsWith?.('wuji-default-'))
    return ['books', 'comics', 'videos', 'photos'].some(k => data[0][k]?.length);
  return !!data.length;
}

export function switchAccount(userId?: string, confirmImport?: () => Promise<boolean>) {
  const target = userId ? `user:${userId}` : guest;
  const current = ++revision;
  accountReady.value = false;
  entries.forEach(cancel);
  switching = switching.catch(() => {}).then(async () => {
    if (scope) {
      // 包括同一个 tick 尚未触发 watch 的修改。
      await Promise.all(entries.map(e => save(e, scope)));
    }
    if (current !== revision)
      return;
    const rows = await Promise.all(entries.map(async (entry) => {
      const { storage, key, initial } = entry;
      const scopedKey = `${target}:${key}`;
      const [existing, legacy] = await Promise.all([
        storage.getItem(scopedKey),
        !scope ? storage.getItem(key) : null,
      ]);
      const raw = existing ?? legacy;
      return { entry, scopedKey, legacy, raw, value: parse(raw ?? initial, initial) };
    }));
    if (current !== revision)
      return;
    const canImport = scope === guest && userId && rows.every(row => row.raw == null)
      && entries.some(e => hasContent(e.key, e.state.value));
    const copy = canImport && confirmImport && await confirmImport();
    if (current !== revision)
      return;
    // 先保存新键，成功后才清理旧版未分账号的键。
    for (const row of rows) {
      const { entry, scopedKey, legacy } = row;
      if (copy && entry.key !== 'subscribeSyncTombs')
        row.value = parse(JSON.stringify(entry.state.value), entry.initial);
      if (copy || legacy != null) {
        await entry.storage.setItem(scopedKey, JSON.stringify(row.value));
        await entry.storage.flush();
        if (legacy != null) {
          await entry.storage.removeItem(entry.key);
          await entry.storage.flush();
        }
      }
    }
    if (current !== revision)
      return;
    scope = target;
    for (const { entry, value } of rows) {
      entry.state.value = value;
    }
    await nextTick();
    if (current === revision) {
      accountReady.value = true;
      notifyReady();
    }
  });
  return switching;
}
