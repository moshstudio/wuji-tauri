import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { createPosterQueue, fetchPoster } from '@wuji-tauri/components/utils/posterQueue.ts';
import { SourceType } from '@wuji-tauri/source-extension/enums';
import { hasTruncatedCovers, restoreLegacyCovers } from '@wuji-tauri/source-extension/video/legacyCovers.ts';
import { ref } from 'vue';
import { createSearchSession } from '../hooks/useSourceSearch';
import { createChapterReader } from './chapterReader';
import { SimpleLRUCache } from './lruCache';
import { createSharedTask } from './sharedTask';
import { beginListRequest, LIST_REQUEST_CONCURRENCY } from './sourceListRequest';
import { reconcileSourceList } from './subscribeSourceUpdate';
import { findSpeechParagraph } from './tts/paragraphs';
import { loadForPlayback, readVoiceStream } from './tts/voiceStream';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

it('repairs the old video cover cutoff without changing unrelated extensions or valid caches', () => {
  const id = 'M9lvHSvkNaU0eYIM7901z';
  const legacy = { id, version: '1.3.1', _coverLimit: 12 };
  for (const source of [{ ...legacy, id: 'other' }, { ...legacy, version: '1.3.2' }]) {
    restoreLegacyCovers(source);
    assert.equal(source._coverLimit, 12);
  }
  restoreLegacyCovers(legacy);
  const list = Array.from({ length: 23 }, (_, index) => ({
    id: String(index),
    title: 'test',
    sourceId: id,
    cover: index < 12 ? 'cover' : '',
  }));
  assert.equal(list.filter((_, i) => i < legacy._coverLimit).length, list.length);
  assert.equal(hasTruncatedCovers(id, [{ list, page: 1 }]), true);
  assert.equal(hasTruncatedCovers('other', { list, page: 1 }), false);
  list[12].cover = 'cover';
  assert.equal(hasTruncatedCovers(id, { list, page: 1 }), false);
});

it('reserves capacity for other poster hosts and removes cancelled waiters', async () => {
  const schedule = createPosterQueue();
  const blocked = gate();
  const started: string[] = [];
  const abort = new AbortController();
  const tasks = ['a', 'a', 'a', 'a', 'b', 'b', 'c'].map((host, index) =>
    schedule(host, index === 3 ? abort.signal : new AbortController().signal, async () => {
      started.push(host);
      await blocked.wait;
    }));
  await setImmediate();
  assert.deepEqual(started, ['a', 'a', 'a', 'b', 'b']);
  abort.abort();
  await assert.rejects(tasks[3], { name: 'AbortError' });
  blocked.release();
  await Promise.allSettled(tasks);
  assert.deepEqual(started, ['a', 'a', 'a', 'b', 'b', 'c']);
});

it('lets newly scrolled cards pass slow rows without giving retries the extra slot', async () => {
  let now = 0;
  const schedule = createPosterQueue(() => now);
  const { signal } = new AbortController();
  const slow = gate();
  const jobs = Array.from({ length: 3 }, () => schedule('host', signal, () => slow.wait));
  const started: string[] = [];
  now = 500;
  const retry = schedule('host', signal, async () => started.push('retry'), true);
  const next = schedule('host', signal, async () => started.push('new'));
  await setImmediate();
  assert.deepEqual(started, ['new']);
  slow.release();
  await Promise.all([...jobs, retry, next]);
  assert.deepEqual(started, ['new', 'retry']);
});

it('releases a stalled poster on timeout and never retries after unmount', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controller = new AbortController();
  const requests: AbortSignal[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, options: RequestInit) => {
    const signal = options.signal!;
    requests.push(signal);
    return new Promise<Response>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const result = fetchPoster('https://a.test/a', 'http://127.0.0.1/proxy', controller.signal);
  await setImmediate();
  t.mock.timers.tick(2500);
  await setImmediate();
  assert.equal(requests.length, 2);
  assert.equal(requests[0].aborted, true);
  assert.equal(requests[1].aborted, false);
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(requests[1].aborted, true);
  const pending = new AbortController();
  const cancelled = fetchPoster('https://a.test/b', 'http://127.0.0.1/proxy', pending.signal);
  await setImmediate();
  pending.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.equal(requests.length, 3);
});

it('retries transient poster failures once but rejects HTML and permanent errors immediately', async (t) => {
  const responses = [
    new Response(null, { status: 503 }),
    new Response('payload', { headers: { 'content-type': 'image/png' } }),
    new Response(null, { status: 403 }),
    new Response('error', { headers: { 'content-type': 'text/html' } }),
    new Response(null, { status: 502 }),
    new Response(null, { status: 502 }),
  ];
  const stub = t.mock.method(globalThis, 'fetch', async () => responses.shift()!);
  const load = () => fetchPoster('https://a.test/a', 'http://127.0.0.1/proxy', new AbortController().signal);
  assert.equal((await load())?.size, 7);
  assert.equal(stub.mock.calls.length, 2);
  assert.equal(await load(), null);
  assert.equal(await load(), null);
  assert.equal(stub.mock.calls.length, 4);
  assert.equal(await load(), null);
  assert.equal(stub.mock.calls.length, 6);
});

it('gives the retry its own body timeout after a slow response header', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const headers = gate();
  const body = gate();
  let attempt = 0;
  let retrySignal: AbortSignal | undefined;
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    if (++attempt === 1)
      return new Response(null, { status: 503 });
    retrySignal = options.signal!;
    await headers.wait;
    return new Response(new ReadableStream({
      async start(stream) {
        await body.wait;
        stream.enqueue(new Uint8Array([1]));
        stream.close();
      },
    }));
  });
  const result = fetchPoster('https://a.test', 'http://127.0.0.1/proxy', new AbortController().signal);
  await setImmediate();
  t.mock.timers.tick(9000);
  headers.release();
  await setImmediate();
  t.mock.timers.tick(12000);
  assert.equal(retrySignal?.aborted, false);
  body.release();
  assert.equal((await result)?.size, 1);
});

it('shares pending tasks, retries errors and isolates invalidated completions', async () => {
  const tasks = createSharedTask<string, boolean>();
  const blocked = gate();
  const old = tasks.run('x', async (current) => {
    await blocked.wait;
    return current();
  });
  assert.equal(tasks.run('x', async () => false), old);
  tasks.invalidate('x');
  const next = gate();
  const fresh = tasks.run('x', async (current) => {
    await next.wait;
    return current();
  });
  blocked.release();
  assert.equal(await old, false);
  assert.equal(tasks.run('x', async () => false), fresh);
  next.release();
  assert.equal(await fresh, true);
  await assert.rejects(tasks.run('x', async () => {
    throw new Error('offline');
  }), /offline/);
  assert.equal(await tasks.run('x', async () => true), true);
});

it('enforces count and byte limits for 0 keys, replacements, deletes and oversized entries', () => {
  const cache = new SimpleLRUCache<number, string>(2, { maxWeight: 6, weight: text => text.length });
  cache.set(0, 'aa');
  cache.set(1, 'bb');
  cache.set(2, 'cc');
  assert.equal(cache.has(0), false);
  assert.equal(cache.get(1), 'bb');
  cache.set(3, 'yyyy');
  assert.equal(cache.has(2), false);
  cache.set(3, 'a');
  cache.set(1, 'xxxxx');
  assert.equal(cache.get(3), 'a');
  cache.set(1, 'oversize');
  assert.equal(cache.has(1), false);
  assert.equal(cache.get(3), 'a');
  cache.set(0, '123456');
  assert.equal(cache.has(3), false);
  cache.delete(0);
  cache.set(1, 'xyz');
  cache.clear();
  cache.set(2, '123');
  cache.set(3, '456');
  assert.equal(cache.get(2), '123');
  assert.equal(cache.get(3), '456');
});

const source = { item: { id: 's', name: 'test', url: '', type: SourceType.Book } };
const chapters = ['a', 'b', 'c', 'd'].map(id => ({ id, title: id }));
const book = { id: 'book', title: 'test', sourceId: source.item.id, chapters };
const background = { cacheMoreChapters: false };

it('coalesces foreground, download and prefetch reads and stops when the reader moves', async () => {
  const blocked = gate();
  const fetched: string[] = [];
  const saved: string[] = [];
  const reader = createChapterReader({
    getCached: async () => undefined,
    async fetchChapter(_source, _book, chapter) {
      fetched.push(chapter.id);
      await blocked.wait;
      return chapter.id;
    },
    save: async (_book, chapter) => { saved.push(chapter.id); },
    prefetchCount: () => 10,
  });

  const preload = reader.cacheBookChapters(source, book, chapters[0]);
  const download = reader.bookRead(source, book, chapters[1], background);
  const foreground = reader.bookRead(source, book, chapters[1]);
  reader.stopChapterPrefetch();
  blocked.release();
  assert.deepEqual(await Promise.all([preload, download, foreground]), [undefined, 'b', 'b']);
  assert.deepEqual(fetched, ['b']);
  assert.deepEqual(saved, ['b']);
  await reader.cacheBookChapters(source, book, chapters[1]);
  assert.deepEqual(fetched, ['b', 'c', 'd']);
});

it('keeps a late chapter response from replacing a manual refresh', async () => {
  const blocked = gate();
  const started = gate();
  let calls = 0;
  const writes: string[] = [];
  const reader = createChapterReader({
    getCached: async () => undefined,
    async fetchChapter() {
      if (++calls > 1)
        return 'fresh';
      started.release();
      await blocked.wait;
      return 'old';
    },
    save: async (_book, _chapter, content, force) => {
      assert.equal(force, true);
      writes.push(content);
    },
    prefetchCount: () => 0,
  });
  const old = reader.bookRead(source, book, chapters[0], background);
  await started.wait;
  assert.equal(await reader.bookRead(source, book, chapters[0], { refresh: true }), 'fresh');
  blocked.release();
  await old;
  assert.deepEqual(writes, ['fresh']);
});

it('discards pending search work on keyword change and invalidates queued recommendations', async () => {
  const sources = ref(Array.from({ length: 120 }, (_, i) => ({
    item: { id: String(i), name: String(i) },
    list: 'home',
  })));
  const keyword = ref('old');
  const blocked = gate();
  const home = beginListRequest(sources.value[119], 'list');
  let oldCalls = 0;
  let newCalls = 0;
  const session = createSearchSession(sources, keyword, async () => {}, {
    async list(item, query, signal) {
      const request = beginListRequest(item, 'list', signal);
      if (query === 'old') {
        oldCalls++;
        await blocked.wait;
      }
      else {
        newCalls++;
      }
      if (request.current())
        item.list = query;
      return 'matches';
    },
  });
  const old = session.search();
  assert.equal(home.current(), false);
  assert.equal(oldCalls, LIST_REQUEST_CONCURRENCY);
  keyword.value = 'new';
  await session.search();
  blocked.release();
  await old;
  assert.equal(oldCalls, LIST_REQUEST_CONCURRENCY);
  assert.equal(newCalls, 120);
  assert.ok(sources.value.every(item => item.list === 'new'));
  session.restore();
  assert.ok(sources.value.every(item => item.list === 'home'));
});

it('limits simultaneous search work and only schedules failed channels once on double retry', async () => {
  const sources = ref(Array.from({ length: 25 }, (_, i) => ({ item: { id: String(i), name: String(i) } })));
  let active = 0;
  let peak = 0;
  let attempts = 0;
  let offline = true;
  const session = createSearchSession(sources, ref('find'), async () => {}, {
    async playlist() {
      attempts++;
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return offline ? 'unavailable' : 'matches';
    },
    async songList() {
      return 'empty';
    },
  });
  await session.search();
  offline = false;
  await Promise.all([session.retry(), session.retry()]);
  assert.equal(attempts, 50);
  assert.ok(peak <= LIST_REQUEST_CONCURRENCY);
  assert.equal(session.entries.value.filter(entry => entry.state === 'matches').length, 25);
});

it('skips separators without changing paragraph numbers or offsets in spoken text', () => {
  const lines = ['前文.....', '……', '', '　— ✦ —　', '“.....好！”', '１２３', '...', 'A', '***'];
  const textAt = (i: number) => lines[i];
  assert.deepEqual(findSpeechParagraph(textAt, 0, 1), { index: 0, content: lines[0], offset: 1 });
  assert.deepEqual(findSpeechParagraph(textAt, 0, 2), { index: 4, content: lines[4], offset: 0 });
  assert.equal(findSpeechParagraph(textAt, 5)?.index, 5);
  assert.equal(findSpeechParagraph(textAt, 6)?.index, 7);
  assert.equal(findSpeechParagraph(textAt, 8), undefined);
});

it('does not request punctuation or return an empty speech result for caching', async () => {
  const stream = new EventEmitter();
  const options = { voice: 'test', voiceLocale: 'zh-CN' };
  let requests = 0;
  const client = {
    async toStream() {
      requests++;
      return stream;
    },
    close() {},
  };
  for (const text of ['.....', '……', '　', '\u200B——！'])
    assert.equal(await readVoiceStream(client, text, options), undefined);
  assert.equal(requests, 0);
  const pending = readVoiceStream(client, '正文', options);
  await Promise.resolve();
  stream.emit('end', []);
  assert.equal(await pending, undefined);
  assert.equal(requests, 1);
});

it('retries interrupted speech, limits attempts and cancels stale retries', { timeout: 3000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const audio = { blob: new Blob(['audio']), timeline: [] };
  let attempts = 0;
  const load = async () => ++attempts === 2 ? audio : undefined;
  const pending = loadForPlayback(load, () => true);
  await setImmediate();
  t.mock.timers.tick(400);
  assert.equal(await pending, audio);
  assert.equal(attempts, 2);

  let active = true;
  const stopped = loadForPlayback(load, () => active);
  await setImmediate();
  active = false;
  t.mock.timers.tick(400);
  assert.equal(await stopped, undefined);
  assert.equal(attempts, 3);

  const failed = loadForPlayback(load, () => true);
  await setImmediate();
  t.mock.timers.tick(400);
  await setImmediate();
  t.mock.timers.tick(1200);
  assert.equal(await failed, undefined);
  assert.equal(attempts, 6);
});

it('combines audio chunks once and preserves word timing and byte offsets', async () => {
  const stream = new EventEmitter();
  const pending = readVoiceStream({
    toStream: async () => stream,
    close: () => assert.fail('normal end should let the client close itself'),
  }, '你好', { voice: 'test', voiceLocale: 'zh-CN' });
  await Promise.resolve();
  stream.emit('data', Uint8Array.of(0, 1, 2, 3).subarray(1, 3));
  stream.emit('data', Uint8Array.of(4));
  stream.emit('end', [{ Type: 'WordBoundary', Data: {
    Offset: 0,
    Duration: 10000000,
    text: { Text: '好', Length: 1 },
  } }]);
  stream.emit('close');
  const audio = await pending;
  assert.ok(audio);
  assert.equal(audio.blob.type, 'audio/mpeg');
  assert.deepEqual([...new Uint8Array(await audio.blob.arrayBuffer())], [1, 2, 4]);
  assert.equal(audio.timeline[0].charStart, 1);
  assert.equal(audio.timeline[0].endSec, 1);
});

it('releases a stalled speech stream and ignores a late completion', async () => {
  const stream = new EventEmitter();
  let closed = 0;
  const result = await readVoiceStream({
    toStream: async () => stream,
    close: () => { closed++; },
  }, 'test', { voice: 'test', voiceLocale: 'en' }, 5);
  assert.equal(result, undefined);
  stream.emit('end', []);
  assert.equal(closed, 1);
});

it('preserves recommendation objects while reconciling updates, new sources and removals', () => {
  const stable = { item: { ...source.item, id: 'stable' }, list: ['saved'] };
  const updated = { item: { ...source.item, id: 'updated', code: 'old' } };
  const removed = { item: { ...source.item, id: 'removed' } };
  const demo = { item: { ...source.item, id: 'testBook', code: 'test' } };
  const current = [stable, updated, removed, demo, { item: { ...source.item, id: 'latest' } }];
  const items = [
    { ...source.item, id: 'added' },
    { ...updated.item, code: 'new' },
    { ...stable.item, name: 'renamed' },
    { ...source.item, id: 'added', name: 'last' },
  ];
  const changes = reconcileSourceList(current, items);
  assert.deepEqual(changes.added, ['added']);
  assert.deepEqual(changes.removed, ['removed', 'latest']);
  assert.deepEqual(changes.updated, ['updated']);
  assert.equal(changes.sources[0], stable);
  assert.equal(stable.item.name, 'renamed');
  assert.equal(updated.item.code, 'new');
  assert.equal(changes.sources[2], demo);
  assert.equal(changes.sources[3].item.name, 'last');
  const same = reconcileSourceList(changes.sources, items);
  assert.equal(same.sources, changes.sources);
  assert.deepEqual(same.updated, []);
});
