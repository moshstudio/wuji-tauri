import type { LineData } from './reader/types';
import type { DownloadTask } from '@/store/download/types';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { downloadPercent, groupDownloads, matchesDownload, remainingTime } from '@/store/download/progress';
import { RetryStrategy } from '@/views/video/composables/useRetryStrategy';
import { findTimelineIndexAtChar, findTimelineIndexAtTime } from './edge-tts/wordTimeline';
import { lyricIndex, orderedLyrics } from './lyricPosition';
import { playbackProgress } from './playbackProgress';
import { wrapParagraph } from './reader/reader-layout';
import { buildParagraphs, firstVisibleParagraph, indexParagraphPages, paginateLines, readerPageForPosition } from './readerContent';
import { shouldFastPathWebviewFallback } from './videoMediaType';

it('never opens local media proxies in a background WebView, even after type retries', () => {
  for (const url of [
    'http://127.0.0.1:1430/m3u8/%7B%7D/https%3A%2F%2Fcdn.test%2Findex.m3u8',
    'http://localhost:1431/proxy/_/https%3A%2F%2Fcdn.test%2Fstream',
  ]) {
    assert.equal(shouldFastPathWebviewFallback(url), false);
    const strategy = new RetryStrategy();
    const src = { url, type: 'm3u8' as const };
    assert.equal(strategy.decideOnError(src)?.type, 'switch-media-type');
    assert.equal(strategy.decideOnError(src)?.type, 'switch-media-type');
    assert.equal(strategy.decideOnError(src), null);
  }
  const url = 'https://player.test/watch/1';
  assert.equal(shouldFastPathWebviewFallback(url), true);
  assert.deepEqual(new RetryStrategy().decideOnError({ url }), { type: 'webview-fallback', originalUrl: url });
});

it('persists at most once per interval and flushes the last position on pause and teardown', () => {
  let time = 0;
  const writes: number[] = [];
  const progress = playbackProgress(p => writes.push(p), () => time);
  for (time = 250; time <= 12250; time += 250)
    progress.update(time / 1000);
  assert.deepEqual(writes, [5, 10]);
  progress.flush();
  progress.flush();
  assert.deepEqual(writes, [5, 10, 12.25]);
});

it('keeps valid seeks, ignores invalid media times and commits completion before another episode', () => {
  const writes: number[] = [];
  const progress = playbackProgress(p => writes.push(p));
  progress.update(84);
  for (const bad of [Infinity, Number.NaN, -1])
    progress.update(bad);
  progress.flush();
  progress.update(27);
  progress.flush();
  progress.update(98);
  progress.end();
  progress.flush();
  assert.deepEqual(writes, [84, 27, 0]);
});

it('preserves words, handles mixed line endings and presents one heading to the reader and TTS', () => {
  const title = '第 1 章';
  assert.deepEqual(buildParagraphs(title, '\n第1章\r\n第 1 章\rHello    world!\n　 3 月 8 日'), [title, 'Hello world!', '3 月 8 日']);
  assert.deepEqual(buildParagraphs(undefined, ' A B\n\n C '), ['A B', 'C']);
  assert.deepEqual(buildParagraphs(title, ''), []);
});

it('keeps grapheme clusters intact and exposes original character offsets even in narrow columns', () => {
  const clusters = ['书', '👨‍👩‍👧‍👦', '🇨🇳', 'e\u0301', '👍🏽', '𠮷', '。'];
  const text = clusters.join('');
  const lines = wrapParagraph(text, 3, false, 1, 10, 2, s => s.length * 10);
  assert.deepEqual(lines.map(line => line.text), clusters);
  for (const line of lines)
    assert.equal(text.slice(line.textIndex, line.textIndex + line.text.length), line.text);
  assert.equal(lines[0].pFirst, true);
  assert.equal(lines[lines.length - 1].pLast, true);
});

it('respects indentation, opening quotes, punctuation and mixed alphanumeric words', () => {
  const wrap = (text: string, width: number, indent = 0) =>
    wrapParagraph(text, 1, false, width, 1, indent, s => s.length).map(line => line.text);
  assert.deepEqual(wrap('春暖花开。', 4), ['春暖花', '开。']);
  assert.deepEqual(wrap('他说“你好”', 3), ['他说', '“你', '好”']);
  assert.deepEqual(wrap('第1章A2026结束', 6), ['第1章', 'A2026结', '束']);
  assert.deepEqual(wrap('天地玄黄宇宙', 4, 2), ['天地', '玄黄宇宙']);
  assert.deepEqual(wrap('WWWW', 2), ['WW', 'WW']);
});

it('bounds the number of width measurements for long runs of narrow characters', () => {
  const text = 'i'.repeat(2048);
  let measurements = 0;
  const lines = wrapParagraph(text, 1, false, 1024, 20, 0, (s) => {
    measurements++;
    return s.length;
  });
  assert.deepEqual(lines.map(line => line.text.length), [1024, 1024]);
  assert.ok(measurements < 50);
});

it('applies heading spacing once on the last line of a multi-line title', () => {
  const title = wrapParagraph('春风吹过山川', 0, true, 3, 1, 0, text => text.length);
  const pages = paginateLines([...title, readerLine(1)], {
    fontSize: 10,
    lineHeight: 1,
    titleSize: 10,
    titleHeight: 1,
    height: 22,
    pGap: 0,
    titleGap: 4,
  });
  assert.deepEqual(pages.map(page => page.map(line => line.text)), [['春风吹'], ['过山川'], ['阅读']]);
});

it('maps repeated words, gaps and the end of an audio timeline to the correct occurrence', () => {
  const words = Array.from({ length: 10000 }, (_, i) => ({
    startSec: i,
    endSec: i + 0.8,
    charStart: i * 3,
    charEnd: i * 3 + 2,
    text: '一样',
  }));
  assert.equal(findTimelineIndexAtTime(words, 9201.9), 9201);
  assert.equal(findTimelineIndexAtChar(words, 9201 * 3 + 1), 9201);
  assert.equal(findTimelineIndexAtChar(words, 9201 * 3 + 2), 9202);
  assert.equal(findTimelineIndexAtChar(words, 30000), 9999);
  assert.equal(findTimelineIndexAtChar([], 5), -1);
});

it('finds the first visible paragraph with logarithmic layout reads in long chapters', () => {
  let reads = 0;
  const result = firstVisibleParagraph(10000, (i) => {
    reads++;
    return (i + 1) * 40;
  }, 9876 * 40);
  assert.equal(result, 9876);
  assert.ok(reads <= 14);
  assert.equal(firstVisibleParagraph(0, () => 0, 0), -1);
  assert.equal(firstVisibleParagraph(5, i => i, 100), 4);
});

function readerLine(pIndex: number, textIndex = 0): LineData {
  return {
    pIndex,
    textIndex,
    lineIndex: 0,
    pFirst: textIndex === 0,
    pLast: false,
    isTitle: pIndex === 0,
    center: false,
    text: '阅读',
  };
}

it('keeps the same text in view across repeated font and viewport changes', () => {
  const wide = [[readerLine(0), readerLine(1)], [readerLine(1, 20), readerLine(2)]];
  const narrow = [[readerLine(0)], [readerLine(1)], [readerLine(1, 12)], [readerLine(1, 24)], [readerLine(2)]];
  const saved = { readingPage: 1, readingParagraph: 1, readingOffset: 20 };
  assert.equal(readerPageForPosition(narrow, saved), 2);
  assert.equal(readerPageForPosition(wide, saved), 1);
  assert.equal(readerPageForPosition(narrow, { ...saved, readingOffset: 24 }), 3);
  assert.equal(readerPageForPosition(narrow, { ...saved, readingOffset: 120 }), 3);
});

it('resumes a scrolled paragraph even when it starts halfway down a page', () => {
  const pages = [[readerLine(0), readerLine(1)], [readerLine(1, 10), readerLine(2)], [readerLine(3)]];
  assert.equal(readerPageForPosition(pages, { readingParagraph: 2 }), 1);
  assert.equal(readerPageForPosition(pages, { readingPage: 2, readingParagraph: 1 }), 0);
  assert.equal(readerPageForPosition(pages, { readingParagraph: 100 }), 2);
});

it('bounds legacy page-only progress and handles an empty or shortened chapter', () => {
  const pages = [[readerLine(0)], [readerLine(1)], [readerLine(2)]];
  assert.equal(readerPageForPosition([], { readingPage: 1 }), 0);
  assert.equal(readerPageForPosition(pages, { readingPage: 1 }), 1);
  assert.equal(readerPageForPosition(pages, { readingPage: 30 }), 2);
  for (const readingPage of [-1, Number.NaN, Infinity, 1.2])
    assert.equal(readerPageForPosition(pages, { readingPage }), 0);
});

const task: DownloadTask = {
  id: 'video_1',
  title: 'Far 山',
  url: '',
  sourceId: 'TV',
  category: 'Video',
  savePath: 'D:/Movie/01',
  status: 'downloading',
  totalSize: 1000,
  downloadedSize: 450,
  completedChunks: [],
  createdAt: 1,
};

it('applies download filters to visible tasks only, including path and source ID', () => {
  for (const word of ['山', 'far', 'movie', 'tv'])
    assert.ok(matchesDownload(task, 'Video', word));
  assert.equal(matchesDownload(task, 'Book', '山'), false);
  assert.equal(matchesDownload({ ...task, id: 'video_sub_1' }, '', ''), false);
});

it('does not double count completed chunks or retry metadata and waits for finalization', () => {
  const collection = { ...task, totalChunks: 4, completedChunks: [0, 0, 2, 1000000], chunkProgress: { 0: 0.8, 1: 0.5, 6: 1, 1000000: 0.5 } };
  assert.equal(downloadPercent(collection, true), 62);
  assert.equal(downloadPercent(task, false), 45);
  assert.equal(downloadPercent({ ...task, downloadedSize: 1200 }, false), 99);
  assert.equal(downloadPercent({ ...task, downloadedSize: -1 }, false), 0);
});

it('shows remaining time only for a known byte count with a measured speed', () => {
  const active = { ...task, bytesPerSecond: 10 };
  assert.equal(remainingTime(task, false), '');
  assert.equal(remainingTime(active, true), '');
  assert.equal(remainingTime(active, false), '约 55 秒');
  assert.equal(remainingTime({ ...active, totalSize: 0 }, false), '');
});

it('groups lines in one pass, reserving title spacing but ignoring paragraph gaps at page starts', () => {
  const lines = ['标题', 'abc', 'def', 'g', 'h'].map((text, i): LineData => ({
    text,
    isTitle: i === 0,
    pIndex: i === 0 ? 0 : i === 4 ? 2 : 1,
    pFirst: i === 1 || i === 4,
    pLast: i === 3 || i === 4,
    lineIndex: i,
    textIndex: 0,
    center: false,
  }));
  const layout = { fontSize: 10, lineHeight: 1, titleSize: 15, titleHeight: 1, height: 30, pGap: 2, titleGap: 4 };
  const pages = paginateLines(lines, layout);
  assert.deepEqual(pages.map(page => page.length), [1, 3, 1]);
  const tiny = paginateLines(lines, { ...layout, height: 1 });
  assert.deepEqual(tiny.flat(), lines);
  assert.equal(tiny.length, 5);
  const index = indexParagraphPages(paginateLines(lines, { ...layout, height: 20 }));
  assert.deepEqual(index.get(1)?.ranges, [
    { pageIndex: 1, charStart: 0, charEnd: 6 },
    { pageIndex: 2, charStart: 6, charEnd: 7 },
  ]);
  assert.equal(index.get(1)?.lines.map(line => line.text).join(''), 'abcdefg');
});

it('separates paused downloads from active and queued tasks within the filtered set', () => {
  const statuses: DownloadTask['status'][] = ['pending', { downloading: null }, 'paused', { paused: null }, { error: '' }, 'completed'];
  const tasks = statuses.map((status, i) => ({ id: String(i), status } as DownloadTask));
  const groups = groupDownloads(tasks);
  assert.deepEqual(groups.downloading, tasks.slice(0, 2));
  assert.deepEqual(groups.paused, tasks.slice(2, 4));
  assert.deepEqual(groups.failed, [tasks[4]]);
  assert.deepEqual(groups.completed, [tasks[5]]);
  assert.deepEqual(groupDownloads(tasks.slice(2)).downloading, []);
});

it('locates lyrics after a seek without changing the original timestamp order', () => {
  const raw = [10000, 1000, 3000].map(position => ({ position, lyric: String(position) }));
  const lines = orderedLyrics([...raw, { position: 9000, lyric: ' ' }]);
  assert.deepEqual(raw.map(row => row.position), [10000, 1000, 3000]);
  assert.equal(lyricIndex(lines, 0), -1);
  assert.equal(lyricIndex(lines, 2.8), 1);
  assert.equal(lyricIndex(lines, 40), 2);
  assert.equal(lyricIndex(lines, 1), 0);
  assert.equal(lyricIndex([], 2), -1);
});
