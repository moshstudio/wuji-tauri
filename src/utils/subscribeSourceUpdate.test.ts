import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMarketRequestQueue } from './marketRequest';
import {
  formatSubscribeSourcesUpdateNotify,
  isMarketSourceUnavailableMessage,
  marketFailureReason,
  parseServerErrorMessage,
  readMarketSource,
} from './subscribeSourceUpdate';

describe('market request queue', () => {
  function setup() {
    let time = 0;
    const starts: number[] = [];
    const queue = createMarketRequestQueue(() => time, async (ms) => {
      time += ms;
    });
    function send(responses: Response[], current = () => true) {
      return queue(async () => {
        starts.push(time);
        return responses.shift();
      }, current);
    }
    return { starts, send };
  }

  it('paces a batch of 13 packages and 71 items', async () => {
    const { starts, send } = setup();
    await Promise.all(Array.from({ length: 84 }, () => send([new Response()])));
    assert.deepEqual(starts, Array.from({ length: 84 }, (_, i) => i * 100));
  });

  it('lets a slow request overlap other reads while limiting concurrency', async () => {
    let time = 0;
    const queue = createMarketRequestQueue(() => time, async (ms) => {
      time += ms;
    });
    const starts: number[] = [];
    const gates: (() => void)[] = [];
    const tasks = Array.from({ length: 4 }, () => queue(async () => {
      starts.push(time);
      await new Promise<void>((resolve) => {
        gates.push(resolve);
      });
      return new Response();
    }, () => true));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(starts, [0, 100, 200]);
    gates[1]();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(starts, [0, 100, 200, 300]);
    gates.forEach(release => release());
    await Promise.all(tasks);
  });

  it('honors the longest server cooldown and preserves the successful body', async () => {
    const { starts, send } = setup();
    const response = await send([
      new Response(null, { status: 429, headers: { 'Retry-After-short': '1', 'Retry-After-long': '4' } }),
      new Response(null, { status: 429, headers: { 'Retry-After': '2' } }),
      new Response('ok'),
    ]);
    assert.equal(await response?.text(), 'ok');
    assert.deepEqual(starts, [0, 4000, 6000]);
  });

  it('bounds retries, shares cooldown with the next request and leaves 401 alone', async () => {
    const { starts, send } = setup();
    const response = await send(Array.from({ length: 3 }, () => new Response('limited', { status: 429 })));
    assert.equal(await response?.text(), 'limited');
    assert.match(marketFailureReason(response?.status), /429/);
    assert.equal((await send([new Response(null, { status: 401 })]))?.status, 401);
    assert.deepEqual(starts, [0, 1000, 3000, 7000]);
  });

  it('drops retries after account changes during cooldown', async () => {
    let active = true;
    const queue = createMarketRequestQueue(() => 0, async () => {
      active = false;
    });
    let calls = 0;
    const response = await queue(async () => {
      calls++;
      return new Response(null, { status: 429 });
    }, () => active);
    assert.equal(response, undefined);
    assert.equal(calls, 1);
  });
});

describe('subscribeSourceUpdate messages', () => {
  it('detects banned and private source errors', () => {
    assert.equal(
      parseServerErrorMessage({ message: '该源已被封禁' }),
      '该源已被封禁',
    );
    assert.equal(isMarketSourceUnavailableMessage('该源已被封禁'), true);
    assert.equal(isMarketSourceUnavailableMessage('该源未公开'), true);
    assert.equal(isMarketSourceUnavailableMessage('服务器发生错误'), false);
  });

  it('formats single banned source as 该源无法更新', () => {
    assert.deepEqual(
      formatSubscribeSourcesUpdateNotify({
        updatingOne: true,
        failed: [],
        unavailable: ['被封禁的源'],
        skippedExclusive: [],
      }),
      { type: 'warning', message: '该源无法更新' },
    );
  });

  it('keeps batch update result when some sources cannot update', () => {
    assert.deepEqual(
      formatSubscribeSourcesUpdateNotify({
        updatingOne: false,
        failed: [],
        unavailable: ['被封禁的源'],
        skippedExclusive: [],
      }),
      { type: 'warning', message: '被封禁的源 无法更新' },
    );
    assert.deepEqual(
      formatSubscribeSourcesUpdateNotify({
        updatingOne: false,
        failed: [],
        unavailable: ['A', 'B'],
        skippedExclusive: [],
      }),
      { type: 'warning', message: '更新完成，2 个订阅源无法更新' },
    );
  });
});

describe('readMarketSource', () => {
  it('handles missing, empty and malformed packages from old and new servers', async () => {
    for (const response of [
      new Response(null, { status: 404 }),
      new Response(''),
      new Response('not json'),
      Response.json(null),
      Response.json({ _id: 'empty', sourceContents: [] }),
      Response.json({ _id: 'missing' }),
    ]) {
      assert.equal(await readMarketSource(response), undefined);
    }
  });

  it('keeps a usable package intact', async () => {
    const source = { _id: 'valid', sourceContents: [{ _id: 'item' }] };
    assert.deepEqual(await readMarketSource(Response.json(source)), source);
  });
});
