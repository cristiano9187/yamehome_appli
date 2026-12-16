'use strict';

const assert = require('assert');
const { handleWhatsAppReceiptLookup } = require('../whatsappReceiptLookup');
const { createTtlCache } = require('../memoryTtlCache');

const cache = createTtlCache({ ttlMs: 1000, maxEntries: 2 });
cache.set('a', 1, 0);
cache.set('b', 2, 0);
cache.set('c', 3, 0);
assert.strictEqual(cache.get('a', 1), undefined, 'oldest entry evicted');
assert.strictEqual(cache.get('c', 500), 3);
assert.strictEqual(cache.get('c', 2000), undefined, 'expired');

let queries = 0;
let selected = null;
const fakeDb = {
  collection() {
    const q = {
      where() {
        return q;
      },
      select(...fields) {
        selected = fields;
        return q;
      },
      limit() {
        return q;
      },
      async get() {
        queries += 1;
        return { empty: true, docs: [] };
      },
    };
    return q;
  },
};

const req = (extra = {}) => ({
  get: () => 'secret',
  query: { phone: '237612345678', today: '2026-12-16', ...extra },
  body: {},
});

(async () => {
  const first = await handleWhatsAppReceiptLookup(fakeDb, req(), 'secret');
  assert.strictEqual(first.status, 200);
  assert.strictEqual(first.body.cache, 'miss');
  const afterFirst = queries;
  assert.ok(afterFirst > 0);
  assert.ok(selected && selected.includes('startDate') && !selected.includes('signature'));

  const second = await handleWhatsAppReceiptLookup(fakeDb, req(), 'secret');
  assert.strictEqual(second.body.cache, 'hit');
  assert.strictEqual(queries, afterFirst, 'cache hit must not hit Firestore');

  const forced = await handleWhatsAppReceiptLookup(fakeDb, req({ refresh: '1' }), 'secret');
  assert.strictEqual(forced.body.cache, 'miss');
  assert.ok(queries > afterFirst);
  console.log('OK test-receipt-lookup-cache');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
