'use strict';

/**
 * Unit test: in-memory cache for whatsappProspectFeed (no Firebase).
 */
const assert = require('assert');
const {
  handleWhatsAppProspectFeed,
  readFeedCache,
  writeFeedCache,
  _resetFeedCacheForTests,
  CACHE_TTL_MS,
} = require('../whatsappProspectFeed');

const TEST_KEY = 'test-whatsapp-key';

function fakeReq({ key = TEST_KEY, refresh = '1' } = {}) {
  return {
    method: 'GET',
    body: {},
    query: { refresh },
    get(name) {
      const n = String(name || '').toLowerCase();
      if (n === 'x-yamehome-key') return key;
      return '';
    },
  };
}

function fakeDb(prospects) {
  function collection(name) {
    if (name !== 'prospects') throw new Error(`unexpected collection: ${name}`);
    const api = {
      orderBy() {
        return api;
      },
      limit() {
        return api;
      },
      async get() {
        return {
          docs: prospects.map((row) => ({
            id: row.id,
            data: () => {
              const copy = { ...row };
              delete copy.id;
              return copy;
            },
          })),
        };
      },
    };
    return api;
  }
  return { collection };
}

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

(async () => {
  const db = fakeDb([
    {
      id: 'p-open',
      firstName: 'Aline',
      lastName: 'Mbarga',
      phone: '698557489',
      email: 'aline@example.com',
      apartmentName: 'MATERA YAMEHOME - CHAMBRE STANDARD',
      calendarSlug: 'matera-chambre-b',
      source: 'SITE_WEB',
      status: 'NOUVEAU',
      startDate: '2026-12-24',
      endDate: '2026-12-26',
      totalStayPrice: 39000,
      guestCount: 2,
      budget: 0,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      notes: 'internal note must stay omitted',
    },
  ]);
  const result = await handleWhatsAppProspectFeed(db, fakeReq(), TEST_KEY);
  assert.strictEqual(result.status, 200);
  assert.strictEqual(result.body.ok, true);
  assert.strictEqual(result.body.prospects.length, 1);
  const row = result.body.prospects[0];
  assert.strictEqual(row.status, 'NOUVEAU', 'feed must expose prospect status');
  assert.strictEqual(row.id, 'p-open');
  assert.strictEqual(row.firstName, 'Aline');
  assert.strictEqual(row.lastName, 'Mbarga');
  assert.strictEqual(row.phone, '698557489');
  assert.strictEqual(row.email, 'aline@example.com');
  assert.strictEqual(row.apartmentName, 'MATERA YAMEHOME - CHAMBRE STANDARD');
  assert.strictEqual(row.calendarSlug, 'matera-chambre-b');
  assert.strictEqual(row.source, 'SITE_WEB');
  assert.strictEqual(row.startDate, '2026-12-24');
  assert.strictEqual(row.endDate, '2026-12-26');
  assert.strictEqual(row.totalStayPrice, 39000);
  assert.strictEqual(row.nightlyRate, 17000, 'feed exposes the quoted nightly rate');
  assert.strictEqual(row.lodgingTotal, 34000);
  assert.strictEqual(row.deposit, 5000);
  assert.strictEqual(row.guestCount, 2);
  assert.strictEqual(row.budget, 0);
  assert.notStrictEqual(row.nightlyRate, row.budget, 'budget 0 is not the only price');
  assert.strictEqual(row.createdAt, '2026-12-01T10:00:00.000Z');
  assert.strictEqual(row.updatedAt, '2026-12-01T10:00:00.000Z');
  assert.strictEqual(row.notes, undefined, 'notes stay omitted');

  _resetFeedCacheForTests();
  const oneNightDb = fakeDb([
    {
      id: 'p-matera-one-night',
      firstName: 'Christian',
      lastName: 'Yamepi',
      phone: '698553168',
      apartmentName: 'MATERA YAMEHOME - CHAMBRE STANDARD',
      calendarSlug: 'matera-chambre-a',
      source: 'WHATSAPP',
      status: 'NOUVEAU',
      startDate: '2026-12-30',
      endDate: '2026-12-31',
      totalStayPrice: 22000,
      budget: 0,
      createdAt: '2026-12-27T22:38:59.549Z',
      updatedAt: '2026-12-27T22:38:59.549Z',
    },
  ]);
  const oneNight = await handleWhatsAppProspectFeed(oneNightDb, fakeReq(), TEST_KEY);
  const oneNightRow = oneNight.body.prospects[0];
  assert.strictEqual(oneNightRow.nightlyRate, 17000, 'one-night Matera standard shows 17000');
  assert.strictEqual(oneNightRow.lodgingTotal, 17000);
  assert.strictEqual(oneNightRow.deposit, 5000);
  assert.strictEqual(oneNightRow.budget, 0);
  assert.notStrictEqual(oneNightRow.nightlyRate, oneNightRow.budget);
  _resetFeedCacheForTests();
  console.log('OK test-prospect-feed-cache');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
