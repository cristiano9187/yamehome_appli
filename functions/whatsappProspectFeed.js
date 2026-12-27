'use strict';

/**
 * JSON lecture seule de la collection `prospects` pour injection dans le prompt WhatsApp (n8n).
 * Même auth que whatsappProspectLookup (X-Yamehome-Key).
 *
 * Cache process 15 min : évite ~300–500 lectures Firestore à chaque message WA.
 */

const crypto = require('crypto');
const { logger } = require('firebase-functions');
const { resolveProspectQuotedRate } = require('./prospectQuotedRate');

const MAX_DOCS = 300;
const CACHE_TTL_MS = 15 * 60 * 1000;

/** @type {{ at: number, body: object } | null} */
let feedCache = null;

function mapProspectDoc(doc) {
  const d = doc.data() || {};
  const quoted = resolveProspectQuotedRate(d);
  return {
    id: doc.id,
    firstName: d.firstName != null ? String(d.firstName) : '',
    lastName: d.lastName != null ? String(d.lastName) : '',
    phone: d.phone != null ? String(d.phone) : '',
    email: d.email != null ? String(d.email) : '',
    apartmentName: d.apartmentName != null ? String(d.apartmentName) : '',
    calendarSlug: d.calendarSlug != null ? String(d.calendarSlug) : '',
    source: d.source != null ? String(d.source) : '',
    status: d.status != null ? String(d.status) : '',
    startDate: d.startDate != null ? String(d.startDate) : '',
    endDate: d.endDate != null ? String(d.endDate) : '',
    totalStayPrice:
      d.totalStayPrice != null && d.totalStayPrice !== '' ? Number(d.totalStayPrice) : null,
    nightlyRate: quoted.nightlyRate,
    lodgingTotal: quoted.lodgingTotal,
    deposit: quoted.deposit,
    guestCount: d.guestCount != null && d.guestCount !== '' ? Number(d.guestCount) : null,
    budget: d.budget != null && d.budget !== '' ? Number(d.budget) : null,
    createdAt: d.createdAt != null ? String(d.createdAt) : '',
    updatedAt: d.updatedAt != null ? String(d.updatedAt) : '',
  };
}

/** @returns {{ hit: boolean, body?: object }} */
function readFeedCache(now = Date.now()) {
  if (!feedCache || !feedCache.body) return { hit: false };
  if (now - feedCache.at > CACHE_TTL_MS) return { hit: false };
  return { hit: true, body: feedCache.body };
}

function writeFeedCache(body, now = Date.now()) {
  feedCache = { at: now, body };
}

/** Test-only */
function _resetFeedCacheForTests() {
  feedCache = null;
}

/**
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {import('firebase-functions').Request} req
 * @param {string} expectedKey
 */
async function handleWhatsAppProspectFeed(db, req, expectedKey) {
  const expected = String(expectedKey || '').trim();
  const headerKey = req.get('x-yamehome-key') || req.get('X-Yamehome-Key') || '';
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const qKey =
    (typeof req.query?.key === 'string' && req.query.key) ||
    (typeof body.key === 'string' ? body.key : '') ||
    headerKey;

  if (!expected || !qKey || expected.length !== String(qKey).trim().length) {
    return { status: 401, body: { ok: false, error: 'unauthorized' } };
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(qKey).trim(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { status: 401, body: { ok: false, error: 'unauthorized' } };
  }

  const forceRefresh =
    String(req.query?.refresh || body.refresh || '') === '1' ||
    String(req.query?.refresh || body.refresh || '').toLowerCase() === 'true';

  try {
    if (!forceRefresh) {
      const cached = readFeedCache();
      if (cached.hit && cached.body) {
        return {
          status: 200,
          body: {
            ...cached.body,
            cache: 'hit',
            cacheTtlSec: Math.round(CACHE_TTL_MS / 1000),
          },
        };
      }
    }

    const snap = await db.collection('prospects').orderBy('updatedAt', 'desc').limit(MAX_DOCS).get();
    let prospects = snap.docs.map(mapProspectDoc);
    // Fallback if updatedAt index missing / empty order
    if (!prospects.length) {
      const snap2 = await db.collection('prospects').limit(MAX_DOCS).get();
      prospects = snap2.docs.map(mapProspectDoc);
      prospects.sort((x, y) =>
        String(y.updatedAt || y.createdAt || '').localeCompare(
          String(x.updatedAt || x.createdAt || ''),
        ),
      );
      prospects = prospects.slice(0, MAX_DOCS);
    }

    const payload = {
      ok: true,
      kind: 'prospects_feed',
      count: prospects.length,
      generatedAt: new Date().toISOString(),
      prospects,
      cache: 'miss',
      cacheTtlSec: Math.round(CACHE_TTL_MS / 1000),
    };
    writeFeedCache(payload);
    return { status: 200, body: payload };
  } catch (e) {
    logger.error('[whatsappProspectFeed]', e.message || e, e.code || '');
    const stale = readFeedCache();
    // If orderBy failed, try unordered once
    if (e.code === 9 || /index|FAILED_PRECONDITION/i.test(String(e.message || ''))) {
      try {
        const snap = await db.collection('prospects').limit(MAX_DOCS).get();
        let prospects = snap.docs.map(mapProspectDoc);
        prospects.sort((x, y) =>
          String(y.updatedAt || y.createdAt || '').localeCompare(
            String(x.updatedAt || x.createdAt || ''),
          ),
        );
        const payload = {
          ok: true,
          kind: 'prospects_feed',
          count: prospects.length,
          generatedAt: new Date().toISOString(),
          prospects,
          cache: 'miss',
          cacheTtlSec: Math.round(CACHE_TTL_MS / 1000),
        };
        writeFeedCache(payload);
        return { status: 200, body: payload };
      } catch (e2) {
        logger.error('[whatsappProspectFeed] fallback', e2.message || e2);
      }
    }
    if (stale.hit && stale.body) {
      return {
        status: 200,
        body: {
          ...stale.body,
          cache: 'stale_on_error',
          cacheWarning: String(e.message || e),
        },
      };
    }
    return {
      status: 500,
      body: { ok: false, error: 'feed_failed', detail: String(e.message || e) },
    };
  }
}

module.exports = {
  handleWhatsAppProspectFeed,
  readFeedCache,
  writeFeedCache,
  _resetFeedCacheForTests,
  CACHE_TTL_MS,
  MAX_DOCS,
};
