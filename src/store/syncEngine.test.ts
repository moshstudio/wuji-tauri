import type { CloudSyncOp, SyncEntityChange } from '@wuji-tauri/sync';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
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

it('rechecks older cursors once without re-uploading old data as a first sync', async () => {
  const keys = syncSessionKeys('upgrade');
  const storage = createMemoryStorage({
    [keys.settings]: JSON.stringify({ initialSyncDone: { [type]: true }, enableCloudSync: false }),
    [keys.cursors]: JSON.stringify({ [type]: '10' }),
  });
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  setActivePinia(createPinia());
  const settings = useCloudSyncSettings();
  settings.bindUser('upgrade');
  assert.equal(settings.getCursor(type), undefined);
  assert.ok(settings.isInitialSyncDone(type));
  assert.equal(settings.enableCloudSync, false);
  settings.setCursor(type, '11');
  settings.markSyncSuccess(true);
  await nextTick();
  settings.bindUser('other');
  assert.equal(settings.lastCheckedAt, null);
  settings.bindUser('upgrade');
  assert.equal(settings.getCursor(type), '11');
  assert.ok(settings.lastCheckedAt);
});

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

it('serializes a book recheck after a foreground pull and honors enabled types', async () => {
  setActivePinia(createPinia());
  await switchAccount('reader');
  const settings = useCloudSyncSettings();
  settings.bindUser('reader');
  bindCloudSyncSession('reader');
  const pulls: SyncTypes[][] = [];
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const engine = createSyncEngine({
    userInfo: { email: 'reader@example.com' } as any,
    hasFeature: () => true,
    async syncChangesSilent(requests) {
      pulls.push(requests.map(r => r.type));
      if (pulls.length === 1)
        await slow;
      else
        assert.ok(requests.every(r => r.since === '1'));
      return { results: requests.map(r => ({ type: r.type, cursor: '1', changes: [] })) };
    },
    async syncPatchSilent() { throw new Error('unexpected upload'); },
  }, {
    getTypeData: () => [],
    applyEntityChanges: async () => {},
    applyPatchConflicts: async () => {},
  });
  engine.checkAndFlush();
  const recheck = engine.refreshProgress('book');
  await nextTick();
  assert.equal(pulls.length, 1);
  release();
  assert.equal(await recheck, true);
  assert.deepEqual(pulls[1].sort(), [SyncTypes.BookHistory, SyncTypes.BookShelf]);
  settings.setTypeEnabled(SyncTypes.BookHistory, false);
  await engine.refreshProgress('book');
  assert.deepEqual(pulls[2], [SyncTypes.BookShelf]);
  settings.setTypeEnabled(SyncTypes.BookShelf, false);
  assert.equal(await engine.refreshProgress('book'), false);
  assert.equal(pulls.length, 3);
  await engine.refreshProgress('comic');
  await engine.refreshProgress('video');
  assert.deepEqual(pulls[3].sort(), [SyncTypes.ComicHistory, SyncTypes.ComicShelf]);
  assert.deepEqual(pulls[4].sort(), [SyncTypes.VideoHistory, SyncTypes.VideoShelf]);
  engine.onSessionChanged();
  bindCloudSyncSession();
});

it('pushes the next chapter immediately even when the previous upload is still in flight', async () => {
  setActivePinia(createPinia());
  await switchAccount('desktop');
  useCloudSyncSettings().bindUser('desktop');
  bindCloudSyncSession('desktop');
  const uploaded: string[] = [];
  const engine = createSyncEngine({
    userInfo: { email: 'desktop@example.com' } as any,
    hasFeature: () => true,
    async syncChangesSilent(requests) {
      return { results: requests.map(r => ({ type: r.type, cursor: '1', changes: [] })) };
    },
    async syncPatchSilent(ops) {
      uploaded.push(String(ops[0].payload?.lastReadTime));
      if (uploaded.length === 1) {
        enqueueOp({ ...op, op: 'updateProgress', payload: { lastReadTime: 20 }, clientUpdatedAt: 20 });
        void engine.flushNow();
      }
      return { ok: true, applied: ops.length, skipped: 0 };
    },
  }, {
    getTypeData: () => [],
    applyEntityChanges: async () => {},
    applyPatchConflicts: async () => {},
  });
  enqueueOp({ ...op, op: 'updateProgress', payload: { lastReadTime: 10 } });
  await engine.flushNow();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(uploaded, ['10', '20']);
  assert.equal(peekPendingOps().length, 0);
  engine.onSessionChanged();
  bindCloudSyncSession();
});

it('batches history and shelf progress for 30s, handles direct conflicts, and pulls before retry or deletion', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  setActivePinia(createPinia());
  await switchAccount('progress');
  const settings = useCloudSyncSettings();
  settings.bindUser('progress');
  bindCloudSyncSession('progress');
  const history = SyncTypes.VideoHistory;
  const favorite = SyncTypes.VideoShelf;
  const batches: CloudSyncOp[][] = [];
  const calls: string[] = [];
  let fail = false;
  let conflict = false;
  const engine = createSyncEngine({
    userInfo: { email: 'video@example.com' } as any,
    hasFeature: () => true,
    async syncChangesSilent(requests) {
      calls.push('pull');
      return { results: requests.map(r => ({ type: r.type, cursor: '10', changes: [] })) };
    },
    async syncPatchSilent(ops) {
      calls.push('push');
      batches.push(ops);
      if (fail)
        return { ok: false };
      if (conflict) {
        const first = ops[0];
        return { ok: true, applied: 1, skipped: 1, conflicts: [{ ...first, mutationId: first.clientMutationId, serverUpdatedAt: 90 }] };
      }
      return { ok: true, applied: ops.length, skipped: 0 };
    },
  }, {
    getTypeData: () => [],
    applyEntityChanges: async () => {},
    applyPatchConflicts: async (conflicts) => {
      if (conflicts.length) {
        assert.equal(conflicts[0].serverUpdatedAt, 90);
        assert.equal(peekPendingOps().length, 2);
        calls.push('conflict');
      }
    },
  });
  t.after(() => {
    engine.onSessionChanged();
    bindCloudSyncSession();
  });
  function update(position: number) {
    const payload = { video: { id: 'film' }, lastWatchPosition: position };
    enqueueOp({ type: favorite, op: 'updateProgress', entityId: 'film', parentId: 's', payload, clientUpdatedAt: position });
    enqueueOp({ type: history, op: 'upsertItem', entityId: 'film', payload, clientUpdatedAt: position });
  }
  update(1);
  await engine.flushNow();
  assert.deepEqual(calls.splice(0), ['pull', 'push']);
  for (let time = 5; time <= 30; time += 5) {
    update(time);
    t.mock.timers.tick(4999);
    await setImmediate();
    assert.equal(calls.length, 0);
    t.mock.timers.tick(1);
  }
  await setImmediate();
  assert.deepEqual(calls.splice(0), ['push']);
  assert.equal(settings.lastCheckedAt, null);
  assert.deepEqual(batches[1].map(o => o.payload?.lastWatchPosition), [30, 30]);
  conflict = true;
  update(35);
  await engine.flushNow();
  assert.deepEqual(calls.splice(0), ['push', 'conflict']);
  assert.equal(peekPendingOps().length, 0);
  assert.equal(settings.getCursor(history), '10');
  conflict = false;
  fail = true;
  update(40);
  await engine.flushNow();
  assert.equal(peekPendingOps().length, 2);
  fail = false;
  t.mock.timers.tick(5000);
  await setImmediate();
  assert.deepEqual(calls.splice(0), ['push', 'pull', 'push']);
  assert.equal(batches.at(-1)?.[0].clientMutationId, batches.at(-2)?.[0].clientMutationId);
  update(45);
  enqueueOp({ type: history, op: 'removeItem', entityId: 'film', clientUpdatedAt: 50 });
  t.mock.timers.tick(2000);
  await setImmediate();
  assert.deepEqual(calls.splice(0), ['pull', 'push']);
  assert.equal(peekPendingOps().length, 0);
});

it('acknowledges only committed chunks and retries the remaining rows with their original IDs', async () => {
  setActivePinia(createPinia());
  await switchAccount('chunks');
  const settings = useCloudSyncSettings();
  settings.bindUser('chunks');
  bindCloudSyncSession('chunks');
  const sent: string[][] = [];
  const engine = createSyncEngine({
    userInfo: { email: 'chunks@example.com' } as any,
    hasFeature: () => true,
    async syncChangesSilent(requests) {
      return { results: requests.map(r => ({ type: r.type, cursor: '1', changes: [] })) };
    },
    async syncPatchSilent(rows) {
      sent.push(rows.map(row => row.clientMutationId!));
      if (sent.length === 2)
        return { ok: false };
      return { ok: true, applied: rows.length, skipped: 0 };
    },
  }, {
    getTypeData: () => [],
    applyEntityChanges: async () => {},
    applyPatchConflicts: async () => {},
  });
  for (let i = 0; i < 205; i++)
    enqueueOp({ ...op, entityId: String(i) });
  assert.equal(await engine.syncNow(), false);
  assert.equal(peekPendingOps().length, 105);
  assert.equal(await engine.syncNow(), true);
  assert.deepEqual(sent.map(batch => batch.length), [100, 100, 100, 5]);
  assert.deepEqual(sent[1], sent[2]);
  assert.equal(peekPendingOps().length, 0);
  engine.onSessionChanged();
  bindCloudSyncSession();
});

it('does not bootstrap local rows from a partial first download', async () => {
  setActivePinia(createPinia());
  await switchAccount('paged');
  const settings = useCloudSyncSettings();
  settings.bindUser('paged');
  bindCloudSyncSession('paged');
  const engine = createSyncEngine({
    userInfo: { email: 'paged@example.com' } as any,
    hasFeature: () => true,
    async syncChangesSilent(requests, after) {
      if (after)
        return false;
      return {
        next: { type, version: 2, id: 'a'.repeat(24) },
        results: requests.map(r => ({ type: r.type, cursor: '2', changes: r.type === type ? [deleted] : [] })),
      };
    },
    async syncPatchSilent() { throw new Error('incomplete download'); },
  }, {
    getTypeData: t => t === type ? [shelf] : [],
    applyEntityChanges: async () => { throw new Error('incomplete download'); },
    applyPatchConflicts: async () => {},
  });
  assert.equal(await engine.syncNow(), false);
  assert.equal(settings.getCursor(type), undefined);
  assert.equal(peekPendingOps().length, 0);
  engine.onSessionChanged();
  bindCloudSyncSession();
});

it('keeps an oversized entry pending without blocking subsequent progress or its smaller replacement', async () => {
  setActivePinia(createPinia());
  await switchAccount('size');
  useCloudSyncSettings().bindUser('size');
  bindCloudSyncSession('size');
  const sent: string[] = [];
  const engine = createSyncEngine({
    userInfo: { email: 'size@example.com' } as any,
    hasFeature: () => true,
    async syncChangesSilent(requests) {
      return { results: requests.map(r => ({ type: r.type, cursor: '1', changes: [] })) };
    },
    async syncPatchSilent(rows) {
      sent.push(...rows.map(row => row.entityId));
      return { ok: true, applied: rows.length, skipped: 0 };
    },
  }, {
    getTypeData: () => [],
    applyEntityChanges: async () => {},
    applyPatchConflicts: async () => {},
  });
  enqueueOp({ ...op, payload: { text: 'x'.repeat(12 * 1024 * 1024) } });
  enqueueOp({ ...op, entityId: 'small' });
  assert.equal(await engine.syncNow(), false);
  assert.match(engine.statusDetail.value, /12 MB/);
  assert.deepEqual(sent, ['small']);
  assert.equal(peekPendingOps().length, 1);
  enqueueOp({ ...op, entityId: 'other', op: 'updateProgress' });
  await engine.flushNow();
  assert.deepEqual(sent, ['small', 'other']);
  enqueueOp({ ...op, clientUpdatedAt: 20, payload: { text: 'short' } });
  assert.equal(await engine.syncNow(), true);
  assert.deepEqual(sent, ['small', 'other', op.entityId]);
  assert.equal(peekPendingOps().length, 0);
  engine.onSessionChanged();
  bindCloudSyncSession();
});
