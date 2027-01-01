import type { CloudSyncOp, SyncPageToken } from './types';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { it } from 'node:test';
import { PATCH_TARGET_BYTES, patchBatches, readSyncPages } from './transport';
import { SyncTypes } from './types';

const type = SyncTypes.BookShelf;
const op: CloudSyncOp = { type, entityId: 'chapter', op: 'upsertItem', clientUpdatedAt: 1 };

it('respects UTF-8 batch sizes, order, large single entries and the operation cap', () => {
  const item = { ...op, payload: { title: '中'.repeat(100000) } };
  const large = { ...op, payload: { title: '中'.repeat(200000) } };
  const ops = [...Array.from({ length: 101 }, () => op), item, item, large, op];
  const batches = [...patchBatches(ops)];
  assert.deepEqual(batches.map(b => b.ops.length), [100, 2, 1, 1, 1]);
  assert.deepEqual(batches.flatMap(b => b.ops), ops);
  for (const batch of batches) {
    assert.equal(Buffer.byteLength(JSON.stringify(batch.ops)), batch.bytes);
    assert.ok(batch.bytes <= PATCH_TARGET_BYTES || batch.ops.length === 1);
  }
});

it('collects every page before exposing cursors and accepts legacy responses', async () => {
  const next = { type, version: 8, id: 'a'.repeat(24) };
  const page = (id: string, cursor: string, next?: SyncPageToken) => ({
    next,
    results: [
      { type, cursor, changes: [{ kind: 'item', entityId: id, clientUpdatedAt: 8, deleted: true }] },
      { type: SyncTypes.VideoShelf, cursor: id === '1' ? '5' : '0', changes: [] },
    ],
  });
  const types = [type, SyncTypes.VideoShelf];
  const result = await readSyncPages(types, async token => token ? page('2', '8') : page('1', '8', next));
  assert.ok(result);
  assert.deepEqual(result.results[0].changes.map(c => c.entityId), ['1', '2']);
  assert.equal(result.results[1].cursor, '5');
  assert.equal(await readSyncPages(types, async token => token ? false : page('1', '8', next)), false);
  assert.equal(await readSyncPages(types, async () => page('1', '8', next)), false);
  assert.ok(await readSyncPages(types, async () => page('1', '8')));
});
