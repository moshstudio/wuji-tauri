import assert from 'node:assert/strict';
import { it } from 'node:test'; // eslint-disable-line test/no-import-node-test
import { createMemoryHistory, createRouter } from 'vue-router';
import { useBackHistory } from './useBackHistory';

function setup() {
  const paths = {
    Home: '/home',
    Song: '/song',
    SongShelf: '/song/shelf',
    SongShelfDetail: '/song/shelf/:shelfId',
    SongPlayView: '/song/playing/view/playing-view/detail',
    SongPlaylistDetail: '/song/playlist/:sourceId/:playlistId',
    GlobalSearch: '/search',
    OfflineBooks: '/offline',
    ActivityHistory: '/history',
    Book: '/book',
    BookShelf: '/book/shelf',
    BookDetail: '/book/:sourceId/:bookId',
    BookRead: '/book/:sourceId/:bookId/:chapterId',
    Comic: '/comic',
    ComicShelf: '/comic/shelf',
    ComicDetail: '/comic/:sourceId/:comicId',
    ComicRead: '/comic/:sourceId/:comicId/:chapterId',
    Photo: '/photo',
    PhotoShelf: '/photo/shelf',
    PhotoDetail: '/photo/:sourceId/:id',
    Video: '/video',
    VideoShelf: '/video/shelf',
    VideoDetail: '/video/:sourceId/:videoId',
    Setting: '/setting',
  };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: Object.entries(paths).map(([name, path]) => ({ name, path, component: {} })),
  });
  const back = useBackHistory(router);
  const current = () => router.currentRoute.value.fullPath;
  return { router, back, current, player: paths.SongPlayView };
}

it('returns to music after resuming the player from Home', async () => {
  const { router, back, current, player } = setup();
  await router.push('/song');
  await router.push(player);
  await router.push('/home');
  await router.push(player);
  await back();
  assert.equal(current(), '/song');
  assert.equal(await back(), false);
});

it('retains the full shelf path through repeated tab switches and consecutive backs', async () => {
  const { router, back, current, player } = setup();
  await router.push('/song');
  await router.push('/song/shelf');
  await router.push('/song/shelf/42?sourceId=music');
  await router.push(player);
  for (const tab of ['/home', '/book', '/home']) {
    await router.push(tab);
    await router.push(player);
  }
  await back();
  assert.equal(current(), '/song/shelf/42?sourceId=music');
  await back();
  assert.equal(current(), '/song/shelf');
  await back();
  assert.equal(current(), '/song');
});

it('distinguishes a new detail opened from Home from a resumed detail', async () => {
  const { router, back, current } = setup();
  await router.push('/book');
  await router.push('/book/source/1');
  await router.push('/home');
  await router.push('/book/source/2');
  await back();
  assert.equal(current(), '/home');
});

it('keeps the original search and offline library entries when returning through details', async () => {
  for (const origin of ['/search?q=abc&kind=book', '/offline?filter=read']) {
    const { router, back, current } = setup();
    await router.push(origin);
    await router.push('/book/source/1');
    await router.push('/book/source/1/3');
    await router.push('/home');
    await router.push('/book/source/1/3');
    await back();
    assert.equal(current(), '/book/source/1');
    await back();
    assert.equal(current(), origin);
  }
});

it('preserves the module history when a navigation guard cancels back', async () => {
  const { router, back, current, player } = setup();
  await router.push('/song/shelf');
  await router.push(player);
  const allow = router.beforeEach(() => false);
  await back();
  assert.equal(current(), player);
  allow();
  await back();
  assert.equal(current(), '/song/shelf');
  await back();
  assert.equal(current(), '/song');
});

it('uses the latest music page when opening the player again inside the module', async () => {
  const { router, back, current, player } = setup();
  await router.push('/home');
  await router.push(player);
  await router.push('/song');
  await router.push(player);
  await router.push('/home');
  await router.push(player);
  await back();
  assert.equal(current(), '/song');
});

it('returns through a settings page without losing a direct Home entry', async () => {
  const { router, back, current, player } = setup();
  await router.push('/home');
  await router.push(player);
  await router.push('/setting');
  await back();
  assert.equal(current(), player);
  await back();
  assert.equal(current(), '/home');
});

for (const chain of [
  ['/photo', '/photo/shelf', '/photo/source/1'],
  ['/song', '/song/playlist/source/1', '/song/playing/view/playing-view/detail'],
  ['/book', '/book/shelf', '/book/source/1', '/book/source/1/3'],
  ['/comic', '/comic/shelf', '/comic/source/1', '/comic/source/1/3'],
  ['/video', '/video/shelf', '/video/source/1'],
]) {
  it(`preserves each level in ${chain[0]} after switching to Home`, async () => {
    const { router, back, current } = setup();
    for (const path of chain) {
      await router.push(path);
      await router.push('/home');
      await router.push(path);
    }
    for (const path of chain.slice(0, -1).reverse()) {
      await back();
      assert.equal(current(), path);
    }
    assert.equal(await back(), false);
  });
}

it('returns to activity history after opening a book, comic or video from it', async () => {
  for (const path of ['/book/source/1/3', '/comic/source/1/3', '/video/source/1']) {
    const { router, back, current } = setup();
    await router.push('/home');
    await router.push('/history');
    await router.push(path);
    await back();
    assert.equal(current(), '/history');
    await back();
    assert.equal(current(), '/home');
  }
});

it('keeps the previous book page when background narration advances a chapter on Home', async () => {
  const { router, back, current } = setup();
  await router.push('/book/source/1');
  await router.push('/book/source/1/3');
  await router.push('/home');
  await router.push('/book/source/1/4');
  await back();
  assert.equal(current(), '/book/source/1');
});
