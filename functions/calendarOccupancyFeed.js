'use strict';

/**
 * Occupancy feed for the WhatsApp agent (n8n): JSON array of `public_calendar` docs,
 * same shape as the legacy `calendarFeed` Cloud Run service, but cached.
 *
 * Why: the production database is Firestore Enterprise free tier (50k read units/day hard cap) and every
 * uncached call re-reads the whole collection (~140 docs). n8n calls the feed on every assistant turn.
 *
 * Caching:
 * - Occupancy is the same for every prospect, so all chats share ONE cache entry (`all`). Concurrent chats
 *   never evict each other and never trigger one read each.
 * - Optional `?unit=<calendar slug>` returns a filtered view of the same data, memoised under `unit:<slug>`
 *   (no extra Firestore read). The cache is a bounded Map (see MAX_ENTRIES) so many keys can coexist.
 * - Single-flight: simultaneous misses for the same key share one Firestore read.
 * - Stale-if-error: when Firestore fails (e.g. quota exhausted) a previous value up to STALE_MAX_MS old is served.
 */

const { logger } = require('firebase-functions');
const { createTtlCache } = require('./memoryTtlCache');

const CACHE_TTL_MS = 5 * 60 * 1000;
const STALE_MAX_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 100;

/** ll is pinned in its own cache so per-unit views can never evict it. */
const allCache = createTtlCache({ ttlMs: STALE_MAX_MS, maxEntries: 1 });
const unitCache = createTtlCache({ ttlMs: STALE_MAX_MS, maxEntries: MAX_ENTRIES });
const cacheFor = (key) => (key === 'all' ? allCache : unitCache);
/** @type {Map<string, Promise<unknown[]>>} */
const inflight = new Map();

function readEntry(key, now = Date.now()) {
  const entry = cacheFor(key).get(key, now);
  if (!entry) return null;
  return { ...entry, fresh: now - entry.at <= CACHE_TTL_MS };
}

function writeEntry(key, events, now = Date.now()) {
  cacheFor(key).set(key, { at: now, events }, now);
}

function normalizeUnit(raw) {
  const unit = String(raw || '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,80}$/.test(unit) ? unit : '';
}

async function loadAll(db, now) {
  const existing = inflight.get('all');
  if (existing) return existing;
  const p = (async () => {
    const snap = await db
      .collection('public_calendar')
      .where('type', 'in', ['reservation', 'blocked'])
      .get();
    const events = snap.docs.map((d) => d.data());
    writeEntry('all', events, now());
    return events;
  })();
  inflight.set('all', p);
  try {
    return await p;
  } finally {
    inflight.delete('all');
  }
}

/**
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {{ query?: Record<string, unknown> }} req
 * @param {{ now?: () => number }} [opts]
 */
async function handleCalendarOccupancyFeed(db, req, opts = {}) {
  const now = opts.now || Date.now;
  const unit = normalizeUnit(req?.query?.unit);
  const key = unit ? `unit:${unit}` : 'all';
  const forceRefresh = String(req?.query?.refresh || '') === '1';

  if (!forceRefresh) {
    const hit = readEntry(key, now());
    if (hit && hit.fresh) {
      return { status: 200, cacheState: 'hit', body: hit.events };
    }
    if (unit) {
      const all = readEntry('all', now());
      if (all && all.fresh) {
        const events = all.events.filter((e) => String(e.id) === unit);
        writeEntry(key, events, now());
        return { status: 200, cacheState: 'hit', body: events };
      }
    }
  }

  try {
    const all = await loadAll(db, now);
    const events = unit ? all.filter((e) => String(e.id) === unit) : all;
    if (unit) writeEntry(key, events, now());
    return { status: 200, cacheState: forceRefresh ? 'refresh' : 'miss', body: events };
  } catch (e) {
    logger.error('[calendarOccupancyFeed] firestore read failed', e.message || e, e.code || '');
    const own = readEntry(key, now());
    if (own) return { status: 200, cacheState: 'stale', body: own.events };
    const allStale = unit ? readEntry('all', now()) : null;
    if (allStale) {
      return { status: 200, cacheState: 'stale', body: allStale.events.filter((x) => String(x.id) === unit) };
    }
    return { status: 503, cacheState: 'error', body: { error: 'calendar_feed_failed', message: 'calendar unavailable' } };
  }
}

function _resetForTests() {
  allCache.clear();
  unitCache.clear();
  inflight.clear();
}

module.exports = {
  CACHE_TTL_MS,
  STALE_MAX_MS,
  MAX_ENTRIES,
  handleCalendarOccupancyFeed,
  _resetForTests,
};
