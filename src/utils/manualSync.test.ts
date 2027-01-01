import assert from 'node:assert/strict';
import { it } from 'node:test';
import { SyncTypes as T } from '@wuji-tauri/sync';
import { manualPlan, prepareDownload, prepareUpload } from './manualSync';
import { mapShelfData } from './shelfIdentity';

it('repairs only canonical source pairs in legacy manual rows', () => {
  const type = T.VideoShelf;
  const video = { id: '123', sourceId: 'demo' };
  const local = [{ id: 's', videos: [{ video, _sourceScoped: true, lastWatchPosition: 83, lastReadTime: 1 }] }];
  const record = prepareUpload([type], t => mapShelfData(t, local, true))[0];
  const legacy = JSON.parse(record.data);
  delete legacy[0].videos[0]._sourceScoped;
  delete legacy[0].videos[0].lastWatchPosition;
  const merged = prepareDownload([{ type, data: JSON.stringify(legacy) }], manualPlan([type]), () => local);
  assert.deepEqual(merged.get(type), local);
  const foreign = [{ id: 's', videos: [{ video: { ...video, id: '["other","123"]' } }] }];
  assert.deepEqual(mapShelfData(type, foreign, false), foreign);
});

it('accepts playlists without a cloud likes record and retains local likes on merge', () => {
  const type = T.SongShelf;
  const songLikeShelf = { playlist: { id: 'like', list: { list: [{ id: 'song' }] } } };
  const local = { songLikeShelf, songCreateShelf: [], songPlaylistShelf: [] };
  const record = { type, data: JSON.stringify({ ...local, songLikeShelf: null }) };
  assert.deepEqual(prepareDownload([record], manualPlan([type]), () => local).get(type), local);
  assert.equal(prepareDownload([record], manualPlan([type], false), () => local).get(type).songLikeShelf.playlist.list.list.length, 0);
});

it('uses distinct sources and latest positions for manual history and omits large local fields', () => {
  const type = T.BookHistory;
  const entry = (sourceId: string, lastReadTime: number) => ({
    book: { id: '123', sourceId, chapters: [{ id: 'c' }] },
    lastReadChapter: { id: 'c', readingParagraph: 2, readingOffset: 8 },
    lastReadTime,
    _sourceScoped: true,
  });
  const records = prepareUpload([type], t => mapShelfData(t, [entry('a', 1), entry('b', 2)], true));
  assert.ok(!records[0].data.includes('chapters'));
  const data = prepareDownload(records, manualPlan([type]), () => [entry('a', 3)]).get(type);
  assert.deepEqual(data.map((row: any) => [row.book.sourceId, row.lastReadTime, row.lastReadChapter.readingOffset]), [['a', 3, 8], ['b', 2, 8]]);
});
