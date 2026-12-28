import assert from 'node:assert/strict';
import { describe, it } from 'node:test'; // eslint-disable-line test/no-import-node-test -- 仓库测试用 node:test，未安装 vitest
import {
  mergeForAutoUpload,
  mergeShelfData,
  mergeSubscribeSourceData,
} from './mergeManual';
import { SyncTypes } from './types';

describe('mergeSubscribeSourceData (manual download)', () => {
  it('unions urls and prefers server source meta', () => {
    const local = [
      {
        detail: {
          id: 's1',
          name: 'local',
          urls: [{ id: 'u1', name: 'a' }],
        },
      },
    ];
    const server = [
      {
        detail: {
          id: 's1',
          name: 'server',
          urls: [{ id: 'u2', name: 'b' }],
        },
      },
    ];
    const merged = mergeSubscribeSourceData(local as any, server as any);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].detail.name, 'server');
    assert.equal(merged[0].detail.urls.length, 2);
  });
});

describe('mergeShelfData (manual download)', () => {
  it('keeps the most recent reading progress when merging manually', () => {
    const local = [
      {
        id: 'shelf1',
        books: [{ book: { id: 'b1', title: 'L' }, lastReadTime: 10 }],
      },
    ];
    const server = [
      {
        id: 'shelf1',
        books: [{ book: { id: 'b1', title: 'S' }, lastReadTime: 5 }],
      },
    ];
    const merged = mergeShelfData(local as any, server as any, 'books');
    assert.equal(merged[0].books[0].book.title, 'L');
    assert.equal(mergeShelfData(server, local, 'books')[0].books[0].book.title, 'L');
  });

  it('preserves a recent reread and items unique to either device', () => {
    const local = [{ id: 's', books: [
      { book: { id: 'A' } },
      { book: { id: 'C' }, lastReadChapter: { id: '2' }, lastReadTime: 30 },
    ] }];
    const remote = [{ id: 's', books: [
      { book: { id: 'B' } },
      { book: { id: 'C' }, lastReadChapter: { id: '5' }, lastReadTime: 5 },
    ] }];
    const result = mergeShelfData(local, remote, 'books')[0].books;
    assert.deepEqual(result.map((item: any) => item.book.id).sort(), ['A', 'B', 'C']);
    assert.equal(result.find((item: any) => item.book.id === 'C').lastReadChapter.id, '2');
    assert.equal(remote[0].books.length, 2);
  });

  it('uses the latest position for video and comics and keeps local ties', () => {
    for (const key of ['videos', 'comics'] as const) {
      const shelf = (time: number, position: number) => [{
        id: 's',
        [key]: [{ [key.slice(0, -1)]: { id: 'v' }, lastReadTime: time, position }],
      }];
      assert.equal(mergeShelfData(shelf(1, 70), shelf(5, 10), key)[0][key][0].position, 10);
      assert.equal(mergeShelfData(shelf(5, 70), shelf(5, 10), key)[0][key][0].position, 70);
    }
  });
});

describe('mergeForAutoUpload', () => {
  it('keeps server-only and local-only books', () => {
    const server = [
      {
        id: 'shelf1',
        books: [{ book: { id: 'b1' }, lastReadTime: 1 }],
      },
    ];
    const local = [
      {
        id: 'shelf1',
        books: [{ book: { id: 'b2' }, lastReadTime: 2 }],
      },
    ];
    const merged = mergeForAutoUpload(
      SyncTypes.BookShelf,
      local,
      server,
      [],
    );
    const ids = merged[0].books.map((b: any) => b.book.id).sort();
    assert.deepEqual(ids, ['b1', 'b2']);
  });

  it('uses lastReadTime LWW for same book', () => {
    const server = [
      {
        id: 'shelf1',
        books: [
          {
            book: { id: 'b1', title: 'old' },
            lastReadTime: 100,
            lastReadChapter: { id: 'c1' },
          },
        ],
      },
    ];
    const local = [
      {
        id: 'shelf1',
        books: [
          {
            book: { id: 'b1', title: 'new' },
            lastReadTime: 200,
            lastReadChapter: { id: 'c2' },
          },
        ],
      },
    ];
    const merged = mergeForAutoUpload(
      SyncTypes.BookShelf,
      local,
      server,
      [],
    );
    assert.equal(merged[0].books[0].lastReadChapter.id, 'c2');
    assert.equal(merged[0].books[0].book.title, 'new');
  });

  it('applies item tombstones', () => {
    const server = [
      {
        id: 'shelf1',
        books: [
          { book: { id: 'b1' }, lastReadTime: 1 },
          { book: { id: 'b2' }, lastReadTime: 1 },
        ],
      },
    ];
    const local = [
      {
        id: 'shelf1',
        books: [{ book: { id: 'b1' }, lastReadTime: 2 }],
      },
    ];
    const merged = mergeForAutoUpload(SyncTypes.BookShelf, local, server, [
      {
        type: SyncTypes.BookShelf,
        kind: 'item',
        shelfId: 'shelf1',
        itemId: 'b2',
      },
    ]);
    assert.deepEqual(
      merged[0].books.map((b: any) => b.book.id),
      ['b1'],
    );
  });

  it('applies shelf tombstones', () => {
    const server = [
      { id: 'shelf1', books: [] },
      { id: 'shelf2', books: [] },
    ];
    const local = [{ id: 'shelf1', books: [] }];
    const merged = mergeForAutoUpload(SyncTypes.BookShelf, local, server, [
      {
        type: SyncTypes.BookShelf,
        kind: 'shelf',
        shelfId: 'shelf2',
      },
    ]);
    assert.deepEqual(
      merged.map((s: any) => s.id),
      ['shelf1'],
    );
  });

  it('applies subscribe tombstones', () => {
    const server = [
      { detail: { id: 's1', urls: [] } },
      { detail: { id: 's2', urls: [] } },
    ];
    const local = [{ detail: { id: 's1', urls: [{ id: 'u1' }] } }];
    const merged = mergeForAutoUpload(
      SyncTypes.SubscribeSource,
      local,
      server,
      [
        {
          type: SyncTypes.SubscribeSource,
          kind: 'subscribe',
          sourceId: 's2',
        },
      ],
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].detail.id, 's1');
  });
});
