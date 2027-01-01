import type { MarketSource, VideoResource } from '@wuji-tauri/source-extension';
import type { BookHistory } from '@/types/book';
import type { ComicHistory } from '@/types/comic';
import type { VideoHistory } from '@/types/video';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { SyncTypes } from '@wuji-tauri/sync';
import { createSSRApp, ref } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { usePageDataLoader } from '../hooks/usePageDataLoader';
import { createSearchSession } from '../hooks/useSourceSearch';
import { resolveChapters, resolveEpisodes, selectionKey, snapshotChapters, snapshotEpisodes } from '../store/download/selection';
import { manualPlan, manualTypes, prepareDownload, prepareUpload, uploadLimit } from './manualSync';
import { createMarketLoader, filterMarketPage } from './marketFilters';
import { activityHistory, recentActivity } from './recentActivity';
import { recordSourceResult, sourceStatus } from './sourceHealth';
import { beginListRequest, searchOutcome } from './sourceListRequest';
import { episodeAlternatives, episodeGroups } from './videoEpisode';
import { beginHold, endHold, gestureAxis, gestureDefaults, gestureTime, isHolding, seekDelta, seekTarget } from './videoGestures';

it('defaults to merge and limits uploads to explicitly selected types', () => {
  const plan = manualPlan([SyncTypes.BookShelf]);
  assert.equal(plan.incremental, true);
  assert.throws(() => manualPlan([]));
  const records = prepareUpload(plan.types, (type) => {
    assert.equal(type, SyncTypes.BookShelf);
    return 'a'.repeat(1024);
  });
  assert.equal(records.length, 1);
  assert.throws(() => prepareUpload(manualTypes, () => 'a'.repeat(uploadLimit)));
});

it('checks an entire download before applying any categories and preserves newer local progress', () => {
  const local = [{ id: 's', books: [{ book: { id: 'A' } }, { book: { id: 'C' }, lastReadTime: 30 }] }];
  const remote = [{ id: 's', books: [{ book: { id: 'B' } }, { book: { id: 'C' }, lastReadTime: 5 }] }];
  const record = { type: SyncTypes.BookShelf, data: JSON.stringify(remote) };
  const read = () => local;
  const plan = manualPlan(manualTypes);
  const merged = prepareDownload([record], plan, read).get(record.type)[0].books;
  assert.equal(merged.length, 3);
  assert.equal(merged.find((v: any) => v.book.id === 'C').lastReadTime, 30);
  assert.deepEqual(prepareDownload([record], manualPlan(manualTypes, false), read).get(record.type), remote);
  assert.throws(() => prepareDownload([record, record], plan, read));
  assert.throws(() => prepareDownload([record, { type: SyncTypes.ComicShelf, data: '{}' }], plan, read));
  assert.equal(local[0].books.length, 2);
  assert.equal(prepareDownload([record], manualPlan([SyncTypes.PhotoShelf]), read).size, 0);
});

it('keeps selected episodes and their indexes across reordering and missing episodes', async () => {
  const eps = ['1', '2', '3', '4', '5'].map(id => ({ id, title: `Episode ${id}` }));
  const picks = snapshotEpisodes(eps, ['5', '3']);
  const saved = JSON.stringify(picks);
  assert.deepEqual(resolveEpisodes(eps.slice().reverse(), saved).map(e => e.episode?.id), ['3', '5']);
  assert.deepEqual(resolveEpisodes(eps.slice(3), saved).map(e => e.episode?.id), [undefined, '5']);
  assert.equal(resolveEpisodes(eps).length, 5);
  assert.throws(() => snapshotEpisodes(eps, []));
  assert.throws(() => snapshotEpisodes(eps, ['missing']));
  assert.throws(() => snapshotEpisodes([eps[0], eps[0]], ['1']));
  const key = (ids: string[]) => selectionKey('source', 'video', 'line', ids);
  assert.equal(await key(['3', '5']), 'c679384bf849e465');
  assert.equal(await key(['3', '5']), await key(['5', '3']));
  assert.notEqual(await key(['3', '5']), await key(['3']));
  assert.notEqual(await key(['3']), await selectionKey('source', 'video', 'other', ['3']));
});

it('shows empty and failed sources separately, retries failures only and restores recommendations', async () => {
  const sources = ref(['a', 'b', 'c'].map(id => ({ item: { id, name: id }, list: 'home' })));
  const calls: string[] = [];
  const text = ref('search');
  let offline = true;
  const session = createSearchSession(sources, text, async () => assert.fail('cached results should not reload'), {
    list: async (source, query) => {
      const { id } = source.item;
      calls.push(id);
      if (id === 'b')
        return searchOutcome({ list: [] });
      if (id === 'c' && offline)
        throw new Error('offline');
      source.list = query;
      return searchOutcome([{ list: [query] }]);
    },
  });
  await session.search();
  assert.deepEqual(session.entries.value.map(e => e.state), ['matches', 'empty', 'unavailable']);
  assert.equal(sourceStatus('b')[0].failed, false);
  assert.equal(sourceStatus('c')[0].failed, true);
  offline = false;
  await session.retry();
  assert.equal(sourceStatus('c')[0].failed, false);
  assert.deepEqual(calls, ['a', 'b', 'c', 'c']);
  text.value = '';
  await session.search();
  assert.deepEqual(sources.value.map(s => s.list), ['home', 'home', 'home']);
});

it('clearing a query cancels pending writes to the restored list', async () => {
  const sources = ref([{ item: { id: 'x', name: 'x' }, list: 'home' }]);
  const text = ref('old');
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const session = createSearchSession(sources, text, async () => {}, {
    list: async (source, query, signal) => {
      const request = beginListRequest(source, 'list', signal);
      await blocked;
      if (request.current())
        source.list = query;
      return 'matches';
    },
  });
  const pending = session.search();
  text.value = '';
  await session.search();
  release();
  await pending;
  assert.equal(sources.value[0].list, 'home');
  assert.equal(session.entries.value.length, 0);
  assert.deepEqual(sourceStatus('x'), []);
});

it('filters subscriptions by package or source name, category and import state together', () => {
  const items = [
    { _id: '1', name: '综合', sourceContents: [{ name: 'Blue', type: 'book' }, { name: 'Yellow', type: 'video' }] },
    { _id: '2', name: 'BLUE' },
  ] as MarketSource[];
  const run = (q: string, category = '', state = 'all') => filterMarketPage(items, q, category, state, s => s._id === '1');
  assert.deepEqual(run(' blue '), items);
  assert.deepEqual(run('Blue', 'book'), [items[0]]);
  assert.deepEqual(run('Blue', 'video'), []);
  assert.deepEqual(run('综合', 'video', 'imported'), [items[0]]);
  assert.deepEqual(run('', '', 'new'), [items[1]]);
});

it('orders recent items across media, keeps the resume target and limits each section', () => {
  const books = [1, 3].map(n => ({ book: { id: String(n), title: 'T' }, lastReadChapter: { id: 'C' }, lastReadTime: n })) as BookHistory[];
  const comics = [{ comic: { id: '2' }, lastReadTime: 2 }] as ComicHistory[];
  const videos = [{ video: {
    id: '4',
    lastWatchResourceId: 'R',
    lastWatchEpisodeId: 'E',
    resources: [{ id: 'R', episodes: [{ id: 'E', title: '第三集', lastWatchPosition: 67.4 }] }],
  }, lastReadTime: 4 }] as VideoHistory[];
  const full = activityHistory(books, comics, videos);
  assert.deepEqual(full.map(item => item.id), ['4', '3', '2', '1']);
  const home = recentActivity(books, comics, videos);
  assert.deepEqual(home.map(i => i.id), ['4', '3', '2']);
  assert.equal(home[0].detail, '第三集 · 1:07');
  assert.equal(home[1].chapterId, 'C');
  assert.deepEqual(recentActivity(books, comics, videos, 'book'), [home[1]]);
});

it('keeps music channels and playback results independent in the current session', () => {
  recordSourceResult('media', 'playlist', 'empty', 10);
  recordSourceResult('media', 'songList', 'unavailable', 15);
  recordSourceResult('media', 'play', 'playing');
  assert.deepEqual(sourceStatus('media').map(s => s.failed), [false, true, false]);
  recordSourceResult('media', 'play', 'error');
  assert.deepEqual(sourceStatus('media').map(s => s.failed), [false, true, true]);
});

it('persists a chapter range and skips ambiguous or missing chapters on resume', () => {
  const chapters = ['a', 'b', 'c', 'd'].map(id => ({ id, title: id }));
  const saved = JSON.stringify(snapshotChapters(chapters, 2, 2));
  assert.deepEqual(resolveChapters(chapters.slice().reverse(), saved), [chapters[1], chapters[2]]);
  assert.deepEqual(resolveChapters([chapters[1], chapters[1]], saved), [undefined, undefined]);
  assert.deepEqual(resolveChapters(chapters), chapters);
  assert.throws(() => snapshotChapters(chapters, 3, 3));
  assert.throws(() => snapshotChapters(chapters, 1, 0));
  assert.throws(() => snapshotChapters([...chapters, chapters[1]], 2, 1));
});

it('separates the three vertical regions and defaults to no episode swipe', () => {
  const options = { ...gestureDefaults };
  assert.equal(gestureAxis(11, -11, 0.1, options), undefined);
  assert.equal(gestureAxis(12, -8, 0.9, options), 'seek');
  assert.equal(gestureAxis(-4, 19, 0.1, options), 'brightness');
  assert.equal(gestureAxis(0, -23, 0.9, options), 'volume');
  assert.equal(gestureAxis(0, -72, 0.5, options), 'ignore');
  options.swipeEpisodes = true;
  options.volume = false;
  assert.equal(gestureAxis(0, -72, 0.5, options), 'episode');
  assert.equal(gestureAxis(0, -72, 0.9, options), 'ignore');
});

it('allows slow corrections and bounds the seek preview to the video and three minutes', () => {
  const slow = seekDelta(100, 800, 320, 3600, 1);
  const fast = seekDelta(100, 60, 320, 3600, 1);
  assert.ok(fast > slow && slow > 0);
  assert.equal(seekDelta(-100, 800, 320, 3600, 0.5), -slow / 2);
  assert.equal(seekTarget(40, -fast, 90), 0);
  assert.equal(seekTarget(40, 90, 90), 90);
  assert.equal(seekTarget(40, 400, 3600), 220);
  assert.equal(gestureTime(3611), '01:00:11');
});

it('restores the original playback rate once after a hold is released or cancelled', () => {
  const player = { playbackRate: 1.25 };
  beginHold(player, 2);
  assert.ok(isHolding(player));
  assert.equal(player.playbackRate, 2);
  endHold(player);
  assert.equal(player.playbackRate, 1.25);
  assert.ok(!isHolding(player));
  player.playbackRate = 1.5;
  endHold(player);
  assert.equal(player.playbackRate, 1.5);
});

it('keeps episode group boundaries stable when reversing a partial final group', () => {
  assert.deepEqual(episodeGroups(0, false), []);
  assert.deepEqual(episodeGroups(15, false), [{ start: 0, end: 15, label: '1–15' }]);
  const groups = episodeGroups(31, false);
  assert.deepEqual(groups.map(group => group.label), ['1–15', '16–30', '31']);
  assert.deepEqual(episodeGroups(31, true), [...groups].reverse());
  const ids = Array.from({ length: 31 }, (_, index) => index);
  assert.deepEqual(groups.flatMap(group => ids.slice(group.start, group.end)), ids);
});

it('offers only unique same-title episodes on other lines without changing progress', () => {
  const make = (id: string, ...titles: string[]): VideoResource => ({
    id,
    title: id,
    episodes: titles.map((title, i) => ({ id: String(i), title })),
  });
  const current = make('a', '第1集', '第2集');
  const other = make('b', ' 第2集 ', '第1集');
  const duplicate = make('c', '第2集', '第2集');
  const different = make('d', '第1集', '预告');
  const lines = [current, other, duplicate, different];
  const episode = current.episodes![1];
  episode.lastWatchPosition = 62;
  const alternatives = episodeAlternatives(lines, current, episode);
  assert.deepEqual(alternatives, [{ resource: other, episode: other.episodes![0] }]);
  assert.equal(other.episodes![0].lastWatchPosition, undefined);
  assert.deepEqual(episodeAlternatives(lines, duplicate, duplicate.episodes![0]), []);
});

it('sends the market query before pagination and discards a cancelled response', async () => {
  const controller = new AbortController();
  const query = { keyword: '  蓝色 + test  ', category: 'comic', sort: 'createdAt', state: 'all' } as const;
  const page = { data: [], limit: 10, total: 0, page: 2, totalPages: 0, supportsFilters: true };
  const load = createMarketLoader({
    getMarketSourceIds: async () => assert.fail('ordinary search does not require the ID index'),
    getMarketSource: async (params) => {
      assert.deepEqual(Object.fromEntries(new URLSearchParams(params.toString())), {
        sortBy: 'createdAt',
        includeEmpty: 'false',
        keyword: '蓝色 + test',
        type: 'comic',
        page: '2',
        limit: '10',
      });
      return page;
    },
  });
  assert.equal(await load(query, 2, new Set(), controller.signal), page);
  const pending = load(query, 2, new Set(), controller.signal);
  controller.abort();
  assert.equal(await pending, undefined);
});

it('paginates the local import filter in market order and only fetches the visible packages', async () => {
  const ids = Array.from({ length: 13 }, (_, i) => String(i).padStart(24, '0'));
  const imported = new Set([ids[0], ids[5], 'private']);
  const signal = new AbortController().signal;
  const query = { keyword: 'test', category: 'book', sort: 'thumbsUp', state: 'new' } as const;
  let indexes = 0;
  const requests: string[][] = [];
  const load = createMarketLoader({
    getMarketSourceIds: async (params) => {
      indexes++;
      assert.equal(params.get('type'), 'book');
      assert.equal(params.get('keyword'), 'test');
      assert.ok(!params.has('ids'));
      return ids;
    },
    getMarketSource: async (params) => {
      const requested = params.get('ids')!.split(',');
      requests.push(requested);
      const data = requested.map(_id => ({ _id } as MarketSource)).reverse();
      return { page: 1, total: data.length, limit: 10, totalPages: 1, data, supportsFilters: true };
    },
  });
  const page = await load(query, 2, imported, signal);
  assert.equal(page?.total, 11);
  assert.deepEqual(requests[0], [ids[12]]);
  imported.add(ids[12]);
  const clamped = await load(query, 2, imported, signal);
  assert.equal(clamped?.page, 1);
  assert.deepEqual(clamped?.data.map(i => i._id), ids.filter(id => !imported.has(id)));
  const known = await load({ ...query, state: 'imported' }, 1, imported, signal);
  assert.deepEqual(known?.data.map(i => i._id), [ids[0], ids[5], ids[12]]);
  assert.equal(indexes, 1);
  const empty = await load(query, 1, new Set(ids), signal, true);
  assert.equal(empty?.total, 0);
  assert.equal(requests.length, 3);
  assert.equal(indexes, 2);
});

it('falls back to the current page with an older market API', async () => {
  const page = { page: 1, total: 20, limit: 10, totalPages: 2, data: [] };
  const query = { keyword: 'blue', category: 'book', sort: 'thumbsUp', state: 'all' } as const;
  const load = createMarketLoader({
    getMarketSource: async () => page,
    getMarketSourceIds: async () => assert.fail('no ID index on an older server'),
  });
  const signal = new AbortController().signal;
  assert.equal(await load(query, 1, new Set(), signal), page);
  assert.equal(await load({ ...query, state: 'imported' }, 1, new Set(), signal), page);
});

it('refreshes the ID index once if the last package on a page is withdrawn', async () => {
  let calls = 0;
  const load = createMarketLoader({
    getMarketSourceIds: async () => ++calls === 1 ? ['gone'] : [],
    getMarketSource: async () => ({ page: 1, total: 0, totalPages: 0, limit: 10, data: [], supportsFilters: true }),
  });
  const result = await load(
    { category: '', keyword: '', sort: 'createdAt', state: 'new' },
    1,
    new Set(),
    new AbortController().signal,
  );
  assert.equal(result?.total, 0);
  assert.equal(calls, 2);
});

it('keeps the current detail loading through stale responses, cancellation and automatic retries', async () => {
  let loader!: ReturnType<typeof usePageDataLoader>;
  let failures = 0;
  await renderToString(createSSRApp({
    setup() {
      loader = usePageDataLoader({ maxRetries: 2, retryDelay: 1, onFailed: () => failures++ });
      return () => null;
    },
  }));

  let finishOld!: (ok: boolean) => void;
  let finishNew!: (ok: boolean) => void;
  const old = loader.run(() => new Promise(resolve => finishOld = resolve));
  const next = loader.run(() => new Promise(resolve => finishNew = resolve));
  finishOld(false);
  assert.equal(await old, false);
  assert.equal(loader.loading.value, true);
  loader.cancel();
  finishNew(true);
  assert.equal(await next, false);
  assert.equal(loader.interrupted.value, true);
  assert.equal(loader.loading.value, false);
  assert.equal(failures, 0);

  let calls = 0;
  assert.equal(await loader.run(async () => {
    assert.equal(loader.loading.value, true);
    return ++calls === 2;
  }), true);
  assert.equal(loader.interrupted.value, false);
  assert.equal(loader.loading.value, false);
  assert.equal(await loader.run(async () => false), false);
  assert.equal(failures, 1);
  assert.equal(loader.loading.value, false);
});
