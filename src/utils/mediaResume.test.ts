import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ALL_SYNC_TYPES, SyncTypes as T } from '@wuji-tauri/sync';
import { comicPage, visibleComicPage } from './comicPage';
import { defaultManualTypes, manualPlan, manualTypes, prepareDownload, prepareUpload } from './manualSync';
import { songResumePlan, songTime } from './songResume';

const song = { id: 'same', sourceId: 'a' };
const other = { id: 'same', sourceId: 'b' };
const progress = { lastReadTime: 5, session: { id: 'current' as const, queueId: 'one', song, position: 92.5 } };
const queue = { lastReadTime: 3, session: { id: 'current' as const, queueId: 'one', songs: [other, song] } };

it('resumes only matching music snapshots and handles independent categories', () => {
  assert.equal(songTime(progress.session.position), '1:32');
  assert.deepEqual(songResumePlan(progress, queue)?.songs, [other, song]);
  assert.equal(songResumePlan(progress, queue, other)?.position, 0);
  assert.deepEqual(songResumePlan(progress)?.songs, [song]);
  assert.deepEqual(songResumePlan(undefined, queue)?.song, other);
  assert.deepEqual(songResumePlan(progress, { ...queue, session: { ...queue.session, queueId: 'older' } })?.songs, [song]);
  assert.deepEqual(songResumePlan(progress, { lastReadTime: 10, session: { ...queue.session, queueId: 'new' } })?.song, other);
  assert.equal(songResumePlan(), undefined);
});

it('supports manual merge and overwrite without adding sensitive categories to the defaults', () => {
  assert.deepEqual([...manualTypes].sort(), [...ALL_SYNC_TYPES].sort());
  assert.equal(defaultManualTypes.length, 6);
  const types = [T.SongProgress, T.SongQueue];
  const records = prepareUpload(types, type => [type === T.SongProgress ? progress : queue]);
  const local = (type: T) => type === T.SongProgress ? [{ ...progress, lastReadTime: 6, session: { ...progress.session, position: 11 } }] : [];
  const merged = prepareDownload(records, manualPlan(types), local);
  assert.equal(merged.get(T.SongProgress)[0].session.position, 11);
  assert.deepEqual(merged.get(T.SongQueue)[0].session.songs, [other, song]);
  assert.equal(prepareDownload(records, manualPlan(types, false), local).get(T.SongProgress)[0].session.position, 92.5);
  for (const invalid of [[progress, progress], [{ ...progress, session: { ...progress.session, position: -1 } }]])
    assert.throws(() => prepareDownload([{ type: T.SongProgress, data: JSON.stringify(invalid) }], manualPlan(types), local));
});

it('locates the visible comic image and clamps changed chapter lengths', () => {
  assert.equal(comicPage(undefined, 8), 0);
  assert.equal(comicPage(7, 5), 4);
  assert.equal(comicPage(2, 5), 2);
  const offsets = [8, 133, 355, 1000];
  assert.equal(visibleComicPage(4, i => offsets[i], 3), 0);
  assert.equal(visibleComicPage(4, i => offsets[i], 355), 2);
  assert.equal(visibleComicPage(4, i => offsets[i], 900), 2);
  const chapter = { id: 'chapter', readingPage: 2 };
  const records = prepareUpload([T.ComicHistory], () => [{ comic: { id: 'c' }, lastReadTime: 1, lastReadChapter: chapter }]);
  assert.deepEqual(prepareDownload(records, manualPlan([T.ComicHistory]), () => []).get(T.ComicHistory)[0].lastReadChapter, chapter);
});
