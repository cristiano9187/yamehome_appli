'use strict';

/**
 * Lookup lecture seule `receipts` + `archives` par téléphone WhatsApp (n8n).
 * Auth : header X-Yamehome-Key = secret WHATSAPP_PROSPECT_LOOKUP_KEY (même clé que prospects).
 */

const crypto = require('crypto');
const { logger } = require('firebase-functions');
const { createTtlCache } = require('./memoryTtlCache');
const {
  digitsOnly,
  normalizeWaPhoneQuery,
  expandPhoneForms,
  phoneQueryChunks,
  todayDouala,
  aggregateReceiptDocs,
  toStayInfo,
  buildClientSummary,
} = require('./whatsappReceiptLookupCore');

/**
 * Champs réellement utilisés par `sanitizeReceiptRow` — évite de rapatrier signature / pièces jointes
 * (documents lourds = beaucoup d'unités de lecture sur la base Enterprise free tier).
 */
const RECEIPT_LOOKUP_FIELDS = [
  'receiptId',
  'firstName',
  'lastName',
  'phone',
  'apartmentName',
  'calendarSlug',
  'startDate',
  'endDate',
  'status',
  'grandTotal',
  'totalPaid',
  'remaining',
  'staySegments',
];

/** Un même numéro WA envoie plusieurs messages d'affilée : on ne relit pas Firestore à chaque tour. */
const LOOKUP_CACHE_TTL_MS = 10 * 60 * 1000;
const lookupCache = createTtlCache({ ttlMs: LOOKUP_CACHE_TTL_MS, maxEntries: 300 });

/**
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {string} phoneDigits
 * @param {string} today
 */
async function lookupReceiptsByPhone(db, phoneDigits, today) {
  const chunks = phoneQueryChunks(phoneDigits);
  /** @type {Map<string, object>} */
  const byId = new Map();

  async function queryCollection(name) {
    for (const chunk of chunks) {
      if (!chunk.length) continue;
      const snap = await db
        .collection(name)
        .where('phone', 'in', chunk)
        .select(...RECEIPT_LOOKUP_FIELDS)
        .get();
      snap.docs.forEach((doc) => {
        const data = doc.data() || {};
        byId.set(`${name}:${doc.id}`, {
          id: doc.id,
          ...data,
          _source: name,
        });
      });
    }
  }

  await queryCollection('receipts');
  await queryCollection('archives');

  return aggregateReceiptDocs([...byId.values()], today);
}

/**
 * Fiche annuaire `clients` (préférences) — même matching téléphone que les reçus.
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {string} phoneDigits
 */
async function lookupClientDirectory(db, phoneDigits) {
  const chunks = phoneQueryChunks(phoneDigits);
  for (const chunk of chunks) {
    if (!chunk.length) continue;
    const snap = await db.collection('clients').where('phone', 'in', chunk).limit(5).get();
    if (snap.empty) continue;
    const doc = snap.docs[0];
    const d = doc.data() || {};
    return {
      id: doc.id,
      firstName: String(d.firstName || ''),
      lastName: String(d.lastName || ''),
      phone: String(d.phone || ''),
      email: String(d.email || ''),
      preferences: String(d.preferences || '').slice(0, 500),
    };
  }
  return null;
}

/**
 * @param {import('firebase-admin/firestore').Firestore} db
 * @param {import('firebase-functions').Request} req
 * @param {string} expectedKey
 */
async function handleWhatsAppReceiptLookup(db, req, expectedKey) {
  const expected = String(expectedKey || '').trim();
  const headerKey = req.get('x-yamehome-key') || req.get('X-Yamehome-Key') || '';
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const qKey =
    (typeof req.query?.key === 'string' && req.query.key) ||
    (typeof body.key === 'string' ? body.key : '') ||
    headerKey;

  if (!expected || !qKey || expected.length !== String(qKey).trim().length) {
    logger.warn('[whatsappReceiptLookup] clé invalide ou absente');
    return { status: 401, body: { ok: false, error: 'unauthorized' } };
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(qKey).trim(), 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    logger.warn('[whatsappReceiptLookup] clé invalide ou absente');
    return { status: 401, body: { ok: false, error: 'unauthorized' } };
  }

  const phoneRaw =
    (typeof req.query?.phone === 'string' && req.query.phone) ||
    (typeof body.phone === 'string' ? body.phone : '') ||
    '';
  const phoneDigits = phoneRaw ? normalizeWaPhoneQuery(phoneRaw) : '';
  if (!phoneDigits) {
    return { status: 400, body: { ok: false, error: 'phone_required' } };
  }

  const today =
    (typeof req.query?.today === 'string' && req.query.today) ||
    (typeof body.today === 'string' ? body.today : '') ||
    todayDouala();

  const forceRefresh =
    String(req.query?.refresh || body.refresh || '') === '1' ||
    String(req.query?.refresh || body.refresh || '').toLowerCase() === 'true';
  const cacheKey = `${digitsOnly(phoneDigits)}|${today}`;

  try {
    let loaded = forceRefresh ? undefined : lookupCache.get(cacheKey);
    const cacheHit = Boolean(loaded);
    if (!loaded) {
      const [receiptsResult, directory] = await Promise.all([
        lookupReceiptsByPhone(db, phoneDigits, today),
        lookupClientDirectory(db, phoneDigits),
      ]);
      loaded = { result: receiptsResult, clientDirectory: directory };
      lookupCache.set(cacheKey, loaded);
    }
    const { result, clientDirectory } = loaded;
    const clientSummary = buildClientSummary(result, clientDirectory);
    const stayInfo = toStayInfo(result, phoneDigits);
    if (clientDirectory) {
      if (!stayInfo.firstName && clientSummary.directoryFirstName) {
        stayInfo.firstName = clientSummary.directoryFirstName;
      }
      if (!stayInfo.lastName && clientSummary.directoryLastName) {
        stayInfo.lastName = clientSummary.directoryLastName;
      }
    }
    return {
      status: 200,
      body: {
        ok: true,
        cache: cacheHit ? 'hit' : 'miss',
        query: {
          phoneDigits: digitsOnly(phoneDigits),
          today,
          candidates: expandPhoneForms(phoneDigits),
        },
        ...result,
        clientDirectory: clientDirectory
          ? {
              id: clientDirectory.id,
              firstName: clientDirectory.firstName,
              lastName: clientDirectory.lastName,
            }
          : null,
        clientSummary,
        stayInfo,
      },
    };
  } catch (e) {
    logger.error('[whatsappReceiptLookup]', e.message || e);
    return { status: 500, body: { ok: false, error: 'lookup_failed' } };
  }
}

module.exports = {
  handleWhatsAppReceiptLookup,
  lookupReceiptsByPhone,
  lookupClientDirectory,
  toStayInfo,
};
