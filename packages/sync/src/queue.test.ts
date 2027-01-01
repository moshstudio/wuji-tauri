import type { PendingQueue } from './queue';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { resetEntityTsForTests } from './clock';
import { createPendingQueue, resolvePatchReceipt } from './queue';
import { createMemoryStorage, LEGACY_PENDING_KEY, syncSessionKeys } from './session';
import { SyncTypes } from './types';

function makeQueue(opts?: {
  userId?: string;
  canEnqueue?: () => boolean;
  isTypeEnabled?: (type: SyncTypes) => boolean;
  storage?: ReturnType<typeof createMemoryStorage>;
}) {
  const storage = opts?.storage || createMemoryStorage();
  const userId = opts?.userId ?? 'user-a';
  const queue = createPendingQueue({
    storage,
    randomId: () => `id_${Math.random().toString(36).slice(2, 8)}`,
    getDeviceId: () => 'dev-test',
    userId: () => userId,
    canEnqueue: opts?.canEnqueue ?? (() => true),
    isTypeEnabled: opts?.isTypeEnabled,
  });
  queue.bindUser(userId);
  return { queue, storage, userId };
}

describe('pending queue', () => {
  let queue: PendingQueue;

  beforeEach(() => {
    resetEntityTsForTests();
    queue = makeQueue().queue;
  });

  it('drops only replaced snapshot IDs, including after a restart', () => {
    const { queue, storage, userId } = makeQueue();
    const op = { type: SyncTypes.BookShelf, op: 'removeItem' as const, entityId: 'book', clientUpdatedAt: 10 };
    queue.enqueueOp(op);
    queue.enqueueOp({ ...op, entityId: 'new' });
    queue.enqueueOp({ ...op, type: SyncTypes.PhotoShelf, entityId: 'photo' });
    const before = queue.snapshotPendingOps();
    queue.enqueueOp({ ...op, entityId: 'new', clientUpdatedAt: 20 });
    queue.discardReplacedOps(before, new Set([SyncTypes.BookShelf]));
    const restored = makeQueue({ storage, userId }).queue.peekPendingOps();
    assert.deepEqual(restored.map(o => o.entityId).sort(), ['new', 'photo']);
    assert.equal(restored.find(o => o.entityId === 'new')?.clientUpdatedAt, 20);
  });

  it('retains the old queue if replacement could not be persisted', () => {
    const { queue, storage } = makeQueue();
    queue.enqueueOp({ type: SyncTypes.BookShelf, op: 'removeItem', entityId: 'book', clientUpdatedAt: 10 });
    storage.removeItem = () => {};
    assert.throws(() => queue.discardReplacedOps(queue.snapshotPendingOps(), new Set([SyncTypes.BookShelf])));
    assert.equal(queue.peekPendingOps().length, 1);
  });

  it('enqueues and merges same-key ops', () => {
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'updateProgress',
      entityId: 'b1',
      parentId: 's1',
      payload: { lastReadTime: 1 },
      clientUpdatedAt: 1,
    });
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'updateProgress',
      entityId: 'b1',
      parentId: 's1',
      payload: { lastReadTime: 2 },
      clientUpdatedAt: 2,
    });
    const ops = queue.peekPendingOps();
    assert.equal(ops.length, 1);
    assert.equal(ops[0].payload?.lastReadTime, 2);
  });

  it('removeItem drops upsert/progress for same item', () => {
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'upsertItem',
      entityId: 'b1',
      parentId: 's1',
      payload: {},
      clientUpdatedAt: 1,
    });
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'removeItem',
      entityId: 'b1',
      parentId: 's1',
      clientUpdatedAt: 2,
    });
    const ops = queue.peekPendingOps();
    assert.equal(ops.length, 1);
    assert.equal(ops[0].op, 'removeItem');
  });

  it('pendingHasStructure detects non-progress ops', () => {
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'updateProgress',
      entityId: 'b1',
      parentId: 's1',
      clientUpdatedAt: 1,
    });
    assert.equal(queue.pendingHasStructure(), false);
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'upsertItem',
      entityId: 'b2',
      parentId: 's1',
      clientUpdatedAt: 2,
    });
    assert.equal(queue.pendingHasStructure(), true);
  });

  it('snapshot does not clear the queue', () => {
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'upsertShelf',
      entityId: 's1',
      clientUpdatedAt: 1,
    });
    const snap = queue.snapshotPendingOps();
    assert.equal(snap.length, 1);
    assert.equal(queue.hasPendingOps(), true);
  });

  it('acks only matching mutationIds', () => {
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'upsertShelf',
      entityId: 's1',
      clientUpdatedAt: 1,
      clientMutationId: 'keep-me',
    });
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'upsertShelf',
      entityId: 's2',
      clientUpdatedAt: 1,
      clientMutationId: 'drop-me',
    });
    queue.ackMutationIds(['drop-me']);
    const left = queue.peekPendingOps();
    assert.equal(left.length, 1);
    assert.equal(left[0].entityId, 's1');
  });

  it('assigns clientMutationId and deviceId on enqueue', () => {
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'upsertShelf',
      entityId: 's1',
      clientUpdatedAt: 1,
    });
    const ops = queue.peekPendingOps();
    assert.ok(ops[0].clientMutationId);
    assert.notEqual(ops[0].clientMutationId, '');
    assert.equal(ops[0].deviceId, 'dev-test');
  });

  it('merges subscribe flags into prior content upsert without dropping content intent', () => {
    queue.enqueueOp({
      type: SyncTypes.SubscribeSource,
      op: 'upsertSubscribe',
      entityId: 's1',
      payload: {
        detail: { id: 's1', version: 2, urls: [{ id: 'a', code: 'v2' }] },
        _sync: { intent: 'content', contentUpdatedAt: 1 },
      },
      clientUpdatedAt: 1,
    });
    queue.enqueueOp({
      type: SyncTypes.SubscribeSource,
      op: 'upsertSubscribe',
      entityId: 's1',
      payload: {
        detail: { id: 's1', version: 2, urls: [{ id: 'a', code: 'v2' }] },
        disable: true,
        _sync: {
          intent: 'flags',
          flagItems: [{ id: 'a', disable: true }],
          flagsUpdatedAt: 2,
        },
      },
      clientUpdatedAt: 2,
    });
    const ops = queue.peekPendingOps();
    assert.equal(ops.length, 1);
    assert.equal((ops[0].payload as any)._sync.intent, 'content');
    assert.equal((ops[0].payload as any)._sync.flagItems[0].id, 'a');
  });

  it('restorePendingOps keeps the newer clientUpdatedAt', () => {
    queue.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'updateProgress',
      entityId: 'b1',
      parentId: 's1',
      payload: { lastReadTime: 2 },
      clientUpdatedAt: 2,
    });
    queue.restorePendingOps([
      {
        type: SyncTypes.BookShelf,
        op: 'updateProgress',
        entityId: 'b1',
        parentId: 's1',
        payload: { lastReadTime: 1 },
        clientUpdatedAt: 1,
      },
    ]);
    assert.equal(queue.peekPendingOps()[0].payload?.lastReadTime, 2);
  });

  it('rehydrates pending ops from storage after a restart', () => {
    const storage = createMemoryStorage();
    const first = makeQueue({ storage, userId: 'user-a' }).queue;
    first.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'upsertItem',
      entityId: 'b1',
      parentId: 's1',
      payload: { lastReadTime: 3 },
      clientUpdatedAt: 3,
    });
    const second = makeQueue({ storage, userId: 'user-a' }).queue;
    assert.equal(second.hasPendingOps(), true);
    assert.equal(second.peekPendingOps()[0].entityId, 'b1');
  });

  it('does not enqueue when type is disabled', () => {
    const { queue: q } = makeQueue({
      isTypeEnabled: type => type !== SyncTypes.BookShelf,
    });
    q.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'upsertShelf',
      entityId: 's1',
      clientUpdatedAt: 1,
    });
    assert.equal(q.hasPendingOps(), false);
  });

  it('does not enqueue when canEnqueue is false', () => {
    const { queue: q } = makeQueue({ canEnqueue: () => false });
    q.enqueueOp({
      type: SyncTypes.BookShelf,
      op: 'upsertShelf',
      entityId: 's1',
      clientUpdatedAt: 1,
    });
    assert.equal(q.peekPendingOps().length, 0);
  });

  it('migrates legacy global pending into the first user key', () => {
    const storage = createMemoryStorage({
      [LEGACY_PENDING_KEY]: JSON.stringify([
        {
          type: SyncTypes.BookShelf,
          op: 'upsertShelf',
          entityId: 'legacy',
          clientUpdatedAt: 1,
        },
      ]),
    });
    const { queue: q } = makeQueue({ storage, userId: 'user-a' });
    assert.equal(q.peekPendingOps()[0].entityId, 'legacy');
    const mutationId = q.peekPendingOps()[0].clientMutationId;
    assert.ok(mutationId);
    assert.equal(makeQueue({ storage }).queue.peekPendingOps()[0].clientMutationId, mutationId);
    assert.equal(storage.getItem(LEGACY_PENDING_KEY), null);
    assert.ok(storage.getItem(syncSessionKeys('user-a').pending));
  });
});

it('persists a nested history batch once and restores all mutations', () => {
  const storage = createMemoryStorage();
  const save = storage.setItem.bind(storage);
  let writes = 0;
  let dirty = 0;
  const queue = createPendingQueue({
    storage,
    getDeviceId: () => 'test-device',
    randomId: () => 'test-id',
    onDirty: () => dirty++,
  });
  queue.bindUser('user-a');
  storage.setItem = (key, value) => {
    writes++;
    save(key, value);
  };
  queue.batchEnqueue(() => {
    for (let i = 0; i < 500; i++) {
      queue.batchEnqueue(() => queue.enqueueOp({
        type: SyncTypes.BookHistory,
        op: 'upsertItem',
        entityId: String(i),
        clientUpdatedAt: i + 1,
      }));
    }
  });
  assert.equal(writes, 1);
  assert.equal(dirty, 1);
  assert.equal(makeQueue({ storage }).queue.peekPendingOps().length, 500);
});

describe('patch acknowledgements', () => {
  const op = {
    type: SyncTypes.BookShelf,
    op: 'upsertItem' as const,
    entityId: 'book',
    parentId: 'shelf',
    clientUpdatedAt: 1,
    clientMutationId: 'first',
  };

  it('keeps the original operation for retry after incomplete or unrelated responses', () => {
    const ack = { applied: 1, skipped: 0 };
    for (const result of [
      {},
      { applied: 0, skipped: 0 },
      { ...ack, appliedMutationIds: ['other'] },
      { ...ack, appliedMutationIds: [] },
      { applied: 0, skipped: 1 },
      { applied: 0, skipped: 1, conflicts: [{ ...op, deleted: true, mutationId: 'other' }] },
    ]) {
      assert.equal(resolvePatchReceipt([op], result), undefined);
    }
  });

  it('accepts legacy counts only when every skipped item has a matching conflict', () => {
    const conflict = { ...op, deleted: true, serverUpdatedAt: 2 };
    const applied = { ...op, entityId: 'other', clientMutationId: 'second' };
    const result = { applied: 1, skipped: 1, conflicts: [conflict] };
    const batch = [op, applied];
    assert.equal(resolvePatchReceipt(batch, result)?.ids.size, 2);
    assert.equal(resolvePatchReceipt(batch, { ...result, appliedMutationIds: ['first'] }), undefined);
    assert.equal(resolvePatchReceipt(batch, { ...result, appliedMutationIds: ['second'] })?.ids.size, 2);
  });

  it('does not clear a newer edit when the previous request settles', () => {
    const { queue } = makeQueue();
    queue.enqueueOp(op);
    const sent = queue.snapshotPendingOps();
    queue.enqueueOp({ ...op, clientUpdatedAt: 2, clientMutationId: 'new' });
    const ack = resolvePatchReceipt(sent, { applied: 1, skipped: 0, appliedMutationIds: ['first'] });
    assert.ok(ack);
    queue.ackMutationIds([...ack.ids]);
    assert.equal(queue.peekPendingOps()[0].clientMutationId, 'new');
  });
});
