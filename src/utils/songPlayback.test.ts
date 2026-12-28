import type { SongInfo } from '@wuji-tauri/source-extension';
import type { PreparedSong } from './songPlayback';
import assert from 'node:assert/strict';
import { it } from 'node:test'; // eslint-disable-line test/no-import-node-test
import { classifyTrial, markedTrial, matchSong, songSeconds, sourceOrder, trySongSources } from './songPlayback';

const original: SongInfo = { name: 'Track', artists: ['A', 'B'], id: '1', sourceId: 'first', duration: 240000 };

function audio(sourceId: string, duration: number): PreparedSong {
  const song = { ...original, sourceId };
  return { song, duration, trial: classifyTrial(original, song, duration), blob: new Blob(), cached: false };
}

it('detects explicit trials and real duration mismatches without rejecting short originals', () => {
  assert.equal(songSeconds(240000), 240);
  assert.equal(songSeconds(240), 240);
  assert.equal(songSeconds(Number.NaN), 0);
  assert.ok(markedTrial({ isTrial: true }));
  assert.equal(classifyTrial(original, { ...original, playUrl: { isTrial: true } }, 240), '试听');
  for (const seconds of [30, 60, 90]) {
    assert.equal(classifyTrial(original, original, seconds), '疑似试听');
    assert.equal(classifyTrial({ ...original, duration: seconds }, original, seconds), undefined);
  }
  assert.equal(classifyTrial(original, original, 237), undefined);
  const unknown = { ...original, duration: undefined };
  assert.equal(classifyTrial(unknown, unknown, 30.2), '疑似试听');
  assert.equal(classifyTrial(unknown, unknown, 42), undefined);
});

it('matches title and artists across sources, ranking close durations above missing metadata and previews', () => {
  const match = { ...original, id: '2', duration: 239, artists: ['B', 'a'], name: ' track ' };
  const choices = [
    { ...original, id: '3', artists: ['Other'] },
    { ...original, id: '4', name: 'Track (Live)' },
    { ...original, id: '5', isTrial: true },
    { ...original, id: '6', duration: undefined },
    { ...original, id: '7', duration: 206 },
    match,
  ];
  assert.equal(matchSong(original, choices), match);
  assert.equal(matchSong(original, choices, '7')?.id, '7');
  assert.equal(matchSong(original, choices.slice(0, 2)), undefined);
});

it('deduplicates enabled sources and honors saved preferences independently of automatic fallback', () => {
  assert.deepEqual(sourceOrder('a', ['a', 'b', 'c', 'a'], 'c', true), ['c', 'a', 'b']);
  assert.deepEqual(sourceOrder('a', ['a', 'b'], 'disabled', true), ['a', 'b']);
  assert.deepEqual(sourceOrder('a', ['a', 'b'], undefined, false), ['a']);
  assert.deepEqual(sourceOrder('a', ['a', 'b'], 'b', false), ['b', 'a']);
});

it('continues past failed loads, previews, mismatched versions and rejected playback', async () => {
  const items = [undefined, audio('trial', 30), audio('edit', 129), audio('broken', 241), audio('full', 239)];
  const played: string[] = [];
  const result = await trySongSources(original, ['first', 'trial', 'edit', 'broken', 'full'], async () => items.shift(), async (item) => {
    played.push(item.song.sourceId);
    return item.song.sourceId === 'full';
  }, () => true, true);
  assert.equal(result, 'playing');
  assert.deepEqual(played, ['broken', 'full']);
});

it('allows an explicit manual preview without automatically playing it', async () => {
  const load = async () => audio('trial', 60);
  assert.equal(await trySongSources(original, ['trial'], load, async () => assert.fail(), () => true, true), 'trial');
  assert.equal(await trySongSources(original, ['trial'], load, async () => true, () => true, false), 'playing');
});

it('discards late candidates and deferred versions after switching tracks', async () => {
  let current = true;
  const result = await trySongSources(original, ['edit', 'full'], async (id) => {
    if (id === 'full')
      current = false;
    return audio(id, id === 'edit' ? 170 : 240);
  }, async () => assert.fail(), () => current, true);
  assert.equal(result, 'cancelled');
});
