import assert from 'node:assert/strict';
import { it } from 'node:test';
import { resolvePlaylistSongs } from './selection';

it('keeps playlist indices and filenames across additions, removals, renames and reordering', () => {
  const first = { sourceId: 'one', id: '1', title: 'First' };
  const second = { sourceId: 'two', id: '1', title: 'Second' };
  const removed = { sourceId: 'one', id: '2', title: 'Removed' };
  const { snapshot } = resolvePlaylistSongs([first, removed, second], song => song.title);
  const renamed = { ...first, title: 'Changed' };
  const songs = [second, { ...removed, id: '3' }, renamed];
  const resumed = resolvePlaylistSongs(songs, () => assert.fail(), snapshot);
  assert.deepEqual(resumed.entries, [
    { song: renamed, title: 'First' },
    { song: undefined, title: 'Removed' },
    { song: second, title: 'Second' },
  ]);
  assert.equal(resumed.snapshot, snapshot);
});

it('matches repeat tracks by occurrence and rejects invalid snapshots', () => {
  const song = { sourceId: 'a', id: '1' };
  let n = 0;
  const { snapshot } = resolvePlaylistSongs([song, song], () => String(++n));
  assert.equal(resolvePlaylistSongs([song], () => '', snapshot).entries[1].song, undefined);
  assert.throws(() => resolvePlaylistSongs([song], () => '', '[{}]'));
});
