import type { VideoItem } from '@wuji-tauri/source-extension';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { slimHistoryPayload, SyncTypes } from '@wuji-tauri/sync';
import { playbackProgress } from './playbackProgress';
import { latestVideoProgress, videoResumeTarget } from './videoProgress';

const item: VideoItem = {
  id: 'show',
  sourceId: 'provider',
  title: 'Show',
  resources: [
    { id: 'a', title: 'A', episodes: [{ id: '1', title: 'One', lastWatchPosition: 17 }, { id: '2', title: 'Two' }] },
    { id: 'b', title: 'B', episodes: [{ id: '1', title: 'One' }] },
  ],
};
function entry(resource: string, episode: string, time: number, position?: number) {
  return {
    video: { ...item, lastWatchResourceId: resource, lastWatchEpisodeId: episode },
    lastReadTime: time,
    lastWatchPosition: position,
  };
}

it('resumes a stripped history record over an older favorite with cached seconds', () => {
  const latest = slimHistoryPayload(SyncTypes.VideoHistory, entry('a', '1', 30, 94));
  assert.ok(latest.video && !latest.video.resources);
  const other = entry('b', '1', 40, 130);
  other.video.sourceId = 'other';
  const saved = latestVideoProgress(item, [entry('a', '1', 10, 17), { ...latest, video: latest.video as unknown as VideoItem }, other]);
  assert.equal(saved?.position, 94);
  assert.equal(saved?.resource.id, 'a');
  assert.equal(videoResumeTarget(saved, 'a', '1', 17)?.value.changeEpisode, false);
  assert.equal(videoResumeTarget(saved, 'a', '1', 94.4), undefined);
});

it('switches lines by exact ID and never guesses missing episodes', () => {
  const saved = latestVideoProgress(item, [entry('b', '1', 40, 12)]);
  assert.equal(videoResumeTarget(saved, 'a', '1', 12)?.value.changeEpisode, true);
  assert.equal(videoResumeTarget(saved, 'b', '2', 12)?.value.changeEpisode, true);
  assert.equal(latestVideoProgress(item, [entry('b', '2', 50)]), undefined);
  assert.equal(latestVideoProgress(item, [entry('missing', '1', 50)]), undefined);
});

it('uses legacy nested seconds, respects a later rewind or completion and rejects invalid times', () => {
  assert.equal(latestVideoProgress(item, [entry('a', '1', 10)])?.position, 17);
  for (const time of [0, 5]) {
    const saved = latestVideoProgress(item, [entry('a', '1', 20, time), entry('a', '1', 10, 100)]);
    assert.equal(videoResumeTarget(saved, 'a', '1', 100)?.value.saved.position, time);
  }
  for (const time of [-1, Infinity, Number.NaN])
    assert.equal(latestVideoProgress(item, [entry('a', '1', 10, time)])?.position, undefined);
});

it('does not write the old paused position or echo a restored seek on teardown', () => {
  const saved: number[] = [];
  const progress = playbackProgress(t => saved.push(t));
  progress.update(19);
  progress.restore(95);
  progress.flush();
  progress.update(95);
  progress.flush();
  assert.deepEqual(saved, []);
  progress.update(42);
  progress.flush();
  assert.deepEqual(saved, [42]);
});
