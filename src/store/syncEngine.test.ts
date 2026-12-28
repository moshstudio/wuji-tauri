import type { CloudSyncOp, SyncEntityChange } from '@wuji-tauri/sync';
import assert from 'node:assert/strict';
import { it } from 'node:test'; // eslint-disable-line test/no-import-node-test -- 项目使用 node:test
import { applyEntityChangesToData, claimLegacySync, createMemoryStorage, LEGACY_PENDING_KEY, mergeLikes, migrateLegacySyncKeys, missingLocalOps, recordLikes, syncSessionKeys, SyncTypes } from '@wuji-tauri/sync';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { accountReady, clearAccountData, flushAccountData, switchAccount, useAccountData } from './accountData';
import { bindCloudSyncSession, enqueueOp, peekPendingOps } from './cloudSyncOps';
import { useCloudSyncSettings } from './cloudSyncSettings';
import { createSyncEngine } from './syncEngine';

const type = SyncTypes.BookShelf;
const item = (id: string) => ({ book: { id }, createTime: 10 });
const shelf = { id: 's', books: [item('first')], createTime: 5 };
const op: CloudSyncOp = { type, entityId: 'first', parentId: 's', op: 'upsertItem', payload: item('first'), clientUpdatedAt: 10 };
const deleted: SyncEntityChange = { kind: 'item', entityId: 'first', parentId: 's', clientUpdatedAt: 20, deleted: true };

it('does not attach an anonymous legacy queue to the next signed-in user', () => {
  const store = createMemoryStorage({ [LEGACY_PENDING_KEY]: JSON.stringify([op]) });
  claimLegacySync(store);
  migrateLegacySyncKeys(store, 'B');
  assert.equal(store.getItem(syncSessionKeys('B').pending), null);
  assert.ok(store.getItem(LEGACY_PENDING_KEY));
});

it('bootstraps only missing entries and respects remote tombstones and queued removals', () => {
  assert.deepEqual(missingLocalOps(type, [shelf], [], []).map(o => o.entityId), ['s', 'first']);
  assert.deepEqual(missingLocalOps(type, [shelf], [deleted], []).map(o => o.entityId), ['s']);
  assert.deepEqual(missingLocalOps(type, [shelf], [], [{ ...op, op: 'removeItem' }]).map(o => o.entityId), ['s']);
  assert.deepEqual(missingLocalOps(type, [shelf], [{ ...deleted, kind: 'shelf', entityId: 's' }], []), []);
  assert.deepEqual(missingLocalOps(SyncTypes.SongShelf, { songCreateShelf: [{ playlist: { id: 'a' } }] }, [], []).map(o => o.entityId), ['a']);
  assert.deepEqual(missingLocalOps(SyncTypes.SubscribeSource, [{ detail: { id: 'src' } }], [], []).map(o => o.entityId), ['src']);
});

it('keeps the latest legacy like snapshot regardless of response order', () => {
  const change = (id: string, timestamp: number) => ({
    kind: 'songLike',
    entityId: id,
    deleted: false,
    clientUpdatedAt: timestamp,
    payload: { playlist: { id, list: { list: [{ id }] } } },
  });
  const changes = [change('a', 10), change('b', 20)];
  for (const order of [changes, [...changes].reverse()]) {
    const result = applyEntityChangesToData(SyncTypes.SongShelf, {}, order).data.songLikeShelf;
    assert.equal(result.playlist.id, 'like');
    assert.equal(result.playlist.list.list[0].id, 'b');
  }
});

it('merges concurrent likes from two sources and keeps removals on replay', () => {
  const a = { id: '1', sourceId: 'a' };
  const b = { id: '1', sourceId: 'b' };
  const left = { playlist: { list: { list: [a] } } };
  const right = { playlist: { list: { list: [b] } } };
  recordLikes(left, [a], true, 10);
  recordLikes(right, [b], true, 20);
  const merged = mergeLikes(left, right, 20, 'like');
  assert.equal(merged.playlist.list.list.length, 2);
  merged.playlist.list.list = [b];
  recordLikes(merged, [a], false, 30);
  assert.deepEqual(mergeLikes(merged, left, 40, 'like').playlist.list.list, [b]);
});

it('isolates profiles, persists before ack, retries failures and follows a dirty cycle with a full pull', async () => {
  setActivePinia(createPinia());
  const storage = createMemoryStorage({ books: JSON.stringify([shelf]) });
  Object.defineProperty(globalThis, 'localStorage', { value: createMemoryStorage(), configurable: true });
  let fail = false;
  const books = useAccountData<typeof shelf[]>(type, 'books', [], {
    async clear() {
      for (const key of ['guest', 'user:A', 'user:B', 'user:C'])
        storage.removeItem(`${key}:books`);
    },
    async getItem(key) { return storage.getItem(key); },
    async setItem(key, value) { storage.setItem(key, value); },
    async removeItem(key) { storage.removeItem(key); },
    async flush() {
      if (fail)
        throw new Error('disk full');
    },
  }, 1000);
  await switchAccount('A');
  assert.equal(storage.getItem('books'), null);
  assert.equal(books.value.length, 1);
  books.value[0].books.push(item('second'));
  await switchAccount();
  assert.equal(books.value.length, 0);
  books.value.push({ ...shelf, id: 'guest' });
  await switchAccount('B', async () => false);
  assert.equal(books.value.length, 0);
  await switchAccount();
  await switchAccount('C', async () => true);
  assert.equal(books.value[0].id, 'guest');
  await switchAccount('A');
  assert.equal(books.value[0].books.length, 2);
  assert.equal(accountReady.value, true);
  const settings = useCloudSyncSettings();
  settings.bindUser('A');
  bindCloudSyncSession('A');
  let allowed = false;
  const pulls: SyncTypes[][] = [];
  const pushes: CloudSyncOp[][] = [];
  const engine = createSyncEngine({
    userInfo: { email: 'test@example.com' } as any,
    hasFeature: () => allowed,
    async syncChangesSilent(requests) {
      pulls.push(requests.map(r => r.type));
      return { results: requests.map(r => ({ type: r.type, cursor: '3', changes: [] })) };
    },
    async syncPatchSilent(ops) {
      pushes.push(ops);
      assert.equal(storage.getItem('user:A:books'), JSON.stringify(books.value));
      return { ok: true, applied: ops.length, skipped: 0 };
    },
  }, {
    getTypeData: t => t === type ? books.value : [],
    applyEntityChanges: async () => flushAccountData([type]),
    applyPatchConflicts: async () => {},
  });
  enqueueOp(op);
  assert.equal(await engine.syncNow(), false);
  assert.equal(peekPendingOps().length, 1);
  allowed = true;
  fail = true;
  assert.equal(await engine.syncNow(), false);
  assert.equal(settings.getCursor(type), undefined);
  assert.equal(pushes.length, 0);
  assert.ok(peekPendingOps().length);
  fail = false;
  assert.equal(await engine.syncNow(), true);
  assert.equal(settings.getCursor(type), '3');
  assert.equal(peekPendingOps().length, 0);
  settings.enableCloudSync = false;
  enqueueOp(op);
  assert.equal(peekPendingOps().length, 1);
  settings.enableCloudSync = true;
  const done = engine.syncCycle('dirty');
  engine.checkAndFlush();
  await done;
  await nextTick();
  assert.deepEqual(pulls.at(-2), [type]);
  assert.deepEqual(pulls.at(-1), settings.enabledTypes());
  engine.onSessionChanged();
  bindCloudSyncSession();
  await clearAccountData();
  assert.equal(books.value.length, 0);
  assert.equal(storage.getItem('guest:books'), null);
  assert.equal(storage.getItem('user:A:books'), null);
});
