'use strict';

const assert = require('assert');
const {
  handleCalendarOccupancyFeed,
  _resetForTests,
  CACHE_TTL_MS,
  MAX_ENTRIES,
} = require('../calendarOccupancyFeed');

const DOCS = [
  { id: 'unit-a', start: '2026-12-20', end: '2026-12-25', type: 'reservation', ref_id: 'r1' },
  { id: 'unit-b', start: '2026-12-21', end: '2026-12-22', type: 'blocked', ref_id: 'b1' },
  { id: 'unit-c', start: '2026-12-23', end: '2026-12-24', type: 'reservation', ref_id: 'r2' },
  { id: 'unit-d', start: '2026-12-26', end: '2026-12-27', type: 'reservation', ref_id: 'r3' },
];

function fakeDb(state) {
  return {
    collection(name) {
      assert.strictEqual(name, 'public_calendar');
      const q = {
        where() {
          return q;
        },
        async get() {
          state.reads += 1;
          if (state.fail) throw Object.assign(new Error('quota'), { code: 8 });
          await new Promise((r) => setTimeout(r, 5));
          return { docs: DOCS.map((d) => ({ data: () => ({ ...d }) })) };
        },
      };
      return q;
    },
  };
}

(async () => {
  let t = 1_000_000;
  const opts = { now: () => t };
  const state = { reads: 0, fail: false };
  const db = fakeDb(state);

  _resetForTests();
  const burst = await Promise.all(
    [1, 2, 3, 4, 5].map(() => handleCalendarOccupancyFeed(db, { query: {} }, opts)),
  );
  assert.strictEqual(state.reads, 1, '5 concurrent chats must share one Firestore read');
  burst.forEach((r) => {
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.length, DOCS.length);
  });

  const units = ['unit-a', 'unit-b', 'unit-c', 'unit-d'];
  const filtered = await Promise.all(
    units.map((u) => handleCalendarOccupancyFeed(db, { query: { unit: u } }, opts)),
  );
  assert.strictEqual(state.reads, 1, 'unit views are derived from the shared entry, no extra read');
  filtered.forEach((r, i) => {
    assert.strictEqual(r.body.length, 1);
    assert.strictEqual(r.body[0].id, units[i]);
  });
  for (const u of units) {
    const again = await handleCalendarOccupancyFeed(db, { query: { unit: u } }, opts);
    assert.strictEqual(again.cacheState, 'hit', `${u} still cached alongside the others`);
  }
  assert.strictEqual(state.reads, 1);

  t += CACHE_TTL_MS + 1;
  const afterTtl = await handleCalendarOccupancyFeed(db, { query: {} }, opts);
  assert.strictEqual(afterTtl.cacheState, 'miss');
  assert.strictEqual(state.reads, 2, 'TTL expiry triggers exactly one new read');

  t += CACHE_TTL_MS + 1;
  state.fail = true;
  const stale = await handleCalendarOccupancyFeed(db, { query: {} }, opts);
  assert.strictEqual(stale.status, 200);
  assert.strictEqual(stale.cacheState, 'stale');
  assert.strictEqual(stale.body.length, DOCS.length);

  _resetForTests();
  const failing = await handleCalendarOccupancyFeed(db, { query: {} }, opts);
  assert.strictEqual(failing.status, 503);

  _resetForTests();
  state.fail = false;
  state.reads = 0;
  for (let i = 0; i < MAX_ENTRIES + 20; i += 1) {
    await handleCalendarOccupancyFeed(db, { query: { unit: `unit-${i}` } }, opts);
  }
  assert.strictEqual(state.reads, 1, 'many keys, one underlying read');

  console.log('OK test-calendar-occupancy-feed');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
