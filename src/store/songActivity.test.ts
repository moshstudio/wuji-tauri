import assert from 'node:assert/strict';
import { it } from 'node:test';
import { applyEntityChangesToData, createMemoryStorage, isStructureOp, missingLocalOps, SyncTypes as T } from '@wuji-tauri/sync';
import { createPinia, setActivePinia } from 'pinia';
import { mapShelfData } from '@/utils/shelfIdentity';
import { songResumePlan } from '@/utils/songResume';
import { switchAccount } from './accountData';
import { bindCloudSyncSession, peekPendingOps } from './cloudSyncOps';
import { useSongActivity } from './songActivity';
import { createKVStore } from './utils';

it('keeps music per account, reuses the queue, and transmits progress without playback secrets', async () => {
  Object.defineProperty(globalThis, 'localStorage', { value: createMemoryStorage(), configurable: true });
  setActivePinia(createPinia());
  const data = new Map<string, string>();
  const { storage } = createKVStore('songActivity');
  storage.getItem = async key => data.get(key) ?? null;
  storage.setItem = async (key, value) => {
    data.set(key, value);
  };
  storage.flush = async () => {};
  const activity = useSongActivity();
  await switchAccount('one');
  bindCloudSyncSession('one');
  const song = { id: '1', sourceId: 'a', name: 'First', playUrl: 'private', playHeaders: { token: 'private' }, picUrl: 'blob:private', lyric: 'private' };
  const other = { id: '1', sourceId: 'b', name: 'Second' };
  const list = [other, song];
  activity.record(song, list, 0, true);
  const queued = () => peekPendingOps().find(op => op.type === T.SongQueue);
  const queueId = queued()?.clientMutationId;
  assert.ok(queueId);
  activity.record(song, list, 92.5);
  assert.equal(queued()?.clientMutationId, queueId);
  assert.equal(peekPendingOps().length, 3);
  assert.ok(!JSON.stringify(peekPendingOps()).includes('private'));
  for (const op of peekPendingOps()) {
    assert.equal(isStructureOp(op.op, op.type), false);
    const pulled = applyEntityChangesToData(op.type, [], [{ ...op, kind: 'item', deleted: false }]).data;
    const boot = missingLocalOps(op.type, pulled, [], []);
    assert.equal(boot[0].entityId, op.entityId);
    if (op.type === T.SongHistory)
      assert.equal(mapShelfData(op.type, pulled, false)[0].song.id, '1');
  }
  const plan = songResumePlan(activity.progress[0], activity.queue[0]);
  assert.equal(plan?.position, 92.5);
  assert.deepEqual(plan?.songs.map(item => item.sourceId), ['b', 'a']);
  const restored = [...list];
  activity.resumeQueue(restored, activity.queue[0].session.queueId);
  activity.record(other, restored, 3, true);
  assert.equal(queued()?.clientMutationId, queueId);
  assert.equal(activity.history.length, 2);
  activity.clearHistory('1', 'a');
  assert.equal(activity.history[0].song.sourceId, 'b');
  assert.ok(peekPendingOps().some(op => op.type === T.SongHistory && op.op === 'removeItem' && op.entityId === '["a","1"]'));
  await switchAccount('two');
  assert.deepEqual([activity.history, activity.queue, activity.progress], [[], [], []]);
  await switchAccount('one');
  assert.equal(activity.progress[0].session.position, 3);
  assert.equal(activity.queue[0].session.songs.length, 2);
});
