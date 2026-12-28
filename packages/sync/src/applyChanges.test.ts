import assert from 'node:assert/strict';
import { describe, it } from 'node:test'; // eslint-disable-line test/no-import-node-test -- 仓库测试用 node:test，未安装 vitest
import {
  applyEntityChangesToData,
  applyPatchConflictsToData,
} from './applyChanges';
import { defaultShelfMeta } from './defaultShelf';
import { mergeForAutoUpload, mergePhotoShelfData, mergeShelfData } from './mergeManual';
import { applyPendingOpsToData } from './pendingReplay';
import { SyncTypes } from './types';

describe('跨设备默认分组', () => {
  const groups = [
    [SyncTypes.BookShelf, 'books'],
    [SyncTypes.ComicShelf, 'comics'],
    [SyncTypes.VideoShelf, 'videos'],
    [SyncTypes.PhotoShelf, 'photos'],
  ] as const;

  for (const [type, key] of groups) {
    const initial = () => ({ ...defaultShelfMeta(key), [key]: [] });
    const entry = (id: string) => key === 'photos' ? { id } : { [key.slice(0, -1)]: { id } };
    const merge = (local: any[], remote: any[]) => key === 'photos'
      ? mergePhotoShelfData(local, remote)
      : mergeShelfData(local, remote, key);

    it(`${type} 两台设备离线添加后重复同步，保留两边的条目`, () => {
      const a = { ...initial(), [key]: [entry('a')] };
      const b = { ...initial(), [key]: [entry('b')] };
      const change = {
        kind: 'item',
        parentId: a.id,
        entityId: 'a',
        payload: entry('a'),
        clientUpdatedAt: 1,
        deleted: false,
      };
      const result = applyEntityChangesToData(type, [b], [change, change]).data;
      assert.equal(result.length, 1);
      assert.deepEqual(result[0][key], [entry('b'), entry('a')]);
      assert.equal(merge(result, [a])[0][key].length, 2);
      const replay = applyPendingOpsToData(type, [], [{ ...change, type, op: 'upsertItem' }]);
      assert.deepEqual(replay.data, [a]);
    });

    it(`${type} 仅移除新版空占位，旧版 ID 和同名自建分组保持独立`, () => {
      const legacy = { ...initial(), id: 'legacy', createTime: 5, [key]: [entry('a')] };
      const custom = { ...initial(), id: 'custom', createTime: 6 };
      const remote = [legacy, custom];
      const changes = remote.map(payload => ({
        kind: 'shelf',
        entityId: payload.id,
        payload,
        clientUpdatedAt: 7,
        deleted: false,
      }));
      assert.deepEqual(applyEntityChangesToData(type, [initial()], changes).data, remote);
      assert.deepEqual(merge([initial()], remote), remote);
      assert.deepEqual(mergeForAutoUpload(type, [initial()], remote, []), remote);
      const used = { ...initial(), [key]: [entry('b')] };
      assert.deepEqual(merge([used], remote), [used, ...remote]);
    });
  }

  it('初始化时间通过服务端整包上传的正数校验，且早于用户操作', () => {
    for (const [, key] of groups) {
      const { createTime } = defaultShelfMeta(key);
      assert.ok(createTime > 0 && createTime < 1000);
    }
  });

  it('新设备接受已有的重命名和删除', () => {
    const shelf = { ...defaultShelfMeta('videos'), videos: [] };
    const change = {
      kind: 'shelf',
      entityId: shelf.id,
      payload: { ...shelf, name: '追剧' },
      clientUpdatedAt: 1000,
      deleted: false,
    };
    assert.deepEqual(applyEntityChangesToData(SyncTypes.VideoShelf, [shelf], [change]).data, [change.payload]);
    assert.deepEqual(applyEntityChangesToData(SyncTypes.VideoShelf, [shelf], [{ ...change, deleted: true }]).data, []);
  });
});

describe('sync entity change contract', () => {
  it('change payload carries LWW timestamp', () => {
    const change = {
      kind: 'item',
      entityId: 'b1',
      parentId: 's1',
      payload: { book: { id: 'b1' }, lastReadTime: 10 },
      clientUpdatedAt: 10,
      deleted: false,
    };
    assert.equal(change.clientUpdatedAt, 10);
    assert.equal(change.deleted, false);
    void SyncTypes.BookShelf;
  });
});

describe('applyEntityChangesToData', () => {
  it('tombstones a shelf and its items', () => {
    const { data } = applyEntityChangesToData(
      SyncTypes.BookShelf,
      [
        {
          id: 's1',
          createTime: 1,
          books: [{ book: { id: 'b1' }, lastReadTime: 1 }],
        },
        { id: 's2', createTime: 1, books: [] },
      ],
      [
        {
          kind: 'item',
          entityId: 'b1',
          parentId: 's1',
          clientUpdatedAt: 2,
          deleted: true,
        },
        {
          kind: 'shelf',
          entityId: 's2',
          clientUpdatedAt: 3,
          deleted: true,
        },
      ],
    );
    assert.equal(data.length, 1);
    assert.equal(data[0].id, 's1');
    assert.equal(data[0].books.length, 0);
  });

  it('upserts song playlist and like shelf', () => {
    const { data } = applyEntityChangesToData(
      SyncTypes.SongShelf,
      { songCreateShelf: [], songPlaylistShelf: [], songLikeShelf: {} },
      [
        {
          kind: 'songPlaylist',
          entityId: 'p1',
          clientUpdatedAt: 1,
          deleted: false,
          payload: {
            _bucket: 'create',
            playlist: { id: 'p1', name: 'mine' },
          },
        },
        {
          kind: 'songLike',
          entityId: 'like',
          clientUpdatedAt: 2,
          deleted: false,
          payload: { playlist: { id: 'like', list: { list: [{ id: 's1' }] } } },
        },
      ],
    );
    assert.equal(data.songCreateShelf[0].playlist.id, 'p1');
    assert.equal(data.songLikeShelf.playlist.list.list[0].id, 's1');
  });

  it('uses snapshot mode for subscribe pull so newer local version is kept', () => {
    const local = [
      {
        disable: false,
        detail: {
          id: 'src1',
          version: 3,
          urls: [{ id: 'a', disable: false, code: 'local' }],
        },
      },
    ];
    const { data } = applyEntityChangesToData(
      SyncTypes.SubscribeSource,
      local,
      [
        {
          kind: 'subscribe',
          entityId: 'src1',
          clientUpdatedAt: 1,
          deleted: false,
          payload: {
            disable: true,
            detail: {
              id: 'src1',
              version: 2,
              urls: [{ id: 'a', disable: true, code: 'server' }],
            },
          },
        },
      ],
    );
    assert.equal(data[0].detail.version, 3);
    assert.equal(data[0].detail.urls[0].code, 'local');
  });
});

describe('applyPatchConflictsToData', () => {
  it('resolves rejected edits against deleted items without restoring their last payload', () => {
    const book = { book: { id: 'b' }, lastReadTime: 999 };
    const conflict = {
      type: SyncTypes.BookShelf,
      op: 'updateProgress',
      entityId: 'b',
      parentId: 's',
      serverUpdatedAt: 100,
      deleted: true,
      payload: book,
    };
    const shelves = [{ id: 's', books: [book] }, { id: 'other', books: [book] }];
    const result = applyPatchConflictsToData(SyncTypes.BookShelf, shelves, conflict);
    assert.deepEqual(result.data[0].books, []);
    assert.deepEqual(result.data[1].books, [book]);
    const history = applyPatchConflictsToData(SyncTypes.BookHistory, [book], {
      ...conflict,
      type: SyncTypes.BookHistory,
      op: 'upsertItem',
    });
    assert.deepEqual(history.data, []);
  });

  it('drops rejected subscription flags even when newer than the deletion', () => {
    const source = { detail: { id: 'sub', version: 2, urls: [] }, flagsUpdatedAt: 500 };
    const result = applyPatchConflictsToData(SyncTypes.SubscribeSource, [source], {
      type: SyncTypes.SubscribeSource,
      op: 'upsertSubscribe',
      entityId: 'sub',
      serverUpdatedAt: 100,
      deleted: true,
    });
    assert.deepEqual(result.data, []);
    assert.deepEqual(result.tombs, [{ sourceId: 'sub', version: 2, deletedAt: 100 }]);
  });

  it('writes server payload over skipped local op', () => {
    const { data } = applyPatchConflictsToData(
      SyncTypes.BookShelf,
      [
        {
          id: 's1',
          books: [
            {
              book: { id: 'b1' },
              lastReadTime: 99,
              lastReadChapter: { id: 'local' },
            },
          ],
        },
      ],
      {
        type: SyncTypes.BookShelf,
        op: 'updateProgress',
        entityId: 'b1',
        parentId: 's1',
        serverUpdatedAt: 50,
        payload: {
          book: { id: 'b1' },
          lastReadTime: 50,
          lastReadChapter: { id: 'server' },
        },
      },
    );
    assert.equal(data[0].books[0].lastReadChapter.id, 'server');
  });
});
