import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { switchAccount } from './accountData';
import { useComicShelfStore } from './comicShelfStore';
import { createKVStore } from './utils';
import { useVideoShelfStore } from './videoShelfStore';

it('persists progress and directory replacements without watching individual chapters or episodes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  setActivePinia(createPinia());
  const part = { id: '1', title: '第一集' };
  const comic = { comic: { chapters: [part] }, lastReadChapter: part };
  const video = { video: { resources: [{ ...part, episodes: [part] }] } };
  const data = new Map([
    ['guest:comicShelf', JSON.stringify([{ comics: [comic] }])],
    ['guest:comicHistory', JSON.stringify([comic])],
    ['guest:videoShelf', JSON.stringify([{ videos: [video] }])],
    ['guest:videoHistory', JSON.stringify([video])],
  ]);
  const writes = new Set<string>();
  for (const name of ['comicShelf', 'comicHistory', 'videoShelf', 'videoHistory']) {
    const { storage } = createKVStore(`${name}Store`);
    storage.getItem = async key => data.get(key) ?? null;
    storage.setItem = async (key, value) => {
      writes.add(key);
      data.set(key, value);
    };
    storage.flush = async () => {};
  }
  async function settle() {
    await nextTick();
    t.mock.timers.tick(1000);
    await setImmediate();
  }
  const comics = useComicShelfStore();
  const videos = useVideoShelfStore();
  await switchAccount();
  const comicRows = [comics.comicShelf[0].comics[0], comics.comicHistory[0]];
  const videoRows = [videos.videoShelf[0].videos[0], videos.videoHistory[0]];
  for (const row of comicRows)
    row.comic.chapters![0].readingPage = 7;
  for (const row of videoRows)
    row.video.resources![0].episodes![0].lastWatchPosition = 60;
  await settle();
  assert.equal(writes.size, 0);

  for (const row of comicRows)
    row.lastReadChapter!.readingPage = 7;
  for (const row of videoRows)
    row.lastWatchPosition = 60;
  await settle();
  assert.deepEqual(writes, new Set(data.keys()));
  writes.clear();

  for (const row of comicRows)
    row.comic.chapters = [];
  for (const row of videoRows)
    row.video.resources = [];
  await settle();
  assert.deepEqual(writes, new Set(data.keys()));
  assert.equal(data.get('guest:comicShelf'), JSON.stringify(comics.comicShelf));
  assert.equal(data.get('guest:comicHistory'), JSON.stringify(comics.comicHistory));
  assert.equal(data.get('guest:videoShelf'), JSON.stringify(videos.videoShelf));
  assert.equal(data.get('guest:videoHistory'), JSON.stringify(videos.videoHistory));
});
