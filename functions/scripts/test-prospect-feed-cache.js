'use strict';

/**
 * Unit test: in-memory cache for whatsappProspectFeed (no Firebase).
 */
const assert = require('assert');
const {
  readFeedCache,
  writeFeedCache,
  _resetFeedCacheForTests,
  CACHE_TTL_MS,
} = require('../whatsappProspectFeed');

_resetFeedCacheForTests();
assert.strictEqual(readFeedCache().hit, false, 'empty cache miss');

const body = { ok: true, count: 2, prospects: [{ id: 'a' }, { id: 'b' }] };
const t0 = Date.now();
writeFeedCache(body, t0);

const hit = readFeedCache(t0 + 1000);
assert.strictEqual(hit.hit, true, 'fresh hit');
assert.strictEqual(hit.body.count, 2);

const expired = readFeedCache(t0 + CACHE_TTL_MS + 1);
assert.strictEqual(expired.hit, false, 'expired miss');

_resetFeedCacheForTests();
console.log('OK test-prospect-feed-cache');
