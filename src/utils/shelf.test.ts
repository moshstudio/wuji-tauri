import type { BookShelf, ComicShelf, PhotoShelf, PlaylistInfo, SongShelf, SubscribeSource, VideoShelf } from '@wuji-tauri/source-extension';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { SourceType } from '@wuji-tauri/source-extension/enums';
import { applyEntityChangesToData, applyPendingOpsToData, mergePhotoShelfData, mergeShelfData, mergeSongShelfData, SyncTypes } from '@wuji-tauri/sync';
import { chapterPages, latestReading } from './chapterDirectory';
import { mediaGrid } from './mediaGrid';
import { replaceShelfSource } from './replaceShelfSource';
import { changeEntries, collectEntries, createShelfSourceLookup, describeEntry, filterRows, restoreShelfDetails } from './shelf';
import { mapShelfData, mapShelfEntry, mediaKey, sameMedia, syncKey } from './shelfIdentity';
import { playlistPage, resolveSongShelf, songRows } from './songShelf';

const a = { sourceId: 'a', id: '42', title: '雾', cover: '', author: '张三' };
const b = { ...a, sourceId: 'b', title: '雨' };
const chapters = [{ id: '1', title: '开始' }, { id: '2', title: '终章' }];
const group = { id: 's', name: '自建', createTime: 1 };

it('replaces all original book memberships in place and replays source-scoped changes on another shelf', () => {
  const item = { ...b, chapters };
  const progress = { ...chapters[1], readingPage: 2, readingParagraph: 11 };
  const other = { book: { ...a, sourceId: 'unrelated' }, _sourceScoped: true };
  const shelves: BookShelf[] = [
    { ...group, books: [other, { book: a, createTime: 6, extra: { pinned: true } }] },
    { ...group, id: 'two', books: [{ book: a, createTime: 7, _sourceScoped: true }] },
  ];
  const type = SyncTypes.BookShelf;
  const before = mapShelfData(type, structuredClone(shelves), true);
  const ops = replaceShelfSource({ kind: 'book', shelves, item }, a, progress, 123);
  assert.deepEqual(ops.map(op => [op.op, op.entityId, op.parentId]), [
    ['removeItem', a.id, 's'],
    ['upsertItem', mediaKey(b), 's'],
    ['removeItem', mediaKey(a), 'two'],
    ['upsertItem', mediaKey(b), 'two'],
  ]);
  assert.equal(shelves[0].books[0], other);
  assert.equal(shelves[0].books[1].extra.pinned, true);
  assert.equal(shelves[0].books[1].createTime, 6);
  assert.equal(shelves[1].books[0].createTime, 7);
  assert.equal(shelves[1].books[0].book.chapters, chapters);
  assert.equal((ops[1].payload?.book as typeof item).chapters, undefined);
  const wire = ops.map(op => op.payload ? { ...op, payload: mapShelfEntry(type, op.payload, true) } : op);
  const remote = mapShelfData(type, applyPendingOpsToData(type, before, wire).data, false) as BookShelf[];
  for (const shelf of remote) {
    assert.equal(shelf.books.some(entry => sameMedia(entry.book, a)), false);
    assert.deepEqual(shelf.books.find(entry => sameMedia(entry.book, b))?.lastReadChapter, progress);
  }
});

it('merges duplicate comic sources within a group while preserving every group and the original position', () => {
  const other = { comic: { ...a, id: 'another' } };
  const shelves: ComicShelf[] = [
    { ...group, comics: [{ comic: b, createTime: 2 }, other, { comic: a, createTime: 3, _sourceScoped: true }] },
    { ...group, id: 'two', comics: [{ comic: b, createTime: 4, _sourceScoped: true }] },
  ];
  const item = { ...b, chapters, cover: 'fresh' };
  const ops = replaceShelfSource({ kind: 'comic', shelves, item }, a, chapters[1], 123);
  assert.equal(ops.every(op => op.type === SyncTypes.ComicShelf), true);
  assert.equal(shelves[0].comics[0], other);
  assert.equal(shelves[0].comics[1].createTime, 3);
  assert.equal(shelves[1].comics[0].createTime, 4);
  for (const shelf of shelves) {
    const copies = shelf.comics.filter(entry => sameMedia(entry.comic, item));
    assert.equal(copies.length, 1);
    assert.equal(copies[0].comic.cover, 'fresh');
    assert.deepEqual(copies[0].lastReadChapter, chapters[1]);
  }
});

it('does not add a missing original, replace itself or save a chapter absent from the new catalog', () => {
  const shelves: BookShelf[] = [{ ...group, books: [{ book: a }] }];
  const before = structuredClone(shelves);
  const change = { kind: 'book' as const, shelves, item: { ...b, chapters } };
  assert.deepEqual(replaceShelfSource(change, { ...a, id: 'missing' }, chapters[0]), []);
  assert.deepEqual(replaceShelfSource(change, a, { id: 'unknown', title: '' }), []);
  assert.deepEqual(replaceShelfSource({ ...change, item: { ...a, chapters } }, a, chapters[0]), []);
  assert.deepEqual(shelves, before);
});

it('includes every chapter exactly once at page boundaries, in either order and after filtering', () => {
  for (const length of [0, 1, 199, 200, 201, 399, 400, 401, 801]) {
    const chapters = Array.from({ length }, (_, i) => ({ id: String(i + 1), title: `${i % 2 ? 'Part' : '番外'} ${i + 1}` }));
    const original = [...chapters];
    for (const desc of [false, true]) {
      for (const query of ['', ' part ', '无匹配']) {
        const { pages, count } = chapterPages(chapters, query, desc);
        const matches = original.filter(c => c.title.toLowerCase().includes(query.trim()));
        assert.equal(count, matches.length);
        assert.equal(pages.length, Math.ceil(matches.length / 200));
        assert.deepEqual(pages.flatMap(p => p.items), desc ? matches.reverse() : matches);
      }
    }
    assert.deepEqual(chapters, original);
  }
});

it('resumes the latest known chapter only for the same work and source', () => {
  const older = { comic: a, lastReadTime: 1, lastReadChapter: chapters[0] };
  const latest = { comic: a, lastReadTime: 3, lastReadChapter: chapters[1] };
  const otherSource = { ...older, comic: b, lastReadTime: 5 };
  assert.equal(latestReading(a, [older, otherSource, latest]), chapters[1]);
  assert.equal(latestReading(a, [{ book: a, lastReadChapter: chapters[0] }]), chapters[0]);
  assert.equal(latestReading(a, [otherSource]), undefined);
});

it('keeps the same cover geometry in source grids and virtual shelves', () => {
  assert.equal(mediaGrid('list', 611).columns, 1);
  assert.equal(mediaGrid('list', 612).columns, 2);
  assert.equal(mediaGrid('list', 612).cardHeight, 100 + 2 * 12);
  assert.equal(mediaGrid('song', 320).cardHeight, 42 + 2 * 12);
  for (const kind of ['photo', 'video', 'playlist'] as const) {
    assert.equal(mediaGrid(kind, 280).columns, 3);
    assert.equal(mediaGrid(kind, 288).columns, 3);
    assert.equal(mediaGrid(kind, 288).gap, 12);
    assert.equal(mediaGrid(kind, 720).gap, 16);
    assert.equal(mediaGrid(kind, 0).columns, 1);
    for (const width of [280, 287, 288, 335, 719, 720, 1024, 1440]) {
      const { gap, columns, cardWidth, cardHeight, coverHeight, captionHeight } = mediaGrid(kind, width);
      assert.ok(Math.abs(cardWidth * columns + gap * (columns - 1) - width) < 0.01);
      assert.ok(cardWidth >= (width >= 720 ? 136 : 88));
      assert.equal(coverHeight, Math.round(cardWidth * (kind === 'video' ? 4 / 3 : 1)));
      assert.equal(cardHeight, coverHeight + captionHeight);
      assert.ok(mediaGrid(kind, width, true).columns < columns);
    }
  }
});

it('distinguishes disabled items and packs from missing sources after loading', () => {
  const item = { id: 'a', type: SourceType.Photo, name: '图库', url: '' };
  const pack: SubscribeSource = {
    disable: false,
    url: '',
    detail: { id: 'pack', name: '订阅', version: 1, urls: [
      { ...item, disable: true },
      { ...item, id: 'b', type: SourceType.Song },
    ] },
  };
  assert.equal(createShelfSourceLookup('photo', [], false)('a').issue, undefined);
  const lookup = createShelfSourceLookup('photo', [pack], true);
  const rows = [a, b].map(entry => describeEntry(entry, lookup(entry.sourceId)));
  assert.equal(rows[0].source.issue, 'disabled');
  assert.equal(rows[1].source.issue, 'missing');
  assert.deepEqual(filterRows(rows, '图库', '', 'disabled', 'added'), [rows[0]]);
  assert.deepEqual(filterRows(rows, '', '', 'missing', 'added'), [rows[1]]);
  assert.equal(createShelfSourceLookup('song', [{ ...pack, disable: true }], true)('b').issue, 'disabled');
  pack.detail.urls.push(item);
  assert.equal(createShelfSourceLookup('photo', [pack], true)('a').issue, undefined);
  assert.equal(createShelfSourceLookup('song', [pack], true)('b').name, '图库');
});

it('scopes bulk removal to the active folder and ignores legacy selection flags', () => {
  const first: PhotoShelf = { ...group, photos: [{ ...a, extra: { selected: true } }] };
  const second: PhotoShelf = { ...group, id: 'second', photos: [a, b] };
  const keys = new Set([mediaKey(b)]);
  const result = changeEntries('photo', second, keys);
  assert.deepEqual(result.ops.map(op => op.parentId), ['second']);
  assert.deepEqual(second.photos, [a]);
  assert.equal(first.photos.length, 1);
  assert.equal(changeEntries('photo', first, new Set()).changed, 0);
  const videos: VideoShelf = { ...group, videos: [{ video: a }, { video: b, _sourceScoped: true }] };
  assert.equal(changeEntries('video', videos, keys).ops[0].entityId, mediaKey(b));
  assert.deepEqual(videos.videos, [{ video: a }]);
});

it('preserves progress when moving, skips duplicates, and does not upload chapter lists', () => {
  const entry = { book: { ...a, chapters }, lastReadTime: 123, lastReadChapter: chapters[0] };
  const from: BookShelf = { ...group, books: [entry, { book: b }] };
  const target: BookShelf = { ...group, id: 'to', books: [{ book: b }] };
  const result = changeEntries('book', from, new Set([mediaKey(a), mediaKey(b)]), target);
  assert.equal(result.changed, 1);
  assert.equal(target.books[1].lastReadTime, 123);
  assert.equal(target.books[1].book.chapters?.length, 2);
  assert.equal((result.ops[0].payload?.book as typeof entry.book).chapters, undefined);
  assert.deepEqual(result.ops.map(op => [op.op, op.parentId, op.entityId]), [['upsertItem', 'to', mediaKey(a)], ['removeItem', 's', a.id]]);
  assert.deepEqual(from.books, [{ book: b }]);
});

it('deduplicates only within a source, keeps the most recent progress and handles missing chapters', () => {
  const book = { ...a, chapters };
  const list = collectEntries([{ ...group, books: [{ book }, { book: b }] }, { ...group, books: [{ book, lastReadTime: 100, lastReadChapter: chapters[0] }] }]);
  const rows = list.map(e => describeEntry(e, { name: '测试源' }));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].remaining, 1);
  assert.equal(rows[0].percent, 50);
  assert.equal(filterRows(rows, '张三', 'a', 'more', 'recent').length, 1);
  assert.equal(filterRows(rows, '', 'b', 'new', 'added')[0].title, '雨');
  const lost = { id: 'old', title: '失效' };
  assert.equal(describeEntry({ book, lastReadChapter: lost }).remaining, undefined);
  assert.equal(describeEntry({ comic: book, lastReadChapter: lost }).remaining, undefined);
  assert.equal(describeEntry({ comic: book, lastReadChapter: chapters[1] }).remaining, 0);
});

it('shows video progress even when episode lists have been stripped by sync', () => {
  const row = describeEntry({ video: { ...a, lastWatchEpisodeId: 'e' }, lastWatchTitle: '第 4 集', lastWatchPosition: 95 });
  assert.equal(row.progress, '看到 第 4 集 · 1:35');
  assert.equal(row.remaining, undefined);
});

it('round trips legacy and scoped IDs in full sync, pending replay and remote removal', () => {
  const type = SyncTypes.BookShelf;
  const items = [{ book: a }, { book: b, _sourceScoped: true }];
  const local = [{ ...group, books: items }];
  const wire = mapShelfData(type, local, true);
  assert.equal(wire[0].books[0].book.id, '42');
  assert.equal(wire[0].books[1].book.id, syncKey(items[1], b));
  assert.equal(items[1].book.id, '42');
  assert.deepEqual(mapShelfData(type, wire, false), local);
  const change = { kind: 'item', parentId: 's', entityId: mediaKey(b), deleted: true, clientUpdatedAt: 100 };
  const applied = applyEntityChangesToData(type, wire, [change]);
  assert.deepEqual(applied.data[0].books, [{ book: a }]);
  const replay = applyPendingOpsToData(type, applied.data, [{ ...change, type, op: 'upsertItem', payload: mapShelfEntry(type, items[1], true) }]);
  assert.deepEqual(mapShelfData(type, replay.data, false), local);
  for (const [key, t] of [['photos', SyncTypes.PhotoShelf], ['comics', SyncTypes.ComicShelf], ['videos', SyncTypes.VideoShelf]] as const) {
    const entry = key === 'photos' ? { ...a, _sourceScoped: true } : { [key.slice(0, -1)]: a, _sourceScoped: true };
    const data = [{ ...group, [key]: [entry] }];
    assert.deepEqual(mapShelfData(t, mapShelfData(t, data, true), false), data);
  }
});

it('manual merges preserve works and songs with identical provider IDs', () => {
  assert.equal(mergeShelfData([{ ...group, books: [{ book: a }] }], [{ ...group, books: [{ book: b }] }], 'books')[0].books.length, 2);
  assert.equal(mergePhotoShelfData([{ ...group, photos: [a] }], [{ ...group, photos: [b] }])[0].photos.length, 2);
  const data = (song: typeof a) => ({ songLikeShelf: { playlist: { list: { list: [song] } } }, songPlaylistShelf: [{ playlist: song, _sourceScoped: true }] });
  const merged = mergeSongShelfData(data(a), data(b));
  assert.equal(merged.songLikeShelf.playlist.list.list.length, 2);
  assert.equal(merged.songPlaylistShelf.length, 2);
  const type = SyncTypes.SongShelf;
  assert.deepEqual(mapShelfData(type, mapShelfData(type, merged, true), false), merged);
});

it('retains distinct song row keys when removing an earlier track', () => {
  const before = songRows([a, b, b], '').map(row => row.rowKey);
  assert.equal(new Set(before).size, 3);
  assert.deepEqual(songRows([b, b], '').map(row => row.rowKey), before.slice(1));
});

it('resolves the right playlist, accepts a new page object, and searches by artist', () => {
  const first: PlaylistInfo = { id: '42', sourceId: 'b', picUrl: '', name: '歌单', list: { page: 1, totalPage: 3, list: [b] } };
  const shelves = [{ playlist: { ...first, sourceId: 'a' } }, { playlist: first }] as SongShelf[];
  assert.equal(resolveSongShelf(shelves, '42', 'b')?.playlist, first);
  const next = playlistPage(first, { ...first, list: { page: 2, list: [{ ...a, artists: ['月光'] }] } }, 2);
  assert.equal(next?.list.totalPage, 3);
  assert.equal(next?.list.page, 2);
  assert.equal(first.list?.page, 1);
  assert.equal(songRows(next!.list.list, '月光').length, 1);
  assert.equal(playlistPage(first, null, 2), undefined);
  assert.equal(sameMedia(a, b), false);
});

it('keeps identical IDs in different sources separate during history replay', () => {
  const type = SyncTypes.VideoHistory;
  const data = [{ video: a, lastReadTime: 1 }, { _sourceScoped: true, video: b, lastReadTime: 2 }];
  const wire = mapShelfData(type, data, true);
  const result = applyEntityChangesToData(type, wire, [{ kind: 'item', entityId: mediaKey(b), deleted: true, clientUpdatedAt: 3 }]);
  assert.deepEqual(mapShelfData(type, result.data, false), [data[0]]);
});

it('restores stripped chapters only from the matching source and leaves incoming progress intact', () => {
  const incoming: BookShelf[] = [{ ...group, books: [{ book: { ...a }, lastReadChapter: chapters[1] }, { book: { ...b } }] }];
  restoreShelfDetails(incoming, [{ ...group, books: [{ book: { ...a, chapters } }] }]);
  assert.equal(incoming[0].books[0].book.chapters?.length, 2);
  assert.equal(incoming[0].books[0].lastReadChapter?.id, '2');
  assert.equal(incoming[0].books[1].book.chapters, undefined);
});

it('only marks a video as finished after the last episode ends, and reopens after updates', () => {
  const episodes = chapters.slice();
  const video = { ...a, lastWatchEpisodeId: '2', lastWatchResourceId: 'r', resources: [{ id: 'r', title: 'test', episodes }] };
  const entry = { video, lastWatchPosition: 60, lastWatchDuration: 120, lastEpisodeEnded: false };
  assert.equal(describeEntry(entry).percent, 75);
  assert.equal(describeEntry(entry).finished, false);
  entry.lastEpisodeEnded = true;
  assert.equal(describeEntry(entry).finished, true);
  episodes.push({ id: '3', title: '新一集' });
  assert.equal(describeEntry(entry).finished, false);
  assert.equal(describeEntry(entry).remaining, 1);
});
