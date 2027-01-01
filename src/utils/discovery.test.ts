import type { CachedChapter } from './offlineBooks';
import type { BatchState } from './sourceBatch';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { SourceType } from '@wuji-tauri/source-extension/enums';
import { createHotTopics } from '@/store/hotTopicsStore';
import { filterMedia, mediaRows, rankRecommendations, rememberMedia, selectedMedia } from './discovery';
import { offlineBooks, restoreReadingPosition, resumeChapter } from './offlineBooks';
import { comicCandidates, findReaderItem, loadComicCatalog, matchComicChapter, readerSearchTitle, refreshComicCatalog } from './readerSources';
import { checkResults, failedCheckSources, isFailure, runSourceBatch } from './sourceBatch';
import { checkEntries, checkFailure, checkOutcome, sameCheckSource } from './sourceCheck';
import { forgetSourceCheck, recordSourceResult, sourceStatus } from './sourceHealth';
import { LIST_REQUEST_CONCURRENCY, searchOutcome } from './sourceListRequest';

function hotBoard(title: string) {
  const url = 'https://example.org/story';
  return {
    data: [{ id: 1, title, author: '', timestamp: 0, hot: 0, url, mobileUrl: url }],
    updateTime: '2026-12-29T01:00:00Z',
  };
}

it('loads only the selected hot source and isolates late responses and repeated loads', async () => {
  const calls: string[] = [];
  let finish!: () => void;
  const slow = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const hot = createHotTopics(async (id) => {
    calls.push(id);
    if (id === 'zhihu')
      await slow;
    return hotBoard(id);
  });
  const first = hot.load();
  await hot.load();
  hot.active.value = 'juejin';
  await hot.load();
  finish();
  await first;
  assert.equal(hot.current.value?.items[0].title, 'juejin');
  hot.active.value = 'zhihu';
  await hot.load();
  assert.equal(hot.current.value?.items[0].title, 'zhihu');
  assert.deepEqual(calls, ['zhihu', 'juejin']);
});

it('retains the previous hot list on a failed or empty refresh and can retry', async () => {
  let attempt = 0;
  const hot = createHotTopics(async (_, refresh) => {
    if (!refresh)
      return hotBoard('old');
    if (++attempt === 1)
      throw new Error('offline');
    if (attempt === 2)
      return { data: [], updateTime: '' };
    return hotBoard('new');
  });
  await hot.load();
  for (let i = 0; i < 2; i++) {
    await hot.load(true);
    assert.equal(hot.current.value?.failed, true);
    assert.equal(hot.current.value?.items[0].title, 'old');
  }
  await hot.load(true);
  assert.equal(hot.current.value?.failed, false);
  assert.equal(hot.current.value?.items[0].title, 'new');
});

const source = { id: 'books', type: SourceType.Book, name: '远山', url: '' };
const old = { id: 'old', sourceId: source.id, title: '旧书', tags: ['悬疑'], author: '小林' };
const items = [
  { id: 'a', sourceId: source.id, title: '春', author: 'Sunny' },
  { id: 'b', sourceId: source.id, title: '夏', author: '小林' },
  { id: 'c', sourceId: source.id, title: '秋', tags: '悬疑、冒险' },
];

it('deduplicates grouped results within a source and combines type, author and source filters', () => {
  const books = mediaRows('book', source, [{ list: items }, {}, { list: [items[0]] }]);
  const comics = mediaRows('comic', { ...source, id: 'other' }, { list: [items[0]] });
  const rows = [...books, ...comics];
  assert.equal(books.length, 3);
  assert.deepEqual(mediaRows('book', source, { list: items }, 2), books.slice(0, 2));
  assert.equal(new Set(rows.map(item => item.key)).size, 4);
  assert.equal(filterMedia(rows, 'all', '', ' sUnNy ').length, 2);
  assert.deepEqual(filterMedia(rows, 'comic', 'other', '春'), comics);
  assert.deepEqual(filterMedia(rows, 'book', 'other', '春'), []);
  assert.equal(filterMedia(rows, 'all', 'books', '远山').length, 3);
});

it('handles malformed source responses without hiding usable groups', () => {
  assert.equal(searchOutcome([null, { list: 'not a list' }]), 'unavailable');
  assert.equal(searchOutcome([null, { list: [] }]), 'empty');
  assert.equal(searchOutcome([{}, { list: items }]), 'matches');
  const invalid = { id: 'song', name: '乐曲', artists: 'unknown' };
  const rows = mediaRows('song', source, { list: [null, invalid] } as unknown as import('./discovery').ListData);
  assert.equal(rows[0].title, '乐曲');
  assert.equal(rows[0].subtitle, '');
});

it('uses local history without mutating recommendation lists and excludes already read titles', () => {
  const rows = mediaRows('book', source, { list: [old, ...items] });
  const sorted = rankRecommendations(rows, [{ kind: 'book', item: old, time: 100 }]);
  assert.deepEqual(sorted.map(r => r.title), ['夏', '秋', '春']);
  assert.deepEqual(rankRecommendations(rows, []), rows);
  assert.equal(rows[0].title, old.title);
});

it('keeps detail selection scoped to the original source and media kind', () => {
  const [row] = mediaRows('book', source, { list: items });
  rememberMedia(row);
  assert.equal(selectedMedia('book', 'books', 'a'), items[0]);
  assert.equal(selectedMedia('comic', 'books', 'a'), undefined);
  assert.equal(selectedMedia('book', 'other', 'a'), undefined);
});

it('distinguishes valid empty lists, failures and timeouts and keeps checks separate from searches', async () => {
  const jobs = ['empty', 'failure', 'timeout'].map(id => ({ id, state: 'idle' as BatchState, elapsed: 0 }));
  const controller = new AbortController();
  await runSourceBatch(jobs, controller.signal, async (job) => {
    if (job.id === 'failure')
      throw new Error('offline');
    if (job.id === 'timeout')
      await new Promise(resolve => setTimeout(resolve, 35));
    return { list: [] };
  }, (job, result) => {
    if (job.state !== 'timeout')
      job.state = searchOutcome(result);
    recordSourceResult(job.id, 'check', job.state, job.elapsed);
  }, 8);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.deepEqual(jobs.map(job => job.state), ['empty', 'unavailable', 'timeout']);
  assert.deepEqual(jobs.map(job => isFailure(job.state)), [false, true, true]);
  recordSourceResult('timeout', 'list', 'matches');
  assert.deepEqual(sourceStatus('timeout').map(entry => entry.failed), [true, false]);
});

it('stops dispatch after cancellation and prevents late results from updating the new batch', async () => {
  const controller = new AbortController();
  const jobs = Array.from({ length: 72 }, () => ({ state: 'idle' as BatchState }));
  let started = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const oldRun = runSourceBatch(jobs, controller.signal, async () => {
    if (++started === LIST_REQUEST_CONCURRENCY)
      controller.abort();
    await gate;
    return true;
  }, () => assert.fail('stale response'));
  await new Promise(resolve => setTimeout(resolve, 0));
  release();
  await oldRun;
  assert.equal(started, LIST_REQUEST_CONCURRENCY);
  const retried = jobs.slice(0, 1);
  await runSourceBatch(retried, new AbortController().signal, async () => true, () => {});
  assert.equal(retried[0].state, 'matches');
});

function entry(id: string, cacheId: string, chapterIndex?: number): CachedChapter {
  return {
    book_id: 'book',
    book_name: '书',
    source_id: cacheId,
    cache_book_id: cacheId,
    chapter_id: id,
    chapter_name: id,
    cache_chapter_id: id,
    chapter_index: chapterIndex,
  };
}

it('keeps offline books from different sources apart and handles out-of-order writes and legacy indexes', () => {
  const entries = [entry('3', 'A', 0), entry('10', 'B'), entry('2', 'B'), entry('1', 'A', 1)];
  const books = offlineBooks(entries, Number);
  assert.deepEqual(books.map(b => b.sourceId), ['A', 'B']);
  assert.deepEqual(books.map(b => b.chapters.map(c => c.id)), [['3', '1'], ['2', '10']]);
  assert.equal(entries[1].chapter_id, '10');
});

it('shares reading progress even when the latest chapter is not cached and migrates older bookmarks only as a fallback', () => {
  const [book] = offlineBooks([entry('2', 'A'), entry('5', 'A')], Number);
  const shared = { id: '4', title: '4', readingPage: 6 };
  const legacy = { chapter: '5', readingPage: 3, readingParagraph: 24 };
  assert.equal(resumeChapter(book, shared, legacy), shared);
  assert.equal(resumeChapter(book, undefined, { chapter: '3' }), book.chapters[0]);
  const saved = resumeChapter(book, undefined, legacy);
  book.chapters.forEach(ch => restoreReadingPosition(ch, saved));
  assert.equal(book.chapters[0].readingPage, undefined);
  assert.equal(book.chapters[1].readingPage, 3);
  assert.equal(book.chapters[1].readingParagraph, 24);
  restoreReadingPosition(book.chapters[1], { ...saved, readingOffset: 37 });
  assert.equal(book.chapters[1].readingOffset, 37);
  restoreReadingPosition(book.chapters[1], saved);
  assert.equal(book.chapters[1].readingOffset, undefined);
});

it('detects gaps from catalog positions, preferring them to titles even for reverse numbering', () => {
  const [book] = offlineBooks([entry('8', 'A', 4), entry('10', 'A', 0), entry('9', 'A', 1)], Number);
  assert.deepEqual([...book.gaps], ['8']);
  const [legacy] = offlineBooks([entry('1', 'A'), entry('2', 'A'), entry('5', 'A')], Number);
  assert.deepEqual([...legacy.gaps], ['5']);
  const [unknown] = offlineBooks([entry('序', 'A'), entry('尾声', 'A')], () => undefined);
  assert.deepEqual([...unknown.gaps], ['尾声']);
});

it('filters checks by source name, separates stopped jobs and keeps the default order intact', () => {
  const jobs = [
    { state: 'matches', elapsed: 3000, source: { name: 'Music' } },
    { state: 'stopped', source: { name: 'Music' } },
    { state: 'timeout', elapsed: 15000, source: { name: 'Music' } },
    { state: 'unavailable', elapsed: 500, source: { name: 'Book' } },
    { state: 'empty', elapsed: 2999, source: { name: 'Music' } },
  ] as const;
  const input = [...jobs];
  const rows = checkResults(input, ' music ', true);
  assert.deepEqual(rows.slow, [jobs[2], jobs[0]]);
  assert.deepEqual(rows.failed, [jobs[2]]);
  assert.deepEqual(rows.stopped, [jobs[1]]);
  assert.deepEqual(rows.empty, [jobs[4]]);
  assert.deepEqual(checkResults(input, '', false).all, jobs);
});

it('targets only visible failed sources and counts shared song and playlist switches once', () => {
  const music = { name: '音乐' };
  const book = { name: '书籍' };
  const jobs = [
    { state: 'timeout', source: music },
    { state: 'unavailable', source: music },
    { state: 'unavailable', source: book },
    { state: 'stopped', source: { name: '音乐 A' } },
    { state: 'empty', source: { name: '音乐 B' } },
    { state: 'matches', source: { name: '音乐 C' }, elapsed: 4000 },
  ] satisfies { state: BatchState; source: { name: string }; elapsed?: number }[];
  const results = checkResults(jobs, '音乐', false);
  assert.deepEqual([...failedCheckSources(jobs)], [music, book]);
  assert.deepEqual([...failedCheckSources(results.all)], [music]);
  assert.equal(failedCheckSources(results.slow).size, 0);
});

it('keeps disabled results through sync and identifies a new script even after an in-place edit', () => {
  const music = { ...source, type: SourceType.Song, disable: false, code: 'original' };
  const pack = { url: '', disable: false, detail: { id: 'a', name: '唱片', urls: [music], version: 1 } };
  const entries = [...checkEntries([pack]).values()];
  assert.deepEqual(entries.map(entry => entry.kind), ['song', 'playlist']);
  music.disable = true;
  const synced = [...checkEntries([structuredClone(pack)]).values()];
  assert.ok(synced.every((item, i) => sameCheckSource(entries[i], item)));
  const jobs = synced.map(entry => ({ ...entry, state: 'timeout' as const, elapsed: 15000 }));
  const rows = checkResults(jobs, '唱片', true);
  assert.equal(rows.failed.length, 2);
  assert.deepEqual(rows.disabled, rows.failed);
  assert.equal(failedCheckSources(rows.failed).size, 0);
  for (const item of [{ code: 'edited' }, { url: 'new' }]) {
    Object.assign(music, item);
    assert.equal(sameCheckSource(entries[0], [...checkEntries([pack]).values()][0]), false);
    Object.assign(music, { code: 'original', url: '' });
  }
  pack.detail.version++;
  assert.equal(sameCheckSource(entries[0], [...checkEntries([pack]).values()][0]), false);
});

it('separates packs with identical source IDs and respects a disabled parent', () => {
  const first = { url: '', disable: true, detail: { id: 'a', name: 'A', urls: [source], version: 1 } };
  const second = { url: '', disable: false, detail: { ...first.detail, id: 'b', name: 'B', urls: [{ ...source }] } };
  const entries = [...checkEntries([first, second]).values()];
  assert.deepEqual(entries.map(entry => entry.disabled), [true, false]);
  assert.equal(sameCheckSource(entries[0], entries[1]), false);
  assert.equal(checkEntries([]).size, 0);
  recordSourceResult('one', 'check', 'matches', 20, 'a');
  recordSourceResult('one', 'check', 'timeout', 15000, 'b');
  assert.equal(sourceStatus('one', 'a')[0].failed, false);
  assert.equal(sourceStatus('one', 'b')[0].failed, true);
  forgetSourceCheck('one', 'b');
  assert.equal(sourceStatus('one', 'b').length, 0);
  assert.equal(sourceStatus('one', 'a').length, 1);
});

it('excludes partially failing music even when the healthy channel is filtered out', () => {
  const failed = { state: 'timeout' as const, source };
  for (const state of ['matches', 'empty', 'stopped', 'idle'] as const) {
    const jobs = [failed, { state, source }];
    const results = checkResults(jobs, '', false);
    assert.deepEqual(results.partial, [failed]);
    assert.equal(failedCheckSources(results.failed, jobs).size, 0);
  }
});

it('classifies invalid lists, valid empties, usable groups and safe failure messages', () => {
  assert.equal(checkOutcome({ list: [{}] }).reason, '列表格式异常');
  assert.equal(checkOutcome({ list: [null, { title: '  ' }] }).state, 'unavailable');
  assert.equal(checkOutcome({ list: [] }).state, 'empty');
  assert.equal(checkOutcome([]).state, 'empty');
  assert.equal(checkOutcome([null, { list: [{ name: '歌曲' }] }]).state, 'matches');
  assert.equal(checkOutcome({ list: [{ cover: ['picture'] }] }).state, 'matches');
  assert.equal(checkFailure(new Error('HTTP 403: private body')), '访问受限 403');
  assert.equal(checkFailure(new Error('network error')), '网络异常');
  assert.equal(checkFailure(new SyntaxError('JSON')), '解析失败');
});

it('releases occupied slots on stop without waiting for uncooperative requests', { timeout: 2000 }, async () => {
  const batch = new AbortController();
  let started = 0;
  let aborted = 0;
  const jobs = Array.from({ length: LIST_REQUEST_CONCURRENCY }, () => ({ state: 'idle' as BatchState }));
  await runSourceBatch(jobs, batch.signal, async (_, __, signal) => {
    signal.addEventListener('abort', () => aborted++);
    if (++started === jobs.length)
      batch.abort();
    return new Promise(() => {});
  }, () => assert.fail('accepted stale response'));
  assert.equal(aborted, jobs.length);
  await runSourceBatch(jobs, new AbortController().signal, async () => true, () => {});
  assert.ok(jobs.every(job => job.state === 'matches'));
});

it('cancels only the changed source during a batch', { timeout: 2000 }, async () => {
  const first = new AbortController();
  const jobs = [{ state: 'idle' as BatchState, cancelSignal: first.signal }, { state: 'idle' as BatchState }];
  const completed: number[] = [];
  await runSourceBatch(jobs, new AbortController().signal, async (job) => {
    if (job === jobs[0])
      return new Promise(() => {});
    first.abort();
    return true;
  }, job => completed.push(jobs.indexOf(job)));
  assert.deepEqual(completed, [1]);
});

it('checks all switch-source groups and keeps the book author filter', () => {
  const target = { id: 'one', sourceId: 'a', title: '春', author: 'Jun Li' };
  const wrong = { ...target, sourceId: 'b', author: 'another author' };
  const expected = { ...wrong, author: 'junli' };
  const groups = [{ list: [] }, { list: [wrong] }, { list: [expected] }];
  assert.equal(findReaderItem(groups, target, 'book'), expected);
  assert.equal(findReaderItem(groups, target, 'comic'), wrong);
  assert.equal(findReaderItem(groups[0], target, 'comic'), undefined);
});

it('matches 北派盗墓笔记 when the current source repeats the title as the author', () => {
  const target = { id: 'old', sourceId: 'a', title: '北派盗墓笔记', author: '北派盗墓笔记' };
  const hit = { id: 'book', sourceId: 'b', title: '北派盗墓笔记', author: '云峰' };
  const groups = { list: [hit] };
  assert.equal(findReaderItem(groups, target, 'book'), hit);
  assert.equal(findReaderItem({ list: [target] }, hit, 'book'), target);
  assert.equal(findReaderItem(groups, { ...target, author: '未知' }, 'book'), hit);
  assert.equal(findReaderItem(groups, { ...target, author: '其他作者' }, 'book'), undefined);
  assert.equal(findReaderItem(groups, { ...target, title: '北派盗墓笔记续集' }, 'book'), undefined);
});

it('prefers a verified author to missing metadata across result groups', () => {
  const target = { id: 'old', sourceId: 'a', title: '北派盗墓笔记', author: '云峰' };
  const unknown = { ...target, sourceId: 'b', author: '' };
  const hit = { ...unknown, id: 'book', title: ' 《北派 盗墓笔记》 ', author: '作者：云峰 492.95万字' };
  assert.equal(findReaderItem([{ list: [unknown] }, { list: [hit] }], target, 'book'), hit);
  assert.equal(findReaderItem({ list: [unknown] }, target, 'book'), unknown);
});

it('distinguishes matching comic chapters from positional fallbacks', () => {
  const current = { id: '2', title: '第二话' };
  const first = { id: 'a', title: '第一话' };
  const next = { id: 'b', title: '续篇' };
  const original = [first, current];
  assert.deepEqual(matchComicChapter([{ ...current, id: 'x' }], current, original), { chapter: { ...current, id: 'x' }, exact: true });
  assert.deepEqual(matchComicChapter([first, next], current, original), { chapter: next, exact: false });
  assert.equal(matchComicChapter([first], current, original), undefined);
  assert.equal(matchComicChapter([first], current), undefined);
});

it('matches comic status labels without treating sequels or other editions as the same title', () => {
  const target = { id: '1', sourceId: 'a', title: '《山海》【连载中】', author: '山海' };
  const hit = { id: '2', sourceId: 'b', title: '山 海（已完结）', author: '画社' };
  const other = ['山海 第二季', '山海（彩色版）', '山海传'].map(title => ({ ...hit, title }));
  assert.equal(findReaderItem({ list: other }, target, 'comic'), undefined);
  assert.equal(findReaderItem([{ list: other }, { list: [hit] }], target, 'comic'), hit);
});

it('matches comic episodes by title and number before unrelated IDs and reversed positions', () => {
  const current = { id: '1', title: '第58话 寻医' };
  const wrong = { id: '1', title: '第59话' };
  const right = { id: '2', title: '第 ０５８ 話' };
  const decimal = { id: '3', title: '第58.5话' };
  assert.deepEqual(matchComicChapter([wrong, decimal, right], current, [current]), { chapter: right, exact: true });
  assert.equal(matchComicChapter([wrong, decimal], current, [current]), undefined);
  assert.equal(matchComicChapter([wrong, { ...right, title: '第58话（上）' }, { ...decimal, title: '第58话（下）' }], current, [current]), undefined);
  assert.equal(matchComicChapter([wrong], { ...current, title: '番外 1' }, [current]), undefined);
});

it('checks distinct same-title comic catalogs in author order and stops after a usable match', async () => {
  const target = { id: 'old', sourceId: 'a', title: '《山海》 [更新至第 58 话]', author: '甲' };
  const hit = { id: 'good', sourceId: 'b', title: '山海', author: '画社' };
  const broken = { ...hit, id: 'broken', author: '甲' };
  const empty = { ...broken, id: 'empty' };
  const candidates = comicCandidates([{ list: [hit, broken] }, { list: [broken, empty, { ...hit, id: 'last' }] }], target);
  assert.equal(readerSearchTitle(target.title, 'comic'), '山海');
  const tried: string[] = [];
  const result = await loadComicCatalog(candidates, async (item) => {
    tried.push(item.id);
    if (item.id === 'broken')
      throw new Error('unavailable');
    return { ...item, chapters: item.id === 'empty' ? [] : [{ id: 'c1', title: '第1话' }] };
  }, () => true);
  assert.deepEqual(tried, ['broken', 'empty', 'good']);
  assert.equal(result?.id, 'good');
  let active = true;
  const cancelled = await loadComicCatalog(candidates, async (item) => {
    assert.equal(item.id, 'broken');
    active = false;
    return null;
  }, () => active);
  assert.equal(cancelled, undefined);
});

it('updates an outdated destination shelf without losing other comic pages or mixing sources', () => {
  const saved = { id: 'same', sourceId: 'b', title: '山海', chapters: [{ id: 'old', title: '第57话', readingPage: 8 }] };
  const fresh = { ...saved, chapters: [{ id: 'old', title: '第57话' }, { id: 'new', title: '第58话', readingPage: 3 }] };
  refreshComicCatalog(saved, { ...fresh, sourceId: 'a' });
  assert.equal(saved.chapters.length, 1);
  refreshComicCatalog(saved, fresh);
  assert.deepEqual(saved.chapters.map(c => c.readingPage), [8, 3]);
  assert.equal(fresh.chapters[0].readingPage, undefined);
});
