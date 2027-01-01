import assert from 'node:assert/strict';
import { it } from 'node:test';
import { sendWithTimeout } from '../../packages/fetch/src/sendWithTimeout';
import { askDownloadChoice, downloadOptions, finishDownloadChoice } from '../store/download/conflict';
import { resolveDownloadPlaylist, resolveSingleEpisode } from '../store/download/selection';
import { finishCollection, missingChunks, uniqueCollectionName } from '../store/download/utils';
import { videoResumeIssue } from '../store/download/videoResume';
import { beginListRequest, listAction } from './sourceListRequest';

it('rejects missing episodes despite duplicate or unrelated indexes', async () => {
  assert.equal(missingChunks(2, [0, 0, 2, 1000000]), 1);
  assert.equal(missingChunks(2, [1, 0]), 0);
  const deps = {
    loadTasks: async () => {},
    getTasks: () => [{
      id: 'test',
      title: 'test',
      sourceId: 'test',
      url: '',
      savePath: '',
      category: 'Video' as const,
      status: 'downloading' as const,
      downloadedSize: 1,
      totalSize: 0,
      completedChunks: [0],
      createdAt: 0,
    }],
  };
  await assert.rejects(finishCollection('test', 2, deps), /1\/2/);
  await assert.rejects(finishCollection('test', 0, deps), /没有可下载/);
});

it('settled requests release timers and abort listeners', async () => {
  const controller = new AbortController();
  let cancelled = 0;
  const cancel = () => {
    cancelled++;
  };
  assert.equal(await sendWithTimeout(async () => 123, cancel, 5, controller.signal), 123);
  await assert.rejects(sendWithTimeout(async () => {
    throw new Error('failed');
  }, cancel, 5, controller.signal), /failed/);
  controller.abort();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(cancelled, 0);
});

it('timeout and abort each cancel only once', async () => {
  let cancelled = 0;
  const cancel = () => {
    cancelled++;
  };
  const hanging = () => new Promise<void>(() => {});
  const controller = new AbortController();
  const result = sendWithTimeout(hanging, cancel, 1000, controller.signal);
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  await assert.rejects(sendWithTimeout(hanging, cancel, 5), /timeout/);
  assert.equal(cancelled, 2);
});

it('an older search cannot overwrite the latest result', async () => {
  const source = { value: '' };
  let release!: () => void;
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const action = listAction(async (signal, value: string) => {
    const request = beginListRequest(source, 'list', signal);
    const res = await request.run(async () => {
      if (value === 'old')
        await slow;
      return value;
    });
    if (request.current() && res)
      source.value = res;
  });
  const old = action('old');
  await Promise.resolve();
  await action('new');
  release();
  await old;
  assert.equal(source.value, 'new');
});

it('list versions isolate music channels and invalidate stale recommendations', () => {
  const song = {};
  const playlist = beginListRequest(song, 'playlist');
  const track = beginListRequest(song, 'songList');
  beginListRequest(song, 'songList');
  assert.equal(playlist.current(), true);
  assert.equal(track.current(), false);
  const book = {};
  const page = beginListRequest(book, 'list', undefined, 'fantasy');
  beginListRequest(book, 'list', undefined, 'other');
  assert.equal(page.current(), true);
  beginListRequest(book, 'list');
  assert.equal(page.current(), false);
});

it('assigns distinct filenames before starting concurrent or resumed downloads', () => {
  const names = new Map<string, number>();
  const titles = ['Episode', 'episode', 'Episode (1)', 'Episode'];
  const filenames = titles.map(name => uniqueCollectionName(names, name));
  assert.deepEqual(filenames, ['Episode', 'episode (1)', 'Episode (1) (1)', 'Episode (2)']);
});

it('limits requests across sources and skips cancelled work in the queue', async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = 0;
  const controller = new AbortController();
  const jobs = Array.from({ length: 16 }, () => {
    const request = beginListRequest({}, 'list', controller.signal);
    return request.run(async () => {
      started++;
      await blocked;
    });
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  controller.abort();
  release();
  await Promise.all(jobs);
  assert.equal(started, 8);
});

it('does not restart on dismissal or a second request', async () => {
  const choice = askDownloadChoice('paused', '一');
  assert.equal(await askDownloadChoice('completed', '二'), 'cancel');
  finishDownloadChoice();
  assert.equal(await choice, 'cancel');
  const active = askDownloadChoice('downloading', '一');
  finishDownloadChoice('restart');
  assert.equal(await active, 'cancel');
  assert.deepEqual(downloadOptions('occupied').actions.map(a => a.value), ['copy']);
  assert.deepEqual(downloadOptions('failed').actions.map(a => a.value), ['resume', 'view', 'restart']);
});

it('identifies disabled video subscriptions before resuming a single episode or collection', () => {
  const disabled = (id: string) => {
    assert.equal(id, 'original');
    return { name: '测试源', issue: 'disabled' as const };
  };
  const task = { id: 'video_coll_old', sourceId: 'original', extra: { videoId: 'video' } };
  const single = { ...task, id: 'video_single', extra: { ...task.extra, episodeId: 'episode' } };
  assert.deepEqual(videoResumeIssue(task, disabled, () => false), {
    kind: 'disabled',
    message: '视频源「测试源」已禁用',
    sourceId: 'original',
  });
  assert.equal(videoResumeIssue(single, disabled, () => true)?.kind, 'disabled');
  const enabled = () => ({ name: '测试源' });
  assert.equal(videoResumeIssue(single, enabled, () => true), undefined);
  assert.equal(videoResumeIssue(task, enabled, () => true), undefined);
});

it('distinguishes missing video metadata, removed sources and temporarily unavailable sources', () => {
  const task = { id: 'video_coll_1', sourceId: 's', extra: { videoId: 'v' } };
  const check = (input: Parameters<typeof videoResumeIssue>[0]) =>
    videoResumeIssue(input, () => ({ name: '', issue: 'missing' }), () => false);
  assert.equal(check(task)?.kind, 'missing');
  assert.equal(check({ ...task, extra: {} })?.kind, 'incomplete');
  assert.equal(check({ ...task, sourceId: '' })?.kind, 'incomplete');
  assert.equal(check({
    ...task,
    id: 'video_1',
    extra: { episodeId: 'e' },
  })?.kind, 'incomplete');
  assert.equal(videoResumeIssue(task, () => ({ name: '测试源' }), () => false)?.kind, 'unavailable');
  for (const id of ['video_direct', 'video_coll_1_sub_2', 'music_1'])
    assert.equal(check({ ...task, id }), undefined);
});

it('never falls back to another line or episode when resuming a video', () => {
  const lines = ['a', 'b'].map(id => ({ id, title: id, episodes: [{ id: '1', title: '第一集' }] }));
  assert.equal(resolveSingleEpisode(lines, 'b', '1').resource.id, 'b');
  assert.throws(() => resolveSingleEpisode(lines, 'a', '2'));
  assert.throws(() => resolveSingleEpisode(lines, 'missing', '1'));
  assert.throws(() => resolveSingleEpisode(lines, undefined, '1'));
  assert.equal(resolveSingleEpisode(lines.slice(1), undefined, '1').resource.id, 'b');
});

it('restores remote and local playlists independently when IDs overlap', () => {
  const shelf = (sourceId: string) => ({ playlist: { id: '1', sourceId } });
  const local = [shelf(''), shelf('create')];
  const remote = [shelf('a'), shelf('b'), shelf('create')];
  const pick = (source: string, kind?: string) => resolveDownloadPlaylist(local, remote, '1', source, kind).playlist;
  assert.equal(pick('local'), local[0].playlist);
  assert.equal(pick('create'), local[1].playlist);
  assert.equal(pick('b'), remote[1].playlist);
  assert.equal(pick('create', 'remote'), remote[2].playlist);
  assert.equal(pick('missing', 'remote'), undefined);
});
