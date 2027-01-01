import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isHlsVideoSource, unwrapLocalPlayerProxyUrl } from './videoPlaybackProxy';

const original = 'https://media.example/play?token=abc';
const proxy = (headers: string) => `http://127.0.0.1:1430/m3u8/${encodeURIComponent(headers)}/${encodeURIComponent(original)}`;

it('preserves native JSON headers and accepts old proxy URLs', () => {
  const headers = { 'Referer': 'https://page.example/', 'User-Agent': 'Test (KHTML, like Gecko)' };
  assert.deepEqual(unwrapLocalPlayerProxyUrl(proxy(JSON.stringify(headers))), { headers, url: original, wasM3u8: true });
  assert.deepEqual(unwrapLocalPlayerProxyUrl(proxy('Referer:https://page.example/'))?.headers, { Referer: headers.Referer });
  assert.deepEqual(unwrapLocalPlayerProxyUrl(proxy('_'))?.headers, {});
  assert.equal(unwrapLocalPlayerProxyUrl(proxy('{broken')), null);
});

it('recognizes HLS without file extensions and ignores misleading query strings', () => {
  assert.ok(isHlsVideoSource({ url: original, type: 'hls' }));
  assert.ok(isHlsVideoSource({ url: original, type: 'm3u8' }));
  assert.ok(isHlsVideoSource({ url: proxy('_') }));
  assert.ok(!isHlsVideoSource({ url: 'https://media.example/movie.mp4?from=test.m3u8', type: 'mp4' }));
});
