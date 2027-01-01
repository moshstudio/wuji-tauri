import assert from 'node:assert/strict';
import { it } from 'node:test';
import { shouldRevealCover } from './coverMotion';

it('reveals a slow cover once across virtual card remounts', () => {
  assert.equal(shouldRevealCover('slow', 160, false), true);
  assert.equal(shouldRevealCover('slow', 240, false), false);
  assert.equal(shouldRevealCover('other', 80, false), true);
});

it('keeps cached, instant and inline images still', () => {
  assert.equal(shouldRevealCover('cached', 300, true), false);
  assert.equal(shouldRevealCover('quick', 35, false), false);
  assert.equal(shouldRevealCover('quick', 130, false), false);
  assert.equal(shouldRevealCover('data:image/jpeg;base64,abcd', 200, false), false);
});
