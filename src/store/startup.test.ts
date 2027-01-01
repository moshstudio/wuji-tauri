import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { SyncTypes } from '@wuji-tauri/sync';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { switchAccount, useAccountData } from './accountData';
import { createKVStore } from './utils';

it('opens stores on demand, shares concurrent reads and retries failed opens', async (t) => {
  setActivePinia(createPinia());
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  t.after(() => {
    clearMocks();
    Reflect.deleteProperty(globalThis, 'window');
  });
  let opens = 0;
  const keys: string[] = [];
  mockIPC((cmd, payload) => {
    if (cmd === 'plugin:store|load') {
      if (++opens === 1)
        throw new Error('open failed');
      return 1;
    }
    assert.equal(cmd, 'plugin:store|get');
    const { key } = payload as { key: string };
    keys.push(key);
    return key === 'user:A:books' ? [[{ id: 1 }], true] : [null, false];
  });
  const { storage } = createKVStore('startup');
  assert.equal(opens, 0);
  await assert.rejects(storage.getItem('user:A:books'), /open failed/);
  assert.equal(storage.loaded, false);
  const values = await Promise.all(['user:A:books', 'user:A:books', 'books'].map(key => storage.getItem(key)));
  assert.equal(storage.loaded, true);
  assert.equal(opens, 2);
  assert.deepEqual(keys, ['user:A:books', 'books']);
  assert.deepEqual(values, ['[{"id":1}]', '[{"id":1}]', null]);
});

it('saves reading progress and replacement directories without watching each chapter', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const entry = { book: { chapters: [{ id: 'one', readingPage: 0 }] }, lastReadChapter: { readingPage: 0 } };
  const data = new Map([
    ['guest:history', JSON.stringify([entry])],
    ['guest:shelf', JSON.stringify([{ books: [entry] }])],
  ]);
  const writes: string[] = [];
  const storage = {
    async getItem(key: string) { return data.get(key) ?? null; },
    async setItem(key: string, value: string) {
      writes.push(key);
      data.set(key, value);
    },
    async removeItem(key: string) { data.delete(key); },
    async flush() {},
    async clear() { data.clear(); },
  };
  const history = useAccountData<typeof entry[]>(SyncTypes.BookHistory, 'history', [], storage, 1000, 3);
  const shelf = useAccountData<{ books: typeof entry[] }[]>(SyncTypes.BookShelf, 'shelf', [], storage, 1000, 5);
  async function settle() {
    await nextTick();
    t.mock.timers.tick(1000);
    await setImmediate();
  }
  await switchAccount();
  const entries = [history.value[0], shelf.value[0].books[0]];
  for (const row of entries)
    row.book.chapters[0].readingPage = 7;
  await settle();
  assert.deepEqual(writes, []);
  for (const row of entries)
    row.lastReadChapter.readingPage = 7;
  await settle();
  assert.equal(data.get('guest:history'), JSON.stringify(history.value));
  assert.equal(data.get('guest:shelf'), JSON.stringify(shelf.value));
  for (const row of entries)
    row.book.chapters = [{ id: 'two', readingPage: 0 }];
  await settle();
  assert.equal(data.get('guest:history'), JSON.stringify(history.value));
  assert.equal(data.get('guest:shelf'), JSON.stringify(shelf.value));
});
